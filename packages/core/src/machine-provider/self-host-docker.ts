export * as SelfHostDocker from "./self-host-docker.js"

import { HandApi } from "@ren/hand-api/hand-api"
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
    previewUrl: Config.String("SELF_HOST_BRAIN_PREVIEW_URL").pipe(Config.withDefault("")),
    proxyUrl: Config.option(Config.URL("SELF_HOST_BRAIN_PROXY_URL")),
    owner: Config.String("SELF_HOST_DOCKER_OWNER").pipe(Config.withDefault("ren")),
    port: Config.Int("BRAIN_PORT").pipe(Config.withDefault(4800)),
  })
  // oxlint-disable-next-line ren/no-comments -- Browsers find *.localhost on their own computer. Any other address of Ren needs a domain with a wildcard, which only its owner can set up.
  const localPreviews = Option.filter(config.proxyUrl, (url) => url.hostname === "localhost")
  const previewUrl =
    config.previewUrl ||
    Option.match(localPreviews, { onNone: () => "", onSome: (url) => `${url.protocol}//*.${url.host}` })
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
      ...(previewUrl && { REN_PREVIEW_URL: previewUrl }),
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

  return MachineProvider.make({
    id: MachineProvider.ID.make("self-host-docker"),
    title: "Self-hosted Docker",
    description:
      "A container on the machine that runs Ren, with a brain and its tools, made from Ren’s machine image. For self-hosting.",
    egress: ["All"],
    canMount: false,
    computer: { os: "linux" },
    systemImage: config.image,
    rest: (binding) => Docker.stop(runDocker, binding.containerId),
    // oxlint-disable-next-line ren/no-comments -- Ren reaches the executor by the container's name, so only on SELF_HOST_DOCKER_NETWORK; the brain reaches it inside the container.
    brain: {
      _tag: "HasOwnHand",
      ownHand: (binding) => ({
        url: `http://127.0.0.1:${HandApi.port}`,
        renUrl: `http://${binding.name}:${HandApi.port}`,
        root: workspace,
      }),
    },
    config: Schema.Struct(Struct.omit(Docker.Machine.fields, ["image"])).annotate({ title: "Self-hosted Docker" }),
    binding: Binding,
    ended: (binding, since) => Docker.ended(runDocker, binding.containerId, since),
    life: {
      _tag: "Managed",
      create: Effect.fn("SelfHostDocker.create")(function* (input) {
        // oxlint-disable-next-line ren/no-comments -- One container per id and generation, so a failed destroy never comes back.
        const name = `ren-${input.labels.id}-${input.labels.generation}`
        const containerId = yield* Docker.runNamed(runDocker, name, [
          "--init",
          ...Docker.labelArgs(config.owner, input.labels),
          ...Option.match(config.network, {
            onNone: () => ["--publish", `127.0.0.1::${brainPort}`],
            // oxlint-disable-next-line ren/no-comments -- The alias has no generation: the web proxy knows only the brain's id from an app's address.
            onSome: (network) => ["--network", network, "--network-alias", `ren-${input.labels.id}`.toLowerCase()],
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
      resume: Effect.fn("SelfHostDocker.resume")(function* (binding) {
        yield* Docker.wake(runDocker, binding.containerId)
        return { url: yield* urlOf(binding) }
      }),
      destroy: (binding) => Docker.destroy(runDocker, binding.containerId),
      status: (binding) => Docker.statusOf(runDocker, binding.containerId),
      list: Effect.map(Docker.listOwned(runDocker, config.owner), (listed) =>
        listed.map(({ containerId, name, ...workload }) => ({ ...workload, binding: { containerId, name } })),
      ),
    },
  })
})
