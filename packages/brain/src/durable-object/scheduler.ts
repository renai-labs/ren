export * as DurableObjectScheduler from "./scheduler.js"

import { Clock, Context, Duration, Effect, FiberSet, Layer, Option, Record, Schema } from "effect"
import { BrainStorage } from "../brain-storage.js"
import { Scheduler } from "../scheduler.js"

interface Entry {
  readonly run: Effect.Effect<Scheduler.Next>
  state: "waiting" | "running" | "runningAndTriggered"
}

type Times = Readonly<Record<string, number>>

export class Alarm extends Context.Service<Alarm, { readonly fired: Effect.Effect<void> }>()(
  "@ren/brain/DurableObjectScheduler/Alarm",
) {}

export const layer = (alarm: Pick<DurableObjectStorage, "getAlarm" | "setAlarm" | "deleteAlarm">) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const fork = yield* FiberSet.makeRuntime()
      const storage = yield* BrainStorage.Service
      const jobs = new Map<Scheduler.Job, Entry>()
      const stored = yield* Effect.promise(() => storage.get(Scheduler.storedTimesKey))
      const state: { times: Option.Option<Times> } = {
        times: Option.map(Option.fromNullishOr(stored), (text) =>
          Option.getOrElse(Schema.decodeUnknownOption(Scheduler.StoredTimes)(text), () => ({})),
        ),
      }
      const timesNow = () => Option.getOrElse(state.times, (): Times => ({}))

      const arm = (times: Times) =>
        Record.size(times) === 0 ? alarm.deleteAlarm() : alarm.setAlarm(Math.min(...Object.values(times)))

      const keep = (times: Times) => {
        state.times = Option.some(times)
        return Promise.all([
          storage.put(Scheduler.storedTimesKey, Schema.encodeSync(Scheduler.StoredTimes)(times)),
          arm(times),
        ])
      }

      const withTime = (times: Times, name: Scheduler.Job, now: number, next: Scheduler.Next): Times =>
        next === Scheduler.whenTriggered
          ? Record.remove(times, name)
          : { ...times, [name]: now + Math.ceil(Duration.toMillis(next)) }

      const whileRunning = Duration.millis(Scheduler.failedJobAgainMs)

      const loop = (name: Scheduler.Job, entry: Entry): Effect.Effect<void> =>
        Effect.gen(function* () {
          const next = yield* Scheduler.once(name, entry.run)
          const now = yield* Clock.currentTimeMillis
          const isTriggered = yield* Effect.promise(async () => {
            const again = entry.state === "runningAndTriggered"
            entry.state = again ? "running" : "waiting"
            await keep(withTime(timesNow(), name, now, again ? whileRunning : next))
            return again
          })
          if (isTriggered) yield* loop(name, entry)
        })

      const start = (names: ReadonlyArray<Scheduler.Job>, options: { readonly isTrigger: boolean }) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          const waiting = yield* Effect.promise(async () => {
            const found = names.flatMap((name) => {
              const entry = jobs.get(name)
              return entry ? [{ name, entry }] : []
            })
            const first = found.filter((each) => each.entry.state === "waiting")
            for (const each of found) {
              if (each.entry.state === "waiting") each.entry.state = "running"
              else if (options.isTrigger) each.entry.state = "runningAndTriggered"
            }
            const known = Record.filter(timesNow(), (_, name) => [...jobs.keys()].some((each) => each === name))
            await keep(found.reduce<Times>((times, each) => withTime(times, each.name, now, whileRunning), known))
            return first
          })
          yield* Effect.sync(() => {
            for (const each of waiting) fork(loop(each.name, each.entry).pipe(Effect.withErrorReporting))
          })
        }).pipe(Effect.uninterruptible)

      if (Record.size(timesNow()) > 0 && !(yield* Effect.promise(() => alarm.getAlarm())))
        yield* Effect.promise(() => arm(timesNow()))

      return Context.make(
        Scheduler.Service,
        Scheduler.Service.of({
          job: (name, run) => Effect.sync(() => void jobs.set(name, { run, state: "waiting" })),
          trigger: (name) => start([name], { isTrigger: true }),
        }),
      ).pipe(
        Context.add(
          Alarm,
          Alarm.of({
            fired: Effect.flatMap(Clock.currentTimeMillis, (now) =>
              start(
                [...jobs.keys()].filter((name) =>
                  Option.match(state.times, {
                    onNone: () => true,
                    onSome: (times) => (times[name] ?? Number.POSITIVE_INFINITY) <= now,
                  }),
                ),
                { isTrigger: false },
              ),
            ),
          }),
        ),
      )
    }),
  )
