export * as Docker from "./docker.js"

import { HandApi } from "@ren/hand-api/hand-api"
import { MachineTemplate } from "@ren/schema/machine-template"
import { Workload } from "@ren/schema/workload"
import { Config, Duration, Effect, Option, Schedule, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { MachineProvider } from "../machine-provider.js"
import { Setting } from "../setting.js"

export const Machine = Schema.Struct({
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
  ...MachineTemplate.PlatformsConfig.fields,
}).annotate({ title: "Docker" })

const Binding = Schema.Struct({ containerId: Schema.NonEmptyString })

const executorPort = `${HandApi.port}/tcp`

const nameRaceChecks = 100

const nameRaceCheckEvery = Duration.millis(100)

export const isMissing = (stderr: string) => /no such (container|object)/iu.test(stderr)

const isNameTaken = (stderr: string) => /is already in use/u.test(stderr)

export const cli = Effect.map(
  ChildProcessSpawner.ChildProcessSpawner,
  (spawner) =>
    (args: ReadonlyArray<string>, options: { readonly stdin?: string } = {}) =>
      Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* spawner.spawn(
            ChildProcess.make("docker", args, {
              forceKillAfter: "5 seconds",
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

// oxlint-disable-next-line ren/no-comments -- One container per name, even when two calls race.
export const runNamed = Effect.fnUntraced(function* (runDocker: Cli, name: string, args: ReadonlyArray<string>) {
  const existing = yield* containerOf(runDocker, name)
  if (Option.isSome(existing)) return existing.value
  const started = yield* runDocker(["run", "--detach", "--name", name, ...args])
  if (started.exitCode === 0) return started.stdout
  if (!isNameTaken(started.stderr))
    return yield* new MachineProvider.Failed({ message: `docker run ${args.at(-1) ?? ""}: ${started.stderr}` })
  // oxlint-disable-next-line ren/no-comments -- Another call holds the name: wait until its container shows.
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

// oxlint-disable-next-line ren/no-comments -- The labels name the Ren that made a container and its workload. Several Rens can share one Docker, so each lists only its own.
export const labelArgs = (owner: string, labels: Pick<MachineProvider.Labels, "kind" | "id" | "generation">) =>
  [`owner=${owner}`, `kind=${labels.kind}`, `id=${labels.id}`, `generation=${labels.generation}`].flatMap((label) => [
    "--label",
    `ren.${label}`,
  ])

const stateOf = (runDocker: Cli, containerId: string) =>
  runDocker(["container", "inspect", "--format", "{{.State.Status}}", containerId]).pipe(
    Effect.flatMap((inspected) => {
      if (inspected.exitCode === 0) return Effect.succeedSome(inspected.stdout)
      return isMissing(inspected.stderr)
        ? Effect.succeedNone
        : Effect.fail(new MachineProvider.Failed({ message: inspected.stderr }))
    }),
  )

const asleep = new Set(["created", "exited", "paused"])

// oxlint-disable-next-line ren/no-comments -- A container that ended, such as after a restart of the computer, has all its files, and `wake` starts it. So it counts as paused, not as a machine that runs and is silent.
export const statusOf = (runDocker: Cli, containerId: string) =>
  Effect.map(
    stateOf(runDocker, containerId),
    Option.match({
      onNone: () => "gone" as const,
      onSome: (state) => (asleep.has(state) ? ("paused" as const) : ("running" as const)),
    }),
  )

// oxlint-disable-next-line ren/no-comments -- Docker names an error when the container could not start at all, such as for a port in use. That can pass, so it does not count as an end.
export const ended = Effect.fnUntraced(function* (runDocker: Cli, containerId: string, since: Date) {
  const format = "{{.State.Status}} {{.State.ExitCode}} {{.State.StartedAt}} {{.State.Error}}"
  const inspected = yield* runDocker(["container", "inspect", "--format", format, containerId])
  const found = /^exited (\d+) (\S+)$/u.exec(inspected.stdout)
  return found && Date.parse(found.at(2) ?? "") >= since.getTime()
    ? Option.some(`The container ended by itself with exit code ${found.at(1)}`)
    : Option.none<string>()
})

export const wake = Effect.fnUntraced(function* (runDocker: Cli, containerId: string) {
  const state = yield* stateOf(runDocker, containerId)
  if (Option.isNone(state))
    return yield* new MachineProvider.Gone({ message: `The container ${containerId} no longer exists` })
  if (state.value === "running") return
  const woken = yield* runDocker([state.value === "paused" ? "unpause" : "start", containerId])
  if (woken.exitCode !== 0) return yield* new MachineProvider.Failed({ message: woken.stderr })
})

export const stop = Effect.fnUntraced(function* (runDocker: Cli, containerId: string) {
  const stopped = yield* runDocker(["stop", containerId])
  if (stopped.exitCode !== 0) return yield* new MachineProvider.Failed({ message: stopped.stderr })
})

export const destroy = Effect.fnUntraced(function* (runDocker: Cli, containerId: string) {
  const removed = yield* runDocker(["rm", "--force", containerId])
  if (removed.exitCode !== 0 && !isMissing(removed.stderr))
    return yield* new MachineProvider.Failed({ message: removed.stderr })
})

export const listOwned = Effect.fnUntraced(function* (runDocker: Cli, owner: string) {
  const listed = yield* runDocker([
    "ps",
    "--all",
    "--no-trunc",
    "--filter",
    `label=ren.owner=${owner}`,
    "--format",
    '{{.ID}}\t{{.Names}}\t{{.Label "ren.kind"}}\t{{.Label "ren.id"}}\t{{.Label "ren.generation"}}',
  ])
  if (listed.exitCode !== 0) return yield* new MachineProvider.Failed({ message: listed.stderr })
  return listed.stdout
    .split("\n")
    .filter((line) => line !== "")
    .flatMap((line) => {
      const fields = line.split("\t")
      const workload = Schema.decodeUnknownOption(Workload.Info)({
        kind: fields.at(2),
        id: fields.at(3),
        generation: Number(fields.at(4)),
      })
      const containerId = fields.at(0)
      const name = fields.at(1)
      if (Option.isNone(workload) || !containerId || !name) return []
      return [{ ...workload.value, containerId, name }]
    })
})

export const provider = Effect.gen(function* () {
  const runDocker = yield* cli
  const config = yield* Config.all({
    owner: Config.option(Config.String("DOCKER_OWNER")),
    root: Setting.renamed({ name: "HAND_DIRECTORY", old: "ENVIRONMENT_DIRECTORY" }, Config.String).pipe(
      Config.withDefault("/workspace"),
    ),
  })

  const resume = Effect.fn("Docker.resume")(function* (binding: typeof Binding.Type) {
    yield* wake(runDocker, binding.containerId)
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
      "A container on the machine that runs Ren, made from an image that runs Ren’s executor. For development: its executor listens on 127.0.0.1, so the brain must run on the same machine.",
    // oxlint-disable-next-line ren/no-comments -- A Docker hand has no egress yet, so its processes get no placeholders.
    egress: [],
    canMount: false,
    computer: { os: "linux" },
    hand: { root: config.root, hosts: [] },
    hasOwnCode: true,
    rest: (binding) => stop(runDocker, binding.containerId),
    config: Machine,
    binding: Binding,
    ended: (binding, since) => ended(runDocker, binding.containerId, since),
    life: {
      _tag: "Managed",
      create: Effect.fn("Docker.create")(function* (input) {
        // oxlint-disable-next-line ren/no-comments -- One container per id and generation, so a replace whose destroy failed never gets the old container back.
        const name = `ren-${input.labels.id}-${input.labels.generation}`
        const containerId = yield* runNamed(runDocker, name, [
          "--init",
          "--label",
          `ren.environment=${input.labels.id}`,
          ...Option.match(config.owner, { onNone: () => [], onSome: (owner) => labelArgs(owner, input.labels) }),
          "--publish",
          `127.0.0.1::${executorPort}`,
          ...Object.entries(input.variables).flatMap(([variable, value]) => ["--env", `${variable}=${value}`]),
          ...(input.config.cpus ? ["--cpus", String(input.config.cpus)] : []),
          ...(input.config.memoryMiB ? ["--memory", `${input.config.memoryMiB}m`] : []),
          input.config.image,
        ])
        const connected = yield* resume({ containerId }).pipe(
          Effect.catchTag("MachineProvider.Gone", (error) =>
            Effect.fail(new MachineProvider.Failed({ message: error.message })),
          ),
        )
        return { binding: { containerId }, url: connected.url }
      }),
      resume,
      destroy: (binding) => destroy(runDocker, binding.containerId),
      status: (binding) => statusOf(runDocker, binding.containerId),
      // oxlint-disable-next-line ren/no-comments -- Without an owner a Ren cannot tell its containers from those of another Ren on this Docker, so it lists none.
      list: Option.match(config.owner, {
        onNone: () =>
          Effect.fail(
            new MachineProvider.Failed({ message: "DOCKER_OWNER is not set, so no container is known as Ren’s own" }),
          ),
        onSome: (owner) =>
          Effect.map(listOwned(runDocker, owner), (listed) =>
            listed.map(({ containerId, name: _name, ...workload }) => ({ ...workload, binding: { containerId } })),
          ),
      }),
    },
  })
})
