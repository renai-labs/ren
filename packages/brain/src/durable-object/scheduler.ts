export * as DurableObjectScheduler from "./scheduler.js"

import { Clock, Context, Duration, Effect, Layer, Option, Record, Ref, Schema, Semaphore } from "effect"
import { BrainStorage } from "../brain-storage.js"
import { Scheduler } from "../scheduler.js"

interface Entry {
  readonly run: Effect.Effect<Scheduler.Next>
  readonly state: "waiting" | "running" | "runningAndTriggered"
}

export class Alarm extends Context.Service<Alarm, { readonly fired: Effect.Effect<void> }>()(
  "@ren/brain/DurableObjectScheduler/Alarm",
) {}

// oxlint-disable-next-line ren/no-comments -- The times and the one alarm of the object change together under `lock`, and only there. A running job always has a stored time, so an object that dies during a run is started again.
export const layer = (alarm: Pick<DurableObjectStorage, "getAlarm" | "setAlarm" | "deleteAlarm">) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const scope = yield* Effect.scope
      const storage = yield* BrainStorage.Service
      const lock = yield* Semaphore.make(1)
      const jobs = yield* Ref.make<ReadonlyMap<string, Entry>>(new Map())
      const stored = yield* Effect.promise(() => storage.get(Scheduler.storedTimesKey))
      const times = yield* Ref.make(
        Option.map(Option.fromNullishOr(stored), (text) =>
          Option.getOrElse(
            Schema.decodeUnknownOption(Scheduler.StoredTimes)(text),
            (): Readonly<Record<string, number>> => ({}),
          ),
        ),
      )

      const armed = (next: Readonly<Record<string, number>>) =>
        Effect.promise(() =>
          Record.size(next) === 0 ? alarm.deleteAlarm() : alarm.setAlarm(Math.min(...Object.values(next))),
        )

      const setTime = Effect.fnUntraced(function* (name: string, after: Scheduler.Next) {
        const now = yield* Clock.currentTimeMillis
        const others = Record.remove(
          Option.getOrElse(yield* Ref.get(times), () => ({})),
          name,
        )
        const next =
          after === Scheduler.whenTriggered ? others : { ...others, [name]: now + Math.ceil(Duration.toMillis(after)) }
        yield* Ref.set(times, Option.some(next))
        yield* Effect.promise(() =>
          storage.put(Scheduler.storedTimesKey, Schema.encodeSync(Scheduler.StoredTimes)(next)),
        )
        yield* armed(next)
      })

      const mark = (name: string, entry: Entry, state: Entry["state"]) =>
        Ref.update(jobs, (all) => new Map([...all, [name, { ...entry, state }]]))

      const runAgainAfter = Duration.millis(Scheduler.failedJobAgainMs)

      const loop = (name: Scheduler.Job, run: Effect.Effect<Scheduler.Next>): Effect.Effect<void> =>
        Effect.gen(function* () {
          const next = yield* Scheduler.once(name, run)
          const isDone = yield* lock.withPermit(
            Effect.gen(function* () {
              const entry = (yield* Ref.get(jobs)).get(name)
              if (entry?.state === "runningAndTriggered") {
                yield* setTime(name, runAgainAfter)
                yield* mark(name, entry, "running")
                return false
              }
              yield* setTime(name, next)
              if (entry) yield* mark(name, entry, "waiting")
              return true
            }),
          )
          if (!isDone) yield* loop(name, run)
        })

      const start = Effect.fnUntraced(function* (name: Scheduler.Job, options: { readonly isTrigger: boolean }) {
        const entry = (yield* Ref.get(jobs)).get(name)
        if (!entry) return
        yield* setTime(name, runAgainAfter)
        if (entry.state !== "waiting") {
          if (options.isTrigger) yield* mark(name, entry, "runningAndTriggered")
          return
        }
        yield* mark(name, entry, "running")
        yield* loop(name, entry.run).pipe(Effect.withErrorReporting, Effect.forkIn(scope))
      })

      const leftWithoutAlarm = Option.filter(yield* Ref.get(times), (found) => Record.size(found) > 0)
      if (Option.isSome(leftWithoutAlarm) && !(yield* Effect.promise(() => alarm.getAlarm())))
        yield* armed(leftWithoutAlarm.value)

      return Context.make(
        Scheduler.Service,
        Scheduler.Service.of({
          job: (name, run) => Ref.update(jobs, (all) => new Map([...all, [name, { run, state: "waiting" }]])),
          trigger: (name) => lock.withPermit(start(name, { isTrigger: true })).pipe(Effect.uninterruptible),
        }),
      ).pipe(
        Context.add(
          Alarm,
          Alarm.of({
            // oxlint-disable-next-line ren/no-comments -- An object from before this scheduler has an alarm and no times: then every job runs. A job that this code does not have loses its time, or the alarm would fire for it for ever.
            fired: lock
              .withPermit(
                Effect.gen(function* () {
                  const now = yield* Clock.currentTimeMillis
                  const found = yield* Ref.get(times)
                  const names = [...(yield* Ref.get(jobs)).keys()].filter(Schema.is(Scheduler.Job))
                  yield* Effect.forEach(
                    names.filter((name) => Option.isNone(found) || (found.value[name] ?? Infinity) <= now),
                    (name) => start(name, { isTrigger: false }),
                    { discard: true },
                  )
                  const left = Record.filter(
                    Option.getOrElse(yield* Ref.get(times), () => ({})),
                    (_, name) => names.some((each) => each === name),
                  )
                  yield* Ref.set(times, Option.some(left))
                  yield* armed(left)
                }),
              )
              .pipe(Effect.uninterruptible),
          }),
        ),
      )
    }),
  )
