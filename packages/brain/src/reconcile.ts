export * as Reconcile from "./reconcile.js"

import { Clock, Duration, Effect, Exit, Layer, Option, Ref, Scope } from "effect"
import { Brain } from "./brain.js"
import { ChatSettings } from "./chat-settings.js"
import { Fence } from "./fence.js"
import { Harness } from "./harness/harness.js"
import { HotReload } from "./hot-reload.js"
import { Scheduler } from "./scheduler.js"
import { Sync } from "./sync.js"

export interface Item {
  readonly id: string
  readonly type: "user" | "synthetic" | "compaction" | "move"
}

export interface Snapshot {
  readonly active: boolean
  readonly inbox: ReadonlyArray<Item>
  readonly unfinished: boolean
  readonly questionAgeMs: number | undefined
}

export type Work =
  | { readonly _tag: "Running" }
  | { readonly _tag: "Stop" }
  | { readonly _tag: "Queued"; readonly item: Item }
  | { readonly _tag: "Unfinished" }
  | { readonly _tag: "Idle" }

export const work = (snapshot: Snapshot, options: { readonly parkAfterMs: number; readonly mayRun: boolean }): Work => {
  if (!options.mayRun) return { _tag: snapshot.active ? "Stop" : "Idle" }
  if (snapshot.active) return { _tag: (snapshot.questionAgeMs ?? 0) >= options.parkAfterMs ? "Stop" : "Running" }
  const item = snapshot.inbox.find((candidate) => candidate.type === "user")
  if (item) return { _tag: "Queued", item }
  return { _tag: snapshot.unfinished ? "Unfinished" : "Idle" }
}

export const layer = Layer.effect(
  Brain.CheckUp,
  Effect.gen(function* () {
    const info = yield* Brain.Info
    const activity = yield* Brain.Activity
    const harness = yield* Harness.Service
    const settings = yield* ChatSettings.Service
    const fence = yield* Fence.Service
    const reload = yield* HotReload.Service
    const scheduler = yield* Scheduler.Service
    const sync = yield* Sync.Service
    const interval = Duration.millis(info.vars.ALARM_INTERVAL_MS)

    const recovered = new WeakSet<Harness.Instance>()
    // oxlint-disable-next-line ren/no-comments -- OpenCode sweeps all claims at once. A stop must record its intent first, even while it opens the harness or verifies a child belongs to the chat.
    const mayRecover = Effect.gen(function* () {
      return Option.isNone(yield* fence.closed) && (yield* Ref.get(activity.interrupting)) === 0
    })
    const recover = Effect.fn("Reconcile.recover")(function* (opened: Harness.Instance) {
      if (!(yield* mayRecover) || !(yield* reload.pull) || !(yield* sync.check)) return
      yield* fence.dispatch(
        Effect.gen(function* () {
          if (!(yield* mayRecover)) return
          yield* opened.continueTurns
          recovered.add(opened)
          yield* Ref.set(activity.dirty, true)
        }),
      )
    })
    const open = Effect.gen(function* () {
      const opened = yield* harness.get
      if (opened.needsRecovery && !recovered.has(opened))
        yield* activity.configuring.withPermit(
          Effect.suspend(() => (recovered.has(opened) ? Effect.void : recover(opened))),
        )
      return opened
    })

    return Brain.CheckUp.of({
      open,
      checkUp: Effect.gen(function* () {
        const before = yield* Ref.getAndUpdate(activity.usage, (usage) => ({ ...usage, checkUp: "timed" as const }))
        if (before.checkUp === "asked") return interval
        const isIdle = yield* Effect.scoped(
          Effect.gen(function* () {
            const opened = Option.isSome(yield* fence.closed) ? yield* harness.getIfOpen : Option.some(yield* open)
            if (Option.isNone(opened)) return true
            const instance = opened.value
            if (instance.needsRecovery && !recovered.has(instance) && Option.isNone(yield* fence.closed)) return false
            const sessions = yield* instance.sessions
            const found = yield* Effect.forEach(sessions, (session) =>
              fence.dispatch(
                Effect.gen(function* () {
                  const mayRun =
                    Option.isNone(yield* fence.closed) &&
                    !(yield* settings.chats).some((chat) => chat.id === session.id && chat.archived)
                  const next = work(session, { parkAfterMs: info.vars.PARK_AFTER_MS, mayRun })
                  if (next._tag === "Stop") yield* session.interrupt
                  if (next._tag === "Queued") yield* session.resend(next.item.id)
                  return next
                }),
              ),
            )
            if (found.some((each) => each._tag === "Unfinished")) yield* recover(instance)
            const retired = yield* fence.isRetired
            return found.every((each) => each._tag === "Idle" || (retired && each._tag === "Stop"))
          }),
        )
        const retired = yield* fence.isRetired
        if (retired) yield* Scope.close(activity.boot, Exit.void)
        else if (
          (yield* Ref.get(activity.dirty)) &&
          (yield* Clock.currentTimeMillis) >= (yield* Ref.get(activity.saveAt))
        )
          yield* scheduler.trigger("save")
        // oxlint-disable-next-line ren/no-comments -- A request that was open when this began can have started a turn after the chats were read.
        const isDone = yield* Ref.modify(activity.usage, (usage) =>
          isIdle && before.open === 0 && usage.open === 0 && usage.requests === before.requests
            ? [true, { ...usage, checkUp: "none" as const }]
            : [false, usage],
        )
        if (!isDone) return interval
        if (info.keepsHarnessOpen && !retired) return Scheduler.whenTriggered
        yield* harness.close
        if ((yield* harness.state).isOpen) return interval
        if (retired) return Scheduler.whenTriggered
        yield* scheduler.trigger("pull")
        return Scheduler.whenTriggered
      }).pipe(Effect.withSpan("Reconcile.checkUp")),
    })
  }),
)
