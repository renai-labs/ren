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

// oxlint-disable-next-line ren/no-comments -- Two rules of a Durable Object shape this. It applies writes in the order in which they are given, so each change gives the times and the alarm to the storage in one step, without a lock. And `storage.transaction` holds back every step that waits when it starts: a run that shared the queue of steps of a request, or that waited for a lock of it, would block a request that opens the harness for ever. So each run is a root fiber.
export const layer = (alarm: Pick<DurableObjectStorage, "getAlarm" | "setAlarm" | "deleteAlarm">) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const fork = yield* FiberSet.makeRuntime()
      const storage = yield* BrainStorage.Service
      const jobs = new Map<Scheduler.Job, Entry>()
      const stored = yield* Effect.promise(() => storage.get(Scheduler.storedTimesKey))
      const alarmAt = yield* Effect.promise(() => alarm.getAlarm())
      const decoded = Schema.decodeUnknownOption(Scheduler.StoredTimes)(stored)
      // oxlint-disable-next-line ren/no-comments -- Before the scheduler, one alarm meant all three jobs. A request can arrive before that alarm.
      const state: { times: Times; wake: number | null; legacy: boolean } = {
        times: Option.getOrElse(decoded, () => (alarmAt ? { pull: alarmAt, reconcile: alarmAt, save: alarmAt } : {})),
        wake: alarmAt,
        legacy: Option.isNone(decoded) && !alarmAt,
      }
      // oxlint-disable-next-line ren/no-comments -- The previous object may have died before the change watcher scheduled its save. Check once on reopening, keeping any retry already scheduled.
      if (state.times.reconcile && !state.times.save) state.times = { ...state.times, save: state.times.reconcile }
      const clock = yield* Clock.Clock
      const arm = (times: Times) => {
        if (Record.size(times) === 0) {
          state.wake = null
          return alarm.deleteAlarm()
        }
        const earliest = Math.min(...Object.values(times))
        state.wake = times.save
          ? Math.min(earliest, state.wake ?? Infinity, clock.currentTimeMillisUnsafe() + Scheduler.failedJobAgainMs)
          : earliest
        return alarm.setAlarm(state.wake)
      }

      const keep = (times: Times, starting: ReadonlyArray<Entry>) => {
        state.legacy = false
        state.times = times
        return Promise.all([
          storage.put(Scheduler.storedTimesKey, Schema.encodeSync(Scheduler.StoredTimes)(times)),
          arm(times),
        ]).catch(async (error: unknown) => {
          for (const entry of starting) entry.state = "waiting"
          if (starting.length > 0) await arm(state.times)
          throw error
        })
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
            await keep(withTime(state.times, name, now, again ? whileRunning : next), again ? [entry] : [])
            return again
          })
          if (isTriggered) yield* loop(name, entry)
        })

      // oxlint-disable-next-line ren/no-comments -- The times are kept before any run starts. A job that still runs only gets a later time.
      const start = (trigger?: Scheduler.Job) =>
        Effect.gen(function* () {
          const waiting = yield* Effect.promise(async () => {
            const now = clock.currentTimeMillisUnsafe()
            if (!trigger && (state.wake ?? 0) <= now) state.wake = null
            const names = trigger
              ? [trigger]
              : [...jobs.keys()].filter((name) => state.legacy || (state.times[name] ?? Infinity) <= now)
            const found = names.flatMap((name) => {
              const entry = jobs.get(name)
              return entry ? [{ name, entry }] : []
            })
            const first = found.filter((each) => each.entry.state === "waiting")
            for (const each of found) {
              if (each.entry.state === "waiting") each.entry.state = "running"
              else if (trigger) each.entry.state = "runningAndTriggered"
            }
            const known = Record.filter(state.times, (_, name) => [...jobs.keys()].some((each) => each === name))
            const due = trigger ? first : found
            if (trigger && due.length === 0) return first
            await keep(
              due.reduce<Times>((times, each) => withTime(times, each.name, now, whileRunning), known),
              first.map((each) => each.entry),
            )
            return first
          })
          yield* Effect.sync(() => {
            for (const each of waiting) fork(loop(each.name, each.entry).pipe(Effect.withErrorReporting))
          })
        }).pipe(Effect.uninterruptible)

      if (Record.size(state.times) > 0) yield* Effect.promise(() => arm(state.times))

      return Context.make(
        Scheduler.Service,
        Scheduler.Service.of({
          job: (name, run) => Effect.sync(() => void jobs.set(name, { run, state: "waiting" })),
          trigger: (name) => start(name),
        }),
      ).pipe(Context.add(Alarm, Alarm.of({ fired: start() })))
    }),
  )
