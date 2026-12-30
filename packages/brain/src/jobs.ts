export * as Jobs from "./jobs.js"

import { Clock, Deferred, Duration, Effect, Option, Ref, Stream } from "effect"
import { Brain } from "./brain.js"
import { Fence } from "./fence.js"
import { CurrentToken } from "./current-token.js"
import { Harness } from "./harness/harness.js"
import { HotReload } from "./hot-reload.js"
import { ModelAccess } from "./model-access.js"
import type { ModelCatalog } from "./model-catalog.js"
import type { ModelStore } from "./model-store.js"
import { Restore } from "./restore.js"
import { Scheduler } from "./scheduler.js"
import { Sync } from "./sync.js"

export const pull = Effect.gen(function* () {
  const info = yield* Brain.Info
  const activity = yield* Brain.Activity
  const hotReload = yield* HotReload.Service
  const harness = yield* Harness.Service
  const fence = yield* Fence.Service
  const scheduler = yield* Scheduler.Service
  yield* hotReload.pull
  if ((yield* Ref.get(activity.notes)).length > 0) yield* scheduler.trigger("notes")
  if ((yield* fence.isRetired) || !(yield* harness.state).isOpen) return Scheduler.whenTriggered
  // oxlint-disable-next-line ren/no-comments -- Until the first pull reaches Ren, the brain tries every second: Ren makes it ready only after one.
  return Option.isSome(yield* Ref.get(activity.pulledAt))
    ? Duration.millis(info.vars.PULL_INTERVAL_MS)
    : Duration.seconds(1)
})

// oxlint-disable-next-line ren/no-comments -- Opens each chat that a note waits for, also one that this brain does not have yet: Restore loads it and adds its notes. A chat that fails keeps its notes for the next try. It is a job of its own, so a chat that hangs does not stop the check-up of the others.
const notes = Effect.gen(function* () {
  const activity = yield* Brain.Activity
  const fence = yield* Fence.Service
  const restore = yield* Restore.Service
  const chats = new Set((yield* Ref.get(activity.notes)).map((note) => note.sessionId))
  if (chats.size === 0 || Option.isSome(yield* fence.closed)) return Scheduler.whenTriggered
  yield* Effect.scoped(ModelAccess.ensure).pipe(
    Effect.andThen(
      Effect.forEach(
        chats,
        (chat) =>
          restore
            .ensure(chat)
            .pipe(Effect.catchCause((cause) => Effect.logWarning(`The notes of chat ${chat} wait`, cause))),
        { concurrency: 8, discard: true },
      ),
    ),
    Effect.catchTag("ModelsNotConfiguredError", (error) =>
      Effect.logWarning(`The notes of Ren wait for the brain's models: ${error.message}`),
    ),
  )
  return (yield* Ref.get(activity.notes)).length > 0 ? Scheduler.failedAgain : Scheduler.whenTriggered
})

export const start = Effect.gen(function* () {
  const scheduler = yield* Scheduler.Service
  const reconcile = yield* Brain.CheckUp
  const context = yield* Effect.context<
    | Brain.Info
    | Brain.Activity
    | Brain.CheckUp
    | HotReload.Service
    | Harness.Service
    | Fence.Service
    | Scheduler.Service
    | Restore.Service
    | ModelCatalog.Service
    | ModelStore.Service
    | CurrentToken.Service
  >()
  const sync = yield* Sync.Service
  const activity = yield* Brain.Activity
  const fence = yield* Fence.Service
  yield* scheduler.job(
    "save",
    Effect.gen(function* () {
      if (yield* fence.isRetired) return Scheduler.whenTriggered
      yield* Ref.set(activity.dirty, false)
      const next = yield* sync.step
      const wait = Option.match(next, { onNone: () => 0, onSome: Duration.toMillis })
      yield* Ref.set(activity.saveAt, (yield* Clock.currentTimeMillis) + wait)
      return Option.getOrElse(next, () => Scheduler.whenTriggered)
    }),
  )
  yield* scheduler.job("reconcile", reconcile.checkUp)
  yield* scheduler.job("notes", notes.pipe(Effect.provide(context)))
  yield* scheduler.job("pull", pull.pipe(Effect.provide(context)))
  yield* Deferred.await(fence.retired).pipe(
    Effect.andThen(Brain.checkUpNow),
    Effect.withErrorReporting,
    Effect.forkScoped,
  )
})

export const watch = Effect.fnUntraced(function* (opened: Harness.Instance) {
  const scheduler = yield* Scheduler.Service
  const activity = yield* Brain.Activity
  const triggers = (...names: ReadonlyArray<Scheduler.Job>) =>
    Effect.forEach(names, scheduler.trigger, { discard: true })
  yield* opened.onTurn({
    started: () => triggers("reconcile", "pull"),
    ended: () => triggers("pull", "save"),
  })
  yield* opened.changes.pipe(
    Stream.tap(() => Ref.set(activity.dirty, true)),
    Stream.debounce("1 second"),
    Stream.runForEach(() =>
      Ref.get(activity.dirty).pipe(Effect.flatMap((dirty) => (dirty ? scheduler.trigger("save") : Effect.void))),
    ),
    Effect.catchCause((cause) => Effect.logWarning("The event watch for saving stopped", cause)),
    Effect.forkScoped,
  )
})
