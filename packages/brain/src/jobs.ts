export * as Jobs from "./jobs.js"

import { Deferred, Duration, Effect, Option, Ref, Stream } from "effect"
import { Brain } from "./brain.js"
import { Fence } from "./fence.js"
import { Harness } from "./harness/harness.js"
import { HotReload } from "./hot-reload.js"
import { Reconcile } from "./reconcile.js"
import { Scheduler } from "./scheduler.js"
import { Sync } from "./sync.js"

export const pull = Effect.gen(function* () {
  const info = yield* Brain.Info
  const activity = yield* Brain.Activity
  const hotReload = yield* HotReload.Service
  const harness = yield* Harness.Service
  yield* hotReload.pull
  if (!(yield* harness.state).isOpen) return Scheduler.whenTriggered
  // oxlint-disable-next-line ren/no-comments -- Until the first pull reaches Ren, the brain tries every second: Ren makes it ready only after one.
  return Option.isSome(yield* Ref.get(activity.pulledAt))
    ? Duration.millis(info.vars.PULL_INTERVAL_MS)
    : Duration.seconds(1)
})

export const start = Effect.gen(function* () {
  const scheduler = yield* Scheduler.Service
  const reconcile = yield* Reconcile.Service
  const context = yield* Effect.context<Brain.Info | Brain.Activity | HotReload.Service | Harness.Service>()
  const sync = yield* Sync.Service
  const fence = yield* Fence.Service
  yield* scheduler.job(
    "save",
    Effect.gen(function* () {
      if (yield* fence.isRetired) return Scheduler.whenTriggered
      return Option.getOrElse(yield* sync.step, () => Scheduler.whenTriggered)
    }),
  )
  yield* scheduler.job("reconcile", reconcile.checkUp)
  yield* scheduler.job("pull", pull.pipe(Effect.provide(context)))
  yield* Deferred.await(fence.retired).pipe(
    Effect.andThen(Brain.checkUpNow),
    Effect.withErrorReporting,
    Effect.forkScoped,
  )
})

export const watch = Effect.fnUntraced(function* (opened: Harness.Instance) {
  const scheduler = yield* Scheduler.Service
  const triggers = (...names: ReadonlyArray<Scheduler.Job>) =>
    Effect.forEach(names, scheduler.trigger, { discard: true })
  yield* opened.onTurn({
    started: () => triggers("reconcile", "pull"),
    ended: () => triggers("pull", "save"),
  })
  yield* opened.chat.events.pipe(
    Stream.filter((event) => event.type.startsWith("session.") || event.type === "server.connected"),
    Stream.debounce("1 second"),
    Stream.runForEach(() => scheduler.trigger("save")),
    Effect.catchCause((cause) => Effect.logWarning("The event watch for saving stopped", cause)),
    Effect.forkScoped,
  )
})
