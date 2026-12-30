export * as Laptop from "./laptop.js"

import { BunServices, BunSocket } from "@effect/platform-bun"
import { DeviceExecutor } from "@ren/executor/device/device"
import { Executor } from "@ren/executor/executor"
import type { HandApi } from "@ren/hand-api/hand-api"
import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import { ConfigProvider, Effect, Fiber, Layer, Queue, Redacted, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { TestClock } from "effect/testing"
import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Recorder } from "./recorder.js"
import type { TestRen } from "./ren.js"

const folder = (name: string) => Effect.promise(() => mkdtemp(join(tmpdir(), `ren-relay-${name}-`)))

// oxlint-disable-next-line ren/no-comments -- Stands in for every program that the device itself starts, so that no test asks the browse of the person who runs it.
const browse = (names: () => ReadonlyArray<string>) =>
  Layer.effect(
    ChildProcessSpawner.ChildProcessSpawner,
    Effect.map(ChildProcessSpawner.ChildProcessSpawner, (spawner) =>
      ChildProcessSpawner.make(() =>
        spawner.spawn(
          ChildProcess.make("echo", [
            JSON.stringify({ extension: { browsers: names().map((name) => ({ name, connected: true })) } }),
          ]),
        ),
      ),
    ),
  ).pipe(Layer.provide(BunServices.layer))

export const start = Effect.fnUntraced(function* (
  computer: TestRen.Computer,
  options: {
    readonly home?: string
    readonly clockIsAheadMs?: number
    readonly afterSpawn?: Effect.Effect<void>
    readonly onStatus?: (status: DeviceExecutor.Status) => void
    readonly browsers?: () => ReadonlyArray<string>
  } = {},
) {
  const home = options.home ?? (yield* folder("home"))
  const root = yield* folder("root")
  const statuses = yield* Queue.unbounded<DeviceExecutor.Status>()
  const openedAnswers = yield* Queue.unbounded<HandApi.ProcessID>()
  const endedAnswers = yield* Queue.unbounded<HandApi.ProcessID>()
  const reasons: Array<string> = []
  const recorder = Recorder.make()
  const clock = yield* Layer.build(TestClock.layer())
  yield* TestClock.setTime(Date.now() + (options.clockIsAheadMs ?? 0)).pipe(Effect.provide(clock))
  const observed = Layer.effect(
    Executor.Service,
    Effect.map(Executor.Service, (executor) =>
      Executor.Service.of({
        ...executor,
        spawn: (caller, input) => Effect.tap(executor.spawn(caller, input), () => options.afterSpawn ?? Effect.void),
        output: (brain, id, cursor, window) =>
          Effect.map(executor.output(brain, id, cursor, window), (events) =>
            events.pipe(Stream.onStart(Queue.offer(openedAnswers, id)), Stream.ensuring(Queue.offer(endedAnswers, id))),
          ),
      }),
    ),
  ).pipe(
    Layer.provide(Executor.layer),
    Layer.provide(BunServices.layer),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          [ExecutorVariables.machineId]: computer.machine,
          HOME: home,
          EXECUTOR_WORKSPACE: root,
          EXECUTOR_SETUP_DIRECTORY: `${root}.setup`,
        }),
      ),
    ),
  )
  const fiber = yield* DeviceExecutor.run({
    onCanSleep: Effect.void,
    url: computer.renUrl,
    deviceToken: Redacted.make(computer.deviceToken),
    root,
    onStatus: (status) => {
      if (status.type === "offline") reasons.push(status.reason)
      options.onStatus?.(status)
      return Queue.offer(statuses, status)
    },
  }).pipe(
    Effect.provide(browse(options.browsers ?? (() => []))),
    Effect.provide([observed, BunSocket.layerWebSocketConstructor, FetchHttpClient.layer, recorder.layer]),
    Effect.provide(clock),
    Effect.forkScoped,
  )
  const advance = (ms: number) => TestClock.adjust(ms).pipe(Effect.provide(clock))
  const offline = { inARow: 0 }
  return {
    home,
    root,
    statuses,
    reasons,
    openedAnswers,
    endedAnswers,
    recorder,
    advance,
    ended: Fiber.join(fiber),
    stop: Fiber.interrupt(fiber),
    online: Queue.take(statuses).pipe(
      Effect.tap((status) => {
        if (status.type === "online") offline.inARow = 0
        if (status.type !== "offline") return Effect.void
        offline.inARow += 1
        return advance(Math.min(30_000, 1000 * 2 ** (offline.inARow - 1)))
      }),
      Effect.repeat({ until: (status) => status.type === "online" }),
    ),
  }
})
