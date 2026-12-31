export * as TestProvider from "./hand-provider.js"

import { Machine } from "@ren/schema/machine"
import { MachineTemplate } from "@ren/schema/machine-template"
import { Effect, Option, Ref, Schema } from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import { MachineProvider } from "../../src/machine-provider.js"

const Config = Schema.Struct({
  // oxlint-disable-next-line ren/no-comments -- As E2B's config, {} is a machine without a template.
  label: Schema.NonEmptyString.annotate({ title: "Label", description: "A name for the test environments." }).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("standard")),
  ),
  ...MachineTemplate.PlatformsConfig.fields,
}).annotate({ title: "Test" })

interface Probe {
  readonly downloads: Ref.Ref<ReadonlyArray<string>>
  readonly provisions: Ref.Ref<ReadonlyArray<Machine.ID>>
  readonly destroyed: Ref.Ref<ReadonlyArray<Machine.ID>>
  readonly gone: Ref.Ref<ReadonlySet<Machine.ID>>
  readonly networks: Ref.Ref<ReadonlyArray<MachineProvider.Network>>
  readonly keptAlive: Ref.Ref<ReadonlyArray<Machine.ID>>
  // oxlint-disable-next-line ren/no-comments -- The image of each machine it made, in order: null for none.
  readonly images: Ref.Ref<ReadonlyArray<string | null>>
  readonly failing: Ref.Ref<boolean>
  readonly provider: MachineProvider.Provider
  readonly executor: HttpClient.HttpClient
}

const handOf = (options: { readonly root?: string; readonly machineHosts?: ReadonlyArray<string> }) => ({
  root: options.root ?? "/workspace",
  hosts: options.machineHosts ?? [],
})

interface ImageOptions {
  readonly stepsBetween?: (
    from: typeof Config.Type,
    to: typeof Config.Type,
  ) => Option.Option<ReadonlyArray<MachineProvider.Step>>
  readonly images?: {
    readonly start: (config: typeof Config.Type) => Effect.Effect<MachineProvider.BuildState, MachineProvider.Failed>
    readonly status: (id: string) => Effect.Effect<MachineProvider.BuildState, MachineProvider.Failed>
  }
}

// oxlint-disable-next-line ren/no-comments -- Steps alone give a provider whose images are ready at once.
const imagesOf = (options: ImageOptions) => {
  if (!options.images && !options.stepsBetween) return {}
  const ready = () => Effect.succeed({ _tag: "Ready" as const, image: "built" })
  const images = options.images ?? { start: ready, status: ready }
  return {
    images: {
      start: (input: { readonly config: typeof Config.Type }) => images.start(input.config),
      status: images.status,
      stepsBetween: options.stepsBetween ?? (() => Option.none()),
    },
  }
}

export const make = (
  options: ImageOptions & {
    readonly id?: string
    readonly egress?: boolean
    readonly canMount?: boolean
    readonly canColocate?: boolean
    // oxlint-disable-next-line ren/no-comments -- Its machines run a brain that cannot run tools itself.
    readonly needsHand?: boolean
    readonly canLimitHosts?: boolean
    readonly machineHosts?: ReadonlyArray<string>
    readonly root?: string
    readonly systemImage?: string
    readonly hasOwnCode?: boolean
    readonly canBootstrap?: boolean
    readonly endpoint?: (machineId: Machine.ID) => Effect.Effect<{ readonly url: string }, MachineProvider.Gone>
    // oxlint-disable-next-line ren/no-comments -- Where a create puts the machine; the endpoint then reaches it there. The endpoint by default.
    readonly place?: (
      machineId: Machine.ID,
      variables: Readonly<Record<string, string>>,
      generation: number,
    ) => Effect.Effect<{ readonly url: string }>
    readonly creating?: Effect.Effect<void, MachineProvider.Capacity>
    readonly destroying?: (machineId: Machine.ID) => Effect.Effect<void>
    // oxlint-disable-next-line ren/no-comments -- What the provider says of a machine that is not gone. It runs by default.
    readonly status?: Effect.Effect<MachineProvider.Status, MachineProvider.Failed>
  } = {},
) =>
  Effect.gen(function* () {
    const downloads = yield* Ref.make<ReadonlyArray<string>>([])
    const provisions = yield* Ref.make<ReadonlyArray<Machine.ID>>([])
    const destroyed = yield* Ref.make<ReadonlyArray<Machine.ID>>([])
    const gone = yield* Ref.make<ReadonlySet<Machine.ID>>(new Set())
    const failing = yield* Ref.make(false)
    const networks = yield* Ref.make<ReadonlyArray<MachineProvider.Network>>([])
    const keptAlive = yield* Ref.make<ReadonlyArray<Machine.ID>>([])
    const images = yield* Ref.make<ReadonlyArray<string | null>>([])
    const made = yield* Ref.make<
      ReadonlyArray<MachineProvider.Lost & { readonly binding: { readonly machineId: Machine.ID } }>
    >([])
    const endpoint =
      options.endpoint ??
      ((machineId: Machine.ID): Effect.Effect<{ readonly url: string }, MachineProvider.Gone> =>
        Effect.succeed({ url: `http://${machineId.toLowerCase()}.test/` }))
    // oxlint-disable-next-line ren/no-comments -- Like E2B: a machine that is gone answers gone to every call, also when the test ended it through its endpoint.
    const isGone = (machineId: Machine.ID) =>
      Effect.flatMap(Ref.get(gone), (all) =>
        all.has(machineId)
          ? Effect.succeed(true)
          : endpoint(machineId).pipe(
              Effect.as(false),
              Effect.catchTag("MachineProvider.Gone", () => Effect.succeed(true)),
            ),
      )
    const place = options.place
    const provider = MachineProvider.make({
      id: MachineProvider.ID.make(options.id ?? "test"),
      title: "Test",
      description: "Environments that live in the test’s memory.",
      egress: options.egress ? ["All"] : [],
      canMount: options.canMount ?? false,
      computer: { os: "linux" },
      ...(options.canColocate && {
        brain: {
          _tag: "HasOwnHand" as const,
          ownHand: () => ({ url: "http://own.test/", renUrl: "http://own.test/", root: "/workspace" }),
        },
      }),
      ...(options.needsHand && { brain: { _tag: "NeedsHand" as const } }),
      hand: handOf(options),
      ...(options.canLimitHosts && { updateNetwork: () => Effect.void }),
      ...(options.systemImage && { systemImage: options.systemImage }),
      ...(options.hasOwnCode && { hasOwnCode: true }),
      config: Config,
      binding: Schema.Struct({ machineId: Machine.ID }),
      ...(place &&
        options.canBootstrap && {
          bootstrapHand: (binding: { readonly machineId: Machine.ID }, variables: Readonly<Record<string, string>>) =>
            place(binding.machineId, variables, Number(variables.EXECUTOR_ENVIRONMENT_GENERATION)),
        }),
      life: {
        _tag: "Managed",
        create: (input) =>
          Effect.gen(function* () {
            if (options.creating) yield* options.creating
            if (yield* Ref.get(failing))
              return yield* new MachineProvider.Failed({ message: "the test provider fails" })
            const machineId = Machine.ID.make(input.labels.id)
            // oxlint-disable-next-line ren/no-comments -- A new machine for this id is not the one that was gone.
            yield* Ref.update(gone, (all) => new Set([...all].filter((id) => id !== machineId)))
            yield* Ref.update(provisions, (all) => [...all, machineId])
            yield* Ref.update(downloads, (all) => [...all, input.variables.REN_BUNDLES ?? "[]"])
            yield* Ref.update(images, (all) => [...all, Option.getOrNull(input.image)])
            yield* Ref.update(made, (all) => [
              ...all,
              {
                kind: "hand" as const,
                id: machineId,
                generation: input.labels.generation,
                binding: { machineId },
              },
            ])
            yield* Ref.update(networks, (all) => [...all, input.network])
            const found = yield* (options.place ?? endpoint)(machineId, input.variables, input.labels.generation).pipe(
              Effect.mapError((error) => new MachineProvider.Failed({ message: error.message })),
            )
            return { binding: { machineId }, url: found.url }
          }),
        resume: (binding) =>
          Effect.gen(function* () {
            if ((yield* Ref.get(gone)).has(binding.machineId))
              return yield* new MachineProvider.Gone({ message: `environment ${binding.machineId} is gone` })
            return yield* endpoint(binding.machineId)
          }),
        destroy: (binding) =>
          (options.destroying?.(binding.machineId) ?? Effect.void).pipe(
            Effect.andThen(Ref.update(destroyed, (all) => [...all, binding.machineId])),
          ),
        // oxlint-disable-next-line ren/no-comments -- Every machine it made and has not destroyed, with its labels.
        list: Effect.gen(function* () {
          const ended = yield* Ref.get(destroyed)
          return (yield* Ref.get(made)).filter((each) => !ended.includes(each.binding.machineId))
        }),
        status: (binding) =>
          Effect.flatMap(isGone(binding.machineId), (isEnded) =>
            isEnded ? Effect.succeed("gone" as const) : (options.status ?? Effect.succeed("running" as const)),
          ),
      },
      keepAlive: (binding) =>
        Effect.flatMap(isGone(binding.machineId), (isEnded) =>
          isEnded
            ? Effect.fail(new MachineProvider.Gone({ message: `environment ${binding.machineId} is gone` }))
            : Ref.update(keptAlive, (all) => [...all, binding.machineId]),
        ),
      ...imagesOf(options),
    })
    // oxlint-disable-next-line ren/no-comments -- The executor of each machine it made: it answers as Ren's does, 401 to an unsigned call, until the machine is gone.
    const executor = HttpClient.make((request) =>
      Effect.gen(function* () {
        const host = new URL(request.url).hostname
        const machine = (yield* Ref.get(provisions)).find((machineId) => host.startsWith(machineId.toLowerCase()))
        if (!machine || (yield* isGone(machine)))
          return yield* new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request, description: "no executor answers" }),
          })
        return HttpClientResponse.fromWeb(
          request,
          Response.json({ _tag: "UnauthorizedError", message: "Authentication required" }, { status: 401 }),
        )
      }),
    )
    return {
      downloads,
      provisions,
      destroyed,
      gone,
      failing,
      networks,
      keptAlive,
      images,
      provider,
      executor,
    } satisfies Probe
  })

// oxlint-disable-next-line ren/no-comments -- A provider like Cloudflare, whose platform starts the brains: Ren makes no machine there, and a brain needs a hand.
export const platform = (id: string) =>
  Effect.map(make({ id, needsHand: true }), (probe): MachineProvider.Provider => ({
    ...probe.provider,
    life: {
      _tag: "OnDemand",
      address: () => Effect.succeed({ binding: {}, url: "http://platform.test" }),
      erase: () => Effect.void,
    },
  }))

// oxlint-disable-next-line ren/no-comments -- The executors of the machines of several test providers: the first one that knows the machine answers.
export const executors = (probes: ReadonlyArray<Pick<Probe, "executor">>) =>
  HttpClient.make((request) => Effect.firstSuccessOf(probes.map((probe) => probe.executor.execute(request))))
