export * as Docker from "./docker.js"

import { HandApi } from "@ren/hand-api/hand-api"
import { Duration, Effect, Option, Schedule, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { MachineProvider } from "../machine-provider.js"

export const Config = Schema.Struct({
  image: Schema.NonEmptyString.annotate({
    title: "Image",
    description: `A Docker image that runs Ren’s executor on port ${HandApi.port}.`,
  }),
  cpus: Schema.optionalKey(
    Schema.Finite.check(Schema.isGreaterThan(0)).annotate({ title: "CPUs", description: "Docker’s --cpus." }),
  ),
  memoryMiB: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 64, maximum: 1_048_576 })).annotate({
      title: "Memory (MiB)",
      description: "Docker’s --memory.",
    }),
  ),
}).annotate({ title: "Docker" })

const Binding = Schema.Struct({ containerId: Schema.NonEmptyString })

const executorPort = `${HandApi.port}/tcp`

const nameRaceChecks = 100

const nameRaceCheckEvery = Duration.millis(100)

export const isMissing = (stderr: string) => /no such (container|object)/iu.test(stderr)

const isNameTaken = (stderr: string) => /is already in use/u.test(stderr)

// oxlint-disable-next-line ren/no-comments -- Runs the docker CLI with these arguments, and `stdin` as its input, and gives its trimmed output and exit code.
export const cli = Effect.map(
  ChildProcessSpawner.ChildProcessSpawner,
  (spawner) =>
    (args: ReadonlyArray<string>, options: { readonly stdin?: string } = {}) =>
      Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* spawner.spawn(
            ChildProcess.make("docker", args, {
              // ast-grep-ignore: no-nullish-comparison -- an empty stdin is a real value: an empty file
              ...(options.stdin !== undefined && { stdin: Stream.make(new TextEncoder().encode(options.stdin)) }),
            }),
          )
          return yield* Effect.all(
            {
              stdout: handle.stdout.pipe(
                Stream.decodeText,
                Stream.mkString,
                Effect.map((text) => text.trim()),
              ),
              stderr: handle.stderr.pipe(
                Stream.decodeText,
                Stream.mkString,
                Effect.map((text) => text.trim()),
              ),
              exitCode: handle.exitCode,
            },
            { concurrency: "unbounded" },
          )
        }),
      ).pipe(
        Effect.mapError(
          (error) => new MachineProvider.Failed({ message: `docker ${args.at(0) ?? ""}: ${error.message}` }),
        ),
      ),
)

type Cli = Effect.Success<typeof cli>

const containerOf = (runDocker: Cli, name: string) =>
  runDocker(["container", "inspect", "--format", "{{.Id}}", name]).pipe(
    Effect.map((inspected) => (inspected.exitCode === 0 ? Option.some(inspected.stdout) : Option.none())),
  )

// oxlint-disable-next-line ren/no-comments -- The id of the container with this name, which `docker run --detach` makes from these arguments unless it exists. Two calls for one name give one container.
export const runNamed = Effect.fnUntraced(function* (runDocker: Cli, name: string, args: ReadonlyArray<string>) {
  const existing = yield* containerOf(runDocker, name)
  if (Option.isSome(existing)) return existing.value
  const started = yield* runDocker(["run", "--detach", "--name", name, ...args])
  if (started.exitCode === 0) return started.stdout
  if (!isNameTaken(started.stderr))
    return yield* new MachineProvider.Failed({ message: `docker run ${args.at(-1) ?? ""}: ${started.stderr}` })
  // oxlint-disable-next-line ren/no-comments -- Another call holds the name; Docker shows its container only after it is made.
  return yield* containerOf(runDocker, name).pipe(
    Effect.flatMap(
      Option.match({
        onSome: Effect.succeed,
        onNone: () =>
          Effect.fail(new MachineProvider.Failed({ message: `Another call is still making the container ${name}` })),
      }),
    ),
    Effect.retry({ schedule: Schedule.spaced(nameRaceCheckEvery), times: nameRaceChecks }),
  )
})

export const provider = Effect.gen(function* () {
  const runDocker = yield* cli

  const connect = Effect.fn("Docker.connect")(function* (binding: typeof Binding.Type) {
    const running = yield* runDocker(["container", "inspect", "--format", "{{.State.Running}}", binding.containerId])
    if (running.exitCode !== 0 && isMissing(running.stderr))
      return yield* new MachineProvider.Gone({ message: `The container ${binding.containerId} no longer exists` })
    if (running.exitCode !== 0) return yield* new MachineProvider.Failed({ message: running.stderr })
    if (running.stdout !== "true") {
      const restarted = yield* runDocker(["start", binding.containerId])
      if (restarted.exitCode !== 0) return yield* new MachineProvider.Failed({ message: restarted.stderr })
    }
    const published = yield* runDocker(["port", binding.containerId, executorPort])
    const hostPort = /:(\d+)$/mu.exec(published.stdout)?.at(1)
    if (published.exitCode !== 0 || !hostPort)
      return yield* new MachineProvider.Failed({
        message: `The container ${binding.containerId} publishes no executor port: ${published.stderr}`,
      })
    return { url: `http://127.0.0.1:${hostPort}` }
  })

  return MachineProvider.make({
    id: MachineProvider.ID.make("docker"),
    title: "Docker",
    description:
      "A container on the machine that runs Ren, made from an image that runs Ren’s executor. For development and self-hosting: its executor listens on 127.0.0.1, so the brain must run on the same machine.",
    // oxlint-disable-next-line ren/no-comments -- A Docker environment has no egress yet, so its processes get no placeholders.
    canEgress: false,
    canMount: false,
    config: Config,
    binding: Binding,
    create: Effect.fn("Docker.create")(function* (input) {
      // oxlint-disable-next-line ren/no-comments -- One container per id and generation, so a replace whose destroy failed never gets the old container back.
      const name = `ren-${input.labels.id}-${input.labels.generation}`
      const containerId = yield* runNamed(runDocker, name, [
        "--init",
        "--label",
        `ren.environment=${input.labels.id}`,
        "--publish",
        `127.0.0.1::${executorPort}`,
        ...Object.entries(input.variables).flatMap(([variable, value]) => ["--env", `${variable}=${value}`]),
        ...(input.config.cpus ? ["--cpus", String(input.config.cpus)] : []),
        ...(input.config.memoryMiB ? ["--memory", `${input.config.memoryMiB}m`] : []),
        input.config.image,
      ])
      const connected = yield* connect({ containerId }).pipe(
        Effect.catchTag("MachineProvider.Gone", (error) =>
          Effect.fail(new MachineProvider.Failed({ message: error.message })),
        ),
      )
      return { binding: { containerId }, url: connected.url }
    }),
    connect,
    destroy: Effect.fn("Docker.destroy")(function* (binding) {
      const removed = yield* runDocker(["rm", "--force", binding.containerId])
      if (removed.exitCode !== 0 && !isMissing(removed.stderr))
        return yield* new MachineProvider.Failed({ message: removed.stderr })
    }),
  })
})
