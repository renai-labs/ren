export * as Reconcile from "./reconcile.js"

import { Context, Duration, Effect, Layer, Option, Ref } from "effect"
import { Brain } from "./brain.js"
import { ChatSettings } from "./chat-settings.js"
import { Fence } from "./fence.js"
import { Harness } from "./harness/harness.js"
import { Scheduler } from "./scheduler.js"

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
  | { readonly _tag: "CutOff" }
  | { readonly _tag: "Idle" }

export const work = (snapshot: Snapshot, options: { readonly parkAfterMs: number; readonly mayRun: boolean }): Work => {
  if (!options.mayRun) return { _tag: snapshot.active ? "Stop" : "Idle" }
  if (snapshot.active) return { _tag: (snapshot.questionAgeMs ?? 0) >= options.parkAfterMs ? "Stop" : "Running" }
  const item = snapshot.inbox.find((candidate) => candidate.type === "user")
  if (item) return { _tag: "Queued", item }
  return { _tag: snapshot.unfinished ? "CutOff" : "Idle" }
}

export class Service extends Context.Service<Service, { readonly checkUp: Effect.Effect<Scheduler.Next> }>()(
  "@ren/brain/Reconcile",
) {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const info = yield* Brain.Info
    const activity = yield* Brain.Activity
    const harness = yield* Harness.Service
    const settings = yield* ChatSettings.Service
    const fence = yield* Fence.Service
    const scheduler = yield* Scheduler.Service
    const interval = Duration.millis(info.vars.ALARM_INTERVAL_MS)

    const repair = Effect.fn("Reconcile.repair")(function* (opened: Harness.Instance) {
      const archived = new Set((yield* settings.chats).filter((chat) => chat.archived).map((chat) => String(chat.id)))
      const isClosed = Option.isSome(yield* fence.closed)
      const found = (yield* opened.sessions).map((session) => ({
        session,
        work: work(session, {
          parkAfterMs: info.vars.PARK_AFTER_MS,
          mayRun: !isClosed && !archived.has(session.id),
        }),
      }))
      yield* Effect.forEach(
        found,
        (each) => {
          if (each.work._tag === "Stop") return each.session.interrupt
          if (each.work._tag === "Queued") return each.session.resend(each.work.item.id)
          return Effect.void
        },
        { discard: true },
      )
      if (found.some((each) => each.work._tag === "CutOff")) yield* opened.continueTurns
      return found.every((each) => each.work._tag === "Idle")
    })

    return Service.of({
      checkUp: Effect.gen(function* () {
        const before = yield* Ref.getAndUpdate(activity.usage, (usage) => ({ ...usage, checkUp: "timed" as const }))
        if (before.checkUp === "asked") return interval
        const isIdle = yield* Effect.scoped(
          Effect.gen(function* () {
            // oxlint-disable-next-line ren/no-comments -- To open the harness continues the turns that were cut off, which a brain that Ren closed must not do.
            const opened = Option.isSome(yield* fence.closed)
              ? yield* harness.getIfOpen
              : Option.some(yield* harness.get)
            return Option.isNone(opened) || (yield* repair(opened.value))
          }),
        )
        yield* scheduler.trigger("save")
        const isDone = yield* Ref.modify(activity.usage, (usage) =>
          isIdle && usage.open === 0 && usage.requests === before.requests
            ? [true, { ...usage, checkUp: "none" as const }]
            : [false, usage],
        )
        if (!isDone) return interval
        yield* harness.close
        yield* scheduler.trigger("pull")
        return Scheduler.whenTriggered
      }).pipe(Effect.withSpan("Reconcile.checkUp")),
    })
  }),
)
