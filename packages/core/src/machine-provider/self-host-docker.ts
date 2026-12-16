export * as SelfHostDocker from "./self-host-docker.js"

import { HandApi } from "@ren/hand-api/hand-api"
import { Workload } from "@ren/schema/workload"
import { Config, Effect, Option, Schema, Struct } from "effect"
import { MachineProvider } from "../machine-provider.js"
import { Docker } from "./docker.js"

// oxlint-disable-next-line ren/no-comments -- Same user and paths as E2B's template.
const home = "/home/user"

const workspace = `${home}/workspace`

const envFile = `${home}/.ren/brain.env`

const caFile = `${home}/.ren/egress-ca.pem`

const Binding = Schema.Struct({ containerId: Schema.NonEmptyString, name: Schema.NonEmptyString })
type Binding = typeof Binding.Type

const quote = (value: string) => `'${value.replaceAll("'", `'"'"'`)}'`

export const provider = Effect.gen(function* () {
  const config = yield* Config.all({
    image: Config.String("SELF_HOST_MACHINE_IMAGE").pipe(Config.withDefault("ren-machine")),
    network: Config.option(Config.String("SELF_HOST_DOCKER_NETWORK")),
    owner: Config.String("SELF_HOST_DOCKER_OWNER").pipe(Config.withDefault("ren")),
    port: Config.Int("BRAIN_PORT").pipe(Config.withDefault(4800)),
  })
  const runDocker = yield* Docker.cli
  const brainPort = `${config.port}/tcp`
  const failed = (message: string) => new MachineProvider.Failed({ message })
  // oxlint-disable-next-line ren/no-comments -- By container name on Ren's network, else on a port published on 127.0.0.1.
  const urlOf = Effect.fnUntraced(function* (binding: Binding) {
    if (Option.isSome(config.network)) return `http://${binding.name}:${config.port}`
    const published = yield* runDocker(["port", binding.containerId, brainPort])
    const hostPort = /:(\d+)$/mu.exec(published.stdout)?.at(1)
    if (published.exitCode !== 0 || !hostPort)
      return yield* failed(`The container ${binding.containerId} publishes no brain port: ${published.stderr}`)
    return `http://127.0.0.1:${hostPort}`
  })
  // oxlint-disable-next-line ren/no-comments -- Atomic write: start.sh starts as soon as brain.env is not empty.
  const write = Effect.fnUntraced(function* (binding: Binding, path: string, content: string) {
    const written = yield* runDocker(
      [
        "exec",
        "--interactive",
        "--user",
        "user",
        binding.containerId,
        "sh",
        "-c",
        'mkdir -p "$(dirname "$1")" && cat >"$1.$$" && mv "$1.$$" "$1"',
        "sh",
        path,
      ],
      { stdin: content },
    )
    if (written.exitCode !== 0) return yield* failed(`Writing ${path} in ${binding.name}: ${written.stderr}`)
  })
  // oxlint-disable-next-line ren/no-comments -- Docker has no egress proxy of its own, so the machine names it in HTTPS_PROXY.
  const configure = Effect.fnUntraced(function* (
    binding: Binding,
    variables: Readonly<Record<string, string>>,
    proxy: Option.Option<MachineProvider.Proxy>,
  ) {
    const ca = Option.flatMap(proxy, (found) => found.ca)
    if (Option.isSome(ca)) yield* write(binding, caFile, ca.value)
    const env: Readonly<Record<string, string>> = {
      // oxlint-disable-next-line ren/no-comments -- The image holds Ren's code, so there is nothing to download.
      REN_BUNDLES: "[]",
      ...Option.match(proxy, { onNone: () => ({}), onSome: (found) => MachineProvider.proxyEnv(found, caFile) }),
      ...variables,
    }
    yield* write(
      binding,
      envFile,
      `${Object.keys(env)
        .map((name) => `${name}=${quote(env[name] ?? "")}`)
        .join("\n")}\n`,
    )
  })
  const stateOf = (binding: Binding) =>
    runDocker(["container", "inspect", "--format", "{{.State.Status}}", binding.containerId]).pipe(
      Effect.flatMap((inspected) => {
        if (inspected.exitCode === 0) return Effect.succeed(Option.some(inspected.stdout))
        return Docker.isMissing(inspected.stderr) ? Effect.succeedNone : Effect.fail(failed(inspected.stderr))
      }),
    )

  return MachineProvider.make({
    id: MachineProvider.ID.make("self-host-docker"),
    title: "Self-hosted Docker",
    description:
      "A container on the machine that runs Ren, with a brain and its tools, made from Ren’s machine image. For self-hosting.",
    canEgress: true,
    canMount: false,
    systemImage: config.image,
    workspace,
    config: Schema.Struct(Struct.omit(Docker.Config.fields, ["image"])).annotate({ title: "Self-hosted Docker" }),
    binding: Binding,
    create: Effect.fn("SelfHostDocker.create")(function* (input) {
      // oxlint-disable-next-line ren/no-comments -- One container per id and generation, so a failed destroy never comes back.
      const name = `ren-${input.labels.id}-${input.labels.generation}`
      const containerId = yield* Docker.runNamed(runDocker, name, [
        "--init",
        "--label",
        `ren.owner=${config.owner}`,
        "--label",
        `ren.kind=${input.labels.kind}`,
        "--label",
        `ren.id=${input.labels.id}`,
        "--label",
        `ren.generation=${input.labels.generation}`,
        ...Option.match(config.network, {
          onNone: () => ["--publish", `127.0.0.1::${brainPort}`],
          onSome: (network) => ["--network", network],
        }),
        "--env",
        `BRAIN_PORT=${config.port}`,
        ...(input.config.cpus ? ["--cpus", String(input.config.cpus)] : []),
        ...(input.config.memoryMiB ? ["--memory", `${input.config.memoryMiB}m`] : []),
        Option.getOrElse(input.image, () => config.image),
      ])
      const binding = { containerId, name }
      yield* configure(binding, input.variables, MachineProvider.proxyOf(input.network.egressTraffic))
      return { binding, url: yield* urlOf(binding) }
    }),
    connect: Effect.fn("SelfHostDocker.connect")(function* (binding) {
      const state = yield* stateOf(binding)
      if (Option.isNone(state))
        return yield* new MachineProvider.Gone({ message: `The container ${binding.name} no longer exists` })
      if (state.value !== "running") {
        const resumed = yield* runDocker([state.value === "paused" ? "unpause" : "start", binding.containerId])
        if (resumed.exitCode !== 0) return yield* failed(resumed.stderr)
      }
      return { url: yield* urlOf(binding) }
    }),
    destroy: Effect.fn("SelfHostDocker.destroy")(function* (binding) {
      const removed = yield* runDocker(["rm", "--force", binding.containerId])
      if (removed.exitCode !== 0 && !Docker.isMissing(removed.stderr)) return yield* failed(removed.stderr)
    }),
    status: Effect.fn("SelfHostDocker.status")(function* (binding) {
      const state = yield* stateOf(binding)
      if (Option.isNone(state)) return "gone" as const
      return state.value === "paused" ? ("paused" as const) : ("running" as const)
    }),
    hand: () => ({ url: `http://127.0.0.1:${HandApi.port}`, workspace }),
    // oxlint-disable-next-line ren/no-comments -- Only this Ren's containers: several Rens can share one Docker.
    list: Effect.gen(function* () {
      const listed = yield* runDocker([
        "ps",
        "--all",
        "--filter",
        `label=ren.owner=${config.owner}`,
        "--format",
        '{{.ID}}\t{{.Names}}\t{{.Label "ren.kind"}}\t{{.Label "ren.id"}}\t{{.Label "ren.generation"}}',
      ])
      if (listed.exitCode !== 0) return yield* failed(listed.stderr)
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
          return [{ ...workload.value, binding: { containerId, name } }]
        })
    }),
  })
})
