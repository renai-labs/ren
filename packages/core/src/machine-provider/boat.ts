export * as Boat from "./boat.js"

import { HandApi } from "@ren/hand-api/hand-api"
import { Bundle } from "@ren/schema/bundle"
import { Identifier } from "@ren/schema/identifier"
import { Packages } from "@ren/schema/packages"
import { Config, Duration, Effect, Option, Schedule, Schema } from "effect"
import { MachineProvider } from "../machine-provider.js"
import { BoatClient } from "./boat-client.js"
import { BoatImages } from "./boat-images.js"
import { BoatUsage } from "./boat-usage.js"

const envFile = "/home/user/.ren/brain.env"

const bootErrorFile = "/home/user/.ren/boot.error"

const workspace = "/home/user/workspace"

const domain = "on.boat.dev"

// oxlint-disable-next-line ren/no-comments -- Boat stops a machine after this time and keeps its files. Each keep-alive moves the stop.
const stopsAfter = Duration.minutes(10)

const label = BoatUsage.label

const usd = (microUsd: number) => `$${(microUsd / 1_000_000).toFixed(3)}`

const priceText = BoatClient.Size.literals
  .map((size) => `${size} ${usd(BoatUsage.sizes[size].microUsdPerHour)}`)
  .join(", ")

const TemplateConfig = Schema.Struct({
  size: BoatClient.Size.annotate({
    title: "Size",
    description: `What Boat charges for an hour: ${priceText}. It bills each second that the machine runs, with no minimum, and nothing while it sleeps.`,
  }).pipe(Schema.withDecodingDefaultKey(Effect.succeed("default" as const))),
  toolset: Schema.Literals(["base", "android"])
    .annotate({
      title: "Tools",
      description:
        "android adds a JDK, the Android SDK, its build tools and an emulator, and accepts the Android SDK licenses. It needs the size default or larger.",
    })
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed("base" as const))),
  ...Packages.Setup.fields,
})
  .check(
    Schema.makeFilter((config) =>
      config.toolset === "android" && config.size === "small"
        ? "The Android emulator needs more memory than a small machine has. Choose the size default or larger."
        : undefined,
    ),
  )
  .annotate({ title: "Boat" })

const Binding = Schema.Struct({
  sandboxId: Schema.NonEmptyString,
  url: Schema.NonEmptyString,
  launch: Schema.optionalKey(MachineProvider.Launch),
})
type Binding = typeof Binding.Type

const prices = BoatClient.Size.literals.map((size): MachineProvider.Offer => ({
  config: { size },
  providerPrice: {
    microUsdPerHour: BoatUsage.sizes[size].microUsdPerHour,
    billedEverySeconds: 1,
    minimumSeconds: 0,
    renewsEverySeconds: null,
  },
  customerPrice: null,
  notIncluded: [
    "Boat’s monthly plan, which renews until it is canceled. Its included machine time ends with each month.",
    "Starts above the number that the plan includes.",
    "Saved snapshots above the number that the plan includes.",
  ],
}))

const failed = (error: { readonly message: string }) => new MachineProvider.Failed({ message: error.message })

const unavailable = (error: BoatClient.Failed) =>
  error.status === 429 || error.status === 503
    ? new MachineProvider.Capacity({ message: error.message, retryAfter: error.retryAfter ?? Duration.seconds(60) })
    : failed(error)

const gone = (sandboxId: string) =>
  new MachineProvider.Gone({ message: `Boat sandbox ${sandboxId} and its files do not exist` })

const statusOf = (sandbox: BoatClient.Sandbox): MachineProvider.Status => {
  if (sandbox.dataExpiredAt) return "gone"
  switch (sandbox.state) {
    case "cancelled":
      return "gone"
    case "error":
      return sandbox.snapshotAvailable ? "paused" : "gone"
    case "archiving":
    case "archived":
      return "paused"
    default:
      return "running"
  }
}

const quote = (value: string) => `'${value.replaceAll("'", `'"'"'`)}'`

const launchOf = (input: Pick<MachineProvider.CreateInput<unknown>, "variables" | "bundleFormat">, image: string) =>
  Option.map(Option.fromUndefinedOr(input.variables.REN_BUNDLES), (downloads): MachineProvider.Launch => ({
    image,
    versions: Object.fromEntries(
      Schema.decodeUnknownSync(Bundle.Downloads)(downloads).map((part) => [part.kind, part.version]),
    ),
    format: input.bundleFormat ?? "current",
  }))

const storedLaunch = Schema.decodeUnknownOption(Schema.fromJsonString(MachineProvider.Launch))

const bootReasons: Readonly<Record<string, MachineProvider.BootError>> = {
  starter: {
    reason: "The machine could not install its starter. Check storage and the archive checksum.",
    isRelease: false,
  },
  downloads: { reason: "The machine refused its download list. Check the published release.", isRelease: true },
  variables: {
    reason: "The machine did not receive its startup variables in time. Retry the start.",
    isRelease: false,
  },
}

export const defaultOwner = "ren-dev"

export const provider = Effect.gen(function* () {
  const config = yield* Config.all({
    image: Config.NonEmptyString("BOAT_IMAGE"),
    owner: Config.NonEmptyString("BOAT_OWNER").pipe(Config.withDefault(defaultOwner)),
  })
  const owner = config.owner
  const client = yield* BoatClient.make
  const ttlSeconds = Duration.toSeconds(stopsAfter)

  const wake = (sandboxId: string) =>
    client.resume(sandboxId, ttlSeconds).pipe(
      Effect.retry({
        while: (error) => error.code === "sandbox_stopping",
        schedule: Schedule.spaced("2 seconds"),
        times: 20,
      }),
    )

  const status = Effect.fn("Boat.status")(function* (binding: Binding) {
    const sandbox = yield* client.get(binding.sandboxId).pipe(Effect.mapError(failed))
    return Option.match(sandbox, { onNone: () => "gone" as const, onSome: statusOf })
  })

  // oxlint-disable-next-line ren/no-comments -- A machine that an earlier create of the same generation made. Its launch label says what it started with. One that failed is deleted.
  const adopt = Effect.fnUntraced(function* (labels: Readonly<Record<string, string>>, machine: string) {
    const found = yield* client.list(`${label.machine}=${machine}`)
    const usable = found.find((sandbox) => statusOf(sandbox) !== "gone")
    yield* Effect.forEach(
      found.filter((sandbox) => sandbox !== usable),
      (sandbox) => client.remove(sandbox.id),
      { discard: true },
    )
    if (!usable) return Option.none<Binding>()
    if (!usable.labels?.[label.sandbox])
      yield* client.update(usable.id, {
        labels: { ...labels, ...usable.labels, ...BoatUsage.sandboxLabel(owner, usable.id) },
      })
    if (statusOf(usable) === "paused") yield* wake(usable.id)
    const launch = storedLaunch(usable.labels?.[label.launch])
    return Option.some<Binding>({
      sandboxId: usable.id,
      url: yield* client.host(usable.id, HandApi.port),
      ...(Option.isSome(launch) && { launch: launch.value }),
    })
  })

  const create = Effect.fn("Boat.create")(
    function* (input: MachineProvider.CreateInput<typeof TemplateConfig.Type>) {
      if (input.labels.kind !== "hand")
        return yield* new MachineProvider.Failed({ message: "A machine at Boat can be a hand only" })
      const machine = `${owner}/${input.labels.id}/${input.labels.generation}`
      const image = Option.getOrElse(input.image, () => config.image)
      const launch = launchOf(input, image)
      const labels = {
        [label.owner]: owner,
        [label.machine]: machine,
        ...BoatUsage.machineLabels(input.labels),
        ...(Option.isSome(launch) && { [label.launch]: JSON.stringify(launch.value) }),
      }
      const earlier = yield* adopt(labels, machine)
      if (Option.isSome(earlier)) return { binding: earlier.value, url: earlier.value.url }
      const variables = Object.entries(input.variables).map(([name, value]) => `${name}=${quote(value)}`)
      const created = yield* client.create({
        type: input.config.size,
        ttlSeconds,
        noEnv: true,
        from: image,
        labels,
        files: [{ path: envFile, content: `${variables.join("\n")}\n` }],
        hostedPorts: [{ port: HandApi.port, public: true }],
      })
      const sandboxId = created.sandbox.id
      return yield* Effect.gen(function* () {
        yield* client.update(sandboxId, { labels: { ...labels, ...BoatUsage.sandboxLabel(owner, sandboxId) } })
        if (statusOf(created.sandbox) !== "running")
          return yield* new MachineProvider.Failed({
            message: `Boat could not start sandbox ${sandboxId}: ${created.sandbox.error ?? created.sandbox.state}`,
          })
        const url =
          created.hostedPorts?.find((hosted) => hosted.port === HandApi.port)?.url ??
          (yield* client.host(sandboxId, HandApi.port))
        return { binding: { sandboxId, url, ...(Option.isSome(launch) && { launch: launch.value }) }, url }
      }).pipe(
        Effect.onError(() =>
          client
            .remove(sandboxId)
            .pipe(
              Effect.catch((error) =>
                Effect.logWarning(
                  `Boat sandbox ${sandboxId} did not start and was not deleted; it stops within ${Duration.format(stopsAfter)}`,
                  error,
                ),
              ),
            ),
        ),
      )
    },
    Effect.catchTag("BoatClient.Failed", (error) => Effect.fail(unavailable(error))),
  )

  return MachineProvider.make({
    id: MachineProvider.ID.make("boat"),
    title: "Boat",
    description: "A virtual machine at Boat, with KVM for the Android emulator. Linux on x86-64.",
    egress: [],
    canMount: true,
    systemImage: config.image,
    config: TemplateConfig,
    binding: Binding,
    prices,
    life: {
      _tag: "Managed",
      create,
      resume: Effect.fn("Boat.resume")(function* (binding: Binding) {
        return yield* Effect.gen(function* () {
          const sandbox = yield* client.get(binding.sandboxId)
          if (Option.isNone(sandbox) || statusOf(sandbox.value) === "gone") return yield* gone(binding.sandboxId)
          if (statusOf(sandbox.value) === "paused") yield* wake(binding.sandboxId)
          return { url: binding.url }
        }).pipe(
          Effect.catchTag("BoatClient.Failed", (error) =>
            Effect.fail(
              error.status === 404 || error.code === "snapshot_data_expired"
                ? gone(binding.sandboxId)
                : unavailable(error),
            ),
          ),
        )
      }),
      destroy: Effect.fn("Boat.destroy")(function* (binding: Binding) {
        yield* client.remove(binding.sandboxId).pipe(Effect.mapError(failed))
      }),
      status,
      list: client.list(`${label.owner}=${owner}`).pipe(
        Effect.mapError(failed),
        Effect.map((sandboxes) =>
          sandboxes.flatMap((sandbox) => {
            const workload = BoatUsage.workloadOf(sandbox.labels)
            if (Option.isNone(workload)) return []
            const url = `https://${sandbox.subdomain ?? sandbox.id}-${HandApi.port}.${domain}`
            return [{ ...workload.value, binding: { sandboxId: sandbox.id, url } }]
          }),
        ),
      ),
    },
    hand: { root: workspace, hosts: [`*.${domain}`] },
    keepAlive: Effect.fn("Boat.keepAlive")(function* (binding, duration) {
      const sandbox = yield* client
        .update(binding.sandboxId, { ttlSeconds: Math.ceil(Duration.toSeconds(duration)), extendOnly: true })
        .pipe(Effect.mapError((error) => (error.status === 404 ? gone(binding.sandboxId) : failed(error))))
      if (statusOf(sandbox) !== "running")
        return yield* new MachineProvider.Failed({ message: `Boat sandbox ${binding.sandboxId} does not run now` })
    }),
    bootError: Effect.fn("Boat.bootError")(
      function* (binding) {
        const sandbox = Option.getOrUndefined(yield* client.get(binding.sandboxId))
        if (!sandbox || statusOf(sandbox) === "gone" || sandbox.setupStatus === "failed")
          return Option.some<MachineProvider.BootError>({
            reason: `Boat could not start the machine: ${sandbox?.setupError ?? sandbox?.error ?? "it no longer exists"}`,
            isRelease: false,
          })
        const said = (yield* client.readFile(binding.sandboxId, bootErrorFile)).trim()
        return Option.some<MachineProvider.BootError>(
          bootReasons[said] ?? {
            reason: "The machine could not start. Check its downloads and startup log.",
            isRelease: true,
          },
        )
      },
      Effect.orElseSucceed(() => Option.none<MachineProvider.BootError>()),
    ),
    images: {
      stepsBetween: (from, to) =>
        from.size === to.size && from.toolset === to.toolset ? Packages.stepsBetween(from, to) : Option.none(),
      start: Effect.fn("Boat.images.start")(function* (input) {
        const steps = [
          ...(input.config.toolset === "android" ? BoatImages.androidSteps : []),
          ...Packages.steps(input.config),
        ]
        if (steps.length === 0) return { _tag: "Ready", image: config.image, system: config.image } as const
        const script = BoatImages.scriptOf(steps)
        const version = new Bun.CryptoHasher("sha256")
          .update(`${config.image}\0${input.config.size}\0${script}`)
          .digest("hex")
          .slice(0, 16)
        return yield* BoatImages.start(client, {
          owner,
          image: `ren-${Identifier.suffix(input.machineTemplateId).toLowerCase()}-${version}`,
          system: Option.some(config.image),
          size: input.config.size,
          script,
        })
      }),
      status: (id) => BoatImages.status(client, id),
    },
    usage: [
      yield* BoatUsage.metered(client, owner),
      {
        _tag: "Unmetered",
        part: "Boat’s monthly plan, its extra starts and its saved snapshots",
        reason: "Boat bills them to the account, not to a machine",
      },
      {
        _tag: "Unmetered",
        part: "the machines at Boat that build templates",
        reason: "a build has no machine of Ren; Ren logs the time that Boat billed for them",
      },
    ],
  })
})
