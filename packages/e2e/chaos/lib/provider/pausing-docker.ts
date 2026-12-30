export * as PausingDocker from "./pausing-docker.js"

import { MachineProvider } from "@ren/core/machine-provider"
import { Docker } from "@ren/core/machine-provider/docker"
import { Workload } from "@ren/schema/workload"
import { Duration, Effect, FiberMap, Option, Schema, Stream, Struct } from "effect"

const id = MachineProvider.ID.make("pausing-docker")

const decodeBinding = Schema.decodeUnknownEffect(Schema.Struct({ containerId: Schema.String }))

const lookEvery = Duration.millis(200)

// oxlint-disable-next-line ren/no-comments -- A local stand-in for a sandbox service: a machine stops with its memory when its countdown ends, comes back on resume, and can be gone.
export const over = Effect.fnUntraced(function* (
  docker: MachineProvider.Provider,
  options: { readonly aliveFor: Duration.Input },
) {
  const provider = yield* MachineProvider.managed(docker)
  const runDocker = yield* Docker.cli
  const countdowns = yield* FiberMap.make<string>()
  const made = new Map<string, Workload.Info & { readonly binding: Schema.Json }>()
  const containerOf = (binding: Schema.Json) =>
    decodeBinding(binding).pipe(
      Effect.map((found) => found.containerId),
      Effect.orDie,
    )
  const stateOf = Effect.fnUntraced(function* (container: string) {
    const inspected = yield* runDocker(["container", "inspect", "--format", "{{.State.Status}}", container])
    if (inspected.exitCode === 0) return inspected.stdout === "paused" ? ("paused" as const) : ("running" as const)
    if (Docker.isMissing(inspected.stderr)) return "gone" as const
    return yield* new MachineProvider.Failed({ message: inspected.stderr })
  })
  const countDown = (container: string, duration: Duration.Input) =>
    FiberMap.run(countdowns, container, Effect.delay(runDocker(["pause", container]), duration)).pipe(Effect.asVoid)
  const forget = (container: string) =>
    FiberMap.remove(countdowns, container).pipe(Effect.andThen(Effect.sync(() => made.delete(container))))

  return {
    ...provider,
    info: Struct.assign(provider.info, { id, title: "Pausing Docker" }),
    life: {
      _tag: "Managed",
      create: Effect.fnUntraced(function* (input) {
        const created = yield* provider.life.create(input)
        const container = yield* containerOf(created.binding)
        const workload = yield* Schema.decodeUnknownEffect(Workload.Info)(input.labels).pipe(Effect.orDie)
        made.set(container, { ...workload, binding: created.binding })
        yield* countDown(container, options.aliveFor)
        return created
      }),
      resume: Effect.fnUntraced(function* (binding, network) {
        const container = yield* containerOf(binding)
        if ((yield* stateOf(container)) === "paused") yield* runDocker(["unpause", container])
        const resumed = yield* provider.life.resume(binding, network)
        yield* countDown(container, options.aliveFor)
        return resumed
      }),
      status: (binding) => Effect.flatMap(containerOf(binding), stateOf),
      destroy: (binding) =>
        Effect.flatMap(containerOf(binding), forget).pipe(Effect.andThen(provider.life.destroy(binding))),
      list: Effect.sync(() => [...made.values()]),
    },
    keepAlive: Effect.fnUntraced(function* (binding, duration) {
      const container = yield* containerOf(binding)
      if ((yield* stateOf(container)) === "gone")
        return yield* new MachineProvider.Gone({ message: `The container ${container} no longer exists` })
      yield* countDown(container, duration)
    }),
    lost: Stream.tick(lookEvery).pipe(
      Stream.mapEffect(() =>
        Effect.filter([...made.keys()], (container) =>
          Effect.map(stateOf(container).pipe(Effect.option), Option.contains("gone")),
        ),
      ),
      Stream.flatMap(Stream.fromIterable),
      Stream.mapEffect((container) => Effect.sync(() => made.get(container)).pipe(Effect.tap(forget(container)))),
      Stream.filter((found) => found !== undefined),
    ),
  } satisfies MachineProvider.Provider
})
