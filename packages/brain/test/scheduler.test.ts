import { describe, expect } from "bun:test"
import { testEffect } from "@ren/executor/testing"
import { Clock, Context, Deferred, Duration, Effect, Fiber, Layer, Option, Queue, Ref, Schema } from "effect"
import { TestClock } from "effect/testing"
import { BrainStorage } from "../src/brain-storage.js"
import { DurableObjectScheduler } from "../src/durable-object/scheduler.js"
import { ProcessScheduler } from "../src/process/scheduler.js"
import { Scheduler } from "../src/scheduler.js"

const it = testEffect(Layer.empty)

const kept = () => {
  const values = new Map<string, string>()
  const alarm: { at: number | null } = { at: null }
  return {
    values,
    alarm,
    times: () => Schema.decodeUnknownSync(Scheduler.StoredTimes)(values.get(Scheduler.storedTimesKey)),
    storage: BrainStorage.Service.of({
      get: (key) => Promise.resolve(values.get(key)),
      put: (key, value) => Promise.resolve(void values.set(key, value)),
      delete: (key) => Promise.resolve(values.delete(key)),
    }),
    clock: {
      getAlarm: () => Promise.resolve(alarm.at),
      setAlarm: (at: number | Date) => Promise.resolve(void (alarm.at = Number(at))),
      deleteAlarm: () => Promise.resolve(void (alarm.at = null)),
    },
  }
}

const object = Effect.fnUntraced(function* (state: ReturnType<typeof kept>) {
  const context = yield* Layer.build(
    DurableObjectScheduler.layer(state.clock).pipe(
      Layer.provide(Layer.succeed(BrainStorage.Service, state.storage)),
      Layer.fresh,
    ),
  )
  const fire = Effect.sync(() => {
    state.alarm.at = null
  }).pipe(Effect.andThen(Context.get(context, DurableObjectScheduler.Alarm).fired))
  return { scheduler: Context.get(context, Scheduler.Service), fire }
})

const inObject = Effect.gen(function* () {
  const state = kept()
  const opened = yield* object(state)
  // oxlint-disable-next-line ren/no-comments -- Cloudflare: the alarm fires when its time has passed.
  yield* Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    if (state.alarm.at !== null && state.alarm.at <= now) yield* opened.fire
    yield* Effect.sleep("100 millis")
  }).pipe(Effect.forever, Effect.forkScoped)
  return opened.scheduler
})

const inProcess = Effect.map(Layer.build(Layer.fresh(ProcessScheduler.layer)), (context) =>
  Context.get(context, Scheduler.Service),
)

const counted = Effect.fnUntraced(function* (next: Effect.Effect<Scheduler.Next>) {
  const runs = yield* Queue.unbounded<number>()
  return {
    runs,
    run: Effect.flatMap(Clock.currentTimeMillis, (now) => Queue.offer(runs, now)).pipe(Effect.andThen(next)),
  }
})

describe.each([
  ["a process", inProcess],
  ["a Durable Object", inObject],
] as const)("the scheduler of %s", (_name, open) => {
  it.effect("runs a job again after the time that it gave, and only when triggered without one", () =>
    Effect.gen(function* () {
      const scheduler = yield* open
      const job = yield* counted(
        Effect.map(Clock.currentTimeMillis, (now): Scheduler.Next =>
          now < 10_000 ? Duration.seconds(10) : Scheduler.whenTriggered,
        ),
      )
      yield* scheduler.job("save", job.run)
      yield* scheduler.trigger("save")
      yield* TestClock.adjust("9 seconds")
      expect(new Set(yield* Queue.clear(job.runs))).toEqual(new Set([0]))
      yield* TestClock.adjust("2 seconds")
      expect(yield* Queue.clear(job.runs)).toHaveLength(1)
      yield* TestClock.adjust("10 minutes")
      expect(yield* Queue.clear(job.runs)).toEqual([])
      yield* scheduler.trigger("save")
      yield* TestClock.adjust(0)
      expect(yield* Queue.clear(job.runs)).toHaveLength(1)
    }),
  )

  it.effect("never runs a job twice at one time: triggers during a run make one more run after it", () =>
    Effect.gen(function* () {
      const scheduler = yield* open
      const running = yield* Ref.make(0)
      const most = yield* Ref.make(0)
      const entered = yield* Queue.unbounded<void>()
      const gate = yield* Queue.unbounded<void>()
      yield* scheduler.job(
        "reconcile",
        Effect.gen(function* () {
          const now = yield* Ref.updateAndGet(running, (count) => count + 1)
          yield* Ref.update(most, (count) => Math.max(count, now))
          yield* Queue.offer(entered, undefined)
          yield* Queue.take(gate)
          yield* Ref.update(running, (count) => count - 1)
          return Scheduler.whenTriggered
        }),
      )
      yield* scheduler.trigger("reconcile")
      yield* Queue.take(entered)
      yield* Effect.all([scheduler.trigger("reconcile"), scheduler.trigger("reconcile")], { concurrency: "unbounded" })
      yield* Queue.offer(gate, undefined)
      yield* Queue.take(entered)
      yield* Queue.offer(gate, undefined)
      yield* TestClock.adjust("1 minute")
      expect(yield* Ref.get(most)).toBe(1)
      expect(yield* Queue.clear(entered)).toEqual([])
      expect(yield* Ref.get(running)).toBe(0)
    }),
  )

  it.effect("a job that hangs does not stop another job, and ends at its limit and runs again", () =>
    Effect.gen(function* () {
      const scheduler = yield* open
      const hung = yield* counted(Effect.never)
      const pull = yield* counted(Effect.succeed(Duration.seconds(30)))
      yield* scheduler.job("save", hung.run)
      yield* scheduler.job("pull", pull.run)
      yield* scheduler.trigger("save")
      yield* scheduler.trigger("pull")
      yield* Queue.take(hung.runs)
      yield* TestClock.adjust("4 minutes")
      expect((yield* Queue.clear(pull.runs)).length).toBeGreaterThanOrEqual(8)
      expect(yield* Queue.clear(hung.runs)).toEqual([])
      yield* TestClock.adjust("2 minutes")
      expect(yield* Queue.clear(hung.runs)).toHaveLength(1)
    }),
  )

  it.effect("a job that breaks runs again after 30 seconds", () =>
    Effect.gen(function* () {
      const scheduler = yield* open
      const broken = yield* counted(Effect.die(new Error("the job broke")))
      yield* scheduler.job("save", broken.run)
      yield* scheduler.trigger("save")
      yield* Queue.take(broken.runs)
      yield* TestClock.adjust("29 seconds")
      expect((yield* Queue.clear(broken.runs)).filter((at) => at > 0)).toEqual([])
      yield* TestClock.adjust("2 seconds")
      expect(yield* Queue.take(broken.runs)).toBeGreaterThanOrEqual(30_000)
    }),
  )
})

describe("the alarm of a Durable Object", () => {
  it.effect("a pull before a legacy alarm preserves the deadline of the other jobs across a restart", () =>
    Effect.gen(function* () {
      const state = kept()
      state.alarm.at = 12_000
      const first = yield* object(state)
      yield* first.scheduler.job("pull", Effect.succeed(Scheduler.whenTriggered))
      yield* first.scheduler.job("reconcile", Effect.never)
      yield* first.scheduler.job("save", Effect.never)
      yield* first.scheduler.trigger("pull")
      yield* TestClock.adjust(0)
      expect(state.alarm.at).toBe(12_000)
      const second = yield* object(state)
      const work = yield* counted(Effect.succeed(Scheduler.whenTriggered))
      yield* second.scheduler.job("reconcile", work.run)
      yield* second.scheduler.job("save", work.run)
      yield* TestClock.adjust(12_000)
      yield* second.fire
      yield* TestClock.adjust(0)
      expect(yield* Queue.clear(work.runs)).toEqual([12_000, 12_000])
    }),
  )

  it.effect("a failed write before dispatch leaves the job runnable on retry", () =>
    Effect.gen(function* () {
      const state = kept()
      const put = state.storage.put
      let fails = true
      const opened = yield* object({
        ...state,
        storage: {
          ...state.storage,
          put: (key, value) => (fails ? Promise.reject(new Error("failed to persist")) : put(key, value)),
        },
      })
      const job = yield* counted(Effect.succeed(Scheduler.whenTriggered))
      yield* opened.scheduler.job("save", job.run)
      yield* Effect.exit(opened.scheduler.trigger("save"))
      expect(yield* Queue.clear(job.runs)).toEqual([])
      fails = false
      yield* TestClock.adjust("30 seconds")
      yield* opened.fire
      yield* TestClock.adjust(0)
      expect(yield* Queue.clear(job.runs)).toEqual([30_000])
      expect(state.alarm.at).toBeNull()
    }),
  )

  it.effect("a failed write before a queued rerun does not strand the next trigger", () =>
    Effect.gen(function* () {
      const state = kept()
      const gate = yield* Deferred.make<void>()
      let fails = false
      const opened = yield* object({
        ...state,
        storage: {
          ...state.storage,
          put: (key, value) => (fails ? Promise.reject(new Error("write rejected")) : state.storage.put(key, value)),
        },
      })
      const job = yield* counted(Deferred.await(gate).pipe(Effect.as(Scheduler.whenTriggered)))
      yield* opened.scheduler.job("pull", job.run)
      yield* opened.scheduler.trigger("pull")
      yield* Queue.take(job.runs)
      yield* opened.scheduler.trigger("pull")
      fails = true
      yield* Deferred.succeed(gate, undefined)
      yield* TestClock.adjust("1 second")
      fails = false
      yield* opened.scheduler.trigger("pull")
      yield* TestClock.adjust(0)
      expect(yield* Queue.clear(job.runs)).toEqual([1000])
    }),
  )

  it.effect("an upgrade brings a late alarm forward and keeps an earlier one", () =>
    Effect.gen(function* () {
      const state = kept()
      state.values.set(Scheduler.storedTimesKey, JSON.stringify({ save: 120_000 }))
      state.alarm.at = 120_000
      yield* object(state)
      expect(state.alarm.at).toBe(30_000)
      yield* TestClock.adjust("29 seconds")
      yield* object(state)
      expect(state.alarm.at).toBe(30_000)
      expect(state.times()).toEqual({ save: 120_000 })
    }),
  )

  it.effect("a pull just before the alarm cannot postpone a wake for pending work", () =>
    Effect.gen(function* () {
      const state = kept()
      const opened = yield* object(state)
      yield* opened.scheduler.job("save", Effect.succeed(Duration.minutes(2)))
      yield* opened.scheduler.job("pull", Effect.succeed(Scheduler.whenTriggered))
      yield* opened.scheduler.trigger("save")
      yield* TestClock.adjust("29 seconds")
      yield* opened.scheduler.trigger("pull")
      yield* TestClock.adjust(0)
      expect(state.alarm.at).toBe(30_000)
      yield* TestClock.adjust("1 second")
      yield* opened.fire
      expect(state.alarm.at).toBe(60_000)
    }),
  )

  it.effect("triggers during a slow save do not postpone the alarm", () =>
    Effect.gen(function* () {
      const state = kept()
      const opened = yield* object(state)
      yield* opened.scheduler.job("save", Effect.never)
      yield* opened.scheduler.trigger("save")
      yield* TestClock.adjust("29 seconds")
      yield* opened.scheduler.trigger("save")
      expect(state.alarm.at).toBe(30_000)
    }),
  )

  it.effect("wakes every 30 seconds for unsaved work without shortening the retry delay", () =>
    Effect.gen(function* () {
      const state = kept()
      const opened = yield* object(state)
      const save = yield* counted(Effect.succeed(Duration.minutes(2)))
      yield* opened.scheduler.job("save", save.run)
      yield* opened.scheduler.trigger("save")
      yield* TestClock.adjust(0)
      expect(state.alarm.at).toBe(30_000)
      yield* TestClock.adjust("30 seconds")
      yield* opened.fire
      expect(state.alarm.at).toBe(60_000)
      expect(state.times()).toEqual({ save: 120_000 })
      expect(yield* Queue.clear(save.runs)).toEqual([0])
    }),
  )

  it.effect("is set before the work, and a new object runs the job that the last one did not finish", () =>
    Effect.gen(function* () {
      const state = kept()
      const entered = yield* Deferred.make<void>()
      const died = yield* Effect.scoped(
        Effect.gen(function* () {
          const first = yield* object(state)
          yield* first.scheduler.job("save", Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)))
          yield* first.scheduler.trigger("save")
          const armed = { alarm: state.alarm.at, times: state.times() }
          yield* Deferred.await(entered)
          return armed
        }),
      )
      expect(died).toEqual({ alarm: 30_000, times: { save: 30_000 } })
      yield* TestClock.adjust("30 seconds")
      const second = yield* object(state)
      const again = yield* Deferred.make<void>()
      yield* second.scheduler.job("save", Deferred.succeed(again, undefined).pipe(Effect.as(Scheduler.whenTriggered)))
      yield* second.fire
      yield* Deferred.await(again)
    }),
  )

  it.effect("finds no job when it fires twice at once, and is gone when no job has a time", () =>
    Effect.gen(function* () {
      const state = kept()
      const opened = yield* object(state)
      const nexts: Array<Scheduler.Next> = [Duration.seconds(5), Scheduler.whenTriggered]
      const job = yield* counted(Effect.sync(() => nexts.shift() ?? Scheduler.whenTriggered))
      yield* opened.scheduler.job("reconcile", job.run)
      yield* opened.scheduler.trigger("reconcile")
      yield* TestClock.adjust(0)
      expect(state.alarm.at).toBe(5000)
      yield* TestClock.adjust("5 seconds")
      yield* Effect.all([opened.fire, opened.fire], { concurrency: "unbounded" })
      yield* TestClock.adjust(0)
      expect(yield* Queue.clear(job.runs)).toEqual([0, 5000])
      expect([state.alarm.at, state.times()]).toEqual([null, {}])
    }),
  )

  it.effect("is set for the earliest job, and stays set while a long run goes on", () =>
    Effect.gen(function* () {
      const state = kept()
      const opened = yield* object(state)
      const release = yield* Deferred.make<void>()
      yield* opened.scheduler.job("pull", Effect.succeed(Duration.seconds(20)))
      yield* opened.scheduler.job("save", Deferred.await(release).pipe(Effect.as(Scheduler.whenTriggered)))
      yield* opened.scheduler.trigger("save")
      yield* opened.scheduler.trigger("pull")
      yield* TestClock.adjust(0)
      expect([state.alarm.at, state.times()]).toEqual([20_000, { save: 30_000, pull: 20_000 }])
      yield* TestClock.adjust("35 seconds")
      yield* opened.fire
      yield* TestClock.adjust(0)
      expect(state.times()).toEqual({ save: 65_000, pull: 55_000 })
      yield* Deferred.succeed(release, undefined)
      yield* TestClock.adjust(0)
      expect([state.alarm.at, state.times()]).toEqual([55_000, { pull: 55_000 }])
    }),
  )

  it.effect("runs every job when an object from before the stored times wakes", () =>
    Effect.gen(function* () {
      const state = kept()
      state.alarm.at = 0
      const opened = yield* object(state)
      const job = yield* counted(Effect.succeed(Scheduler.whenTriggered))
      yield* opened.scheduler.job("reconcile", job.run)
      yield* opened.fire
      yield* TestClock.adjust(0)
      expect(yield* Queue.clear(job.runs)).toHaveLength(1)
    }),
  )

  it.effect("is set again when an object starts with a stored time and no alarm", () =>
    Effect.gen(function* () {
      const state = kept()
      state.values.set(Scheduler.storedTimesKey, JSON.stringify({ save: 12_000 }))
      yield* object(state)
      expect(state.alarm.at).toBe(12_000)
    }),
  )

  it.effect("a trigger that arrives as a run ends still leaves an alarm for its run", () =>
    Effect.gen(function* () {
      const state = kept()
      const opened = yield* object(state)
      const seen = yield* Ref.make(Option.none<number | null>())
      const job = yield* counted(
        Effect.sync(() => state.alarm.at).pipe(
          Effect.flatMap((at) => Ref.set(seen, Option.some(at))),
          Effect.as(Scheduler.whenTriggered),
        ),
      )
      yield* opened.scheduler.job("reconcile", job.run)
      const triggers = yield* Effect.forEach(
        Array.from({ length: 20 }),
        () => opened.scheduler.trigger("reconcile").pipe(Effect.andThen(Effect.yieldNow)),
        { concurrency: 4, discard: true },
      ).pipe(Effect.forkChild)
      yield* Fiber.join(triggers)
      yield* TestClock.adjust(0)
      expect(yield* Ref.get(seen)).toEqual(Option.some(30_000))
      expect(state.alarm.at).toBeNull()
    }),
  )
})

it.effect("stopping process jobs interrupts a save and prevents later triggers from starting writers", () =>
  Effect.gen(function* () {
    const context = yield* Layer.build(Layer.fresh(ProcessScheduler.layer))
    const scheduler = Context.get(context, Scheduler.Service)
    const released = yield* Deferred.make<void>()
    const save = yield* counted(Effect.never.pipe(Effect.ensuring(Deferred.succeed(released, undefined))))
    yield* scheduler.job("save", save.run)
    yield* Queue.take(save.runs)
    yield* Context.get(context, ProcessScheduler.Stop)
    expect(yield* Deferred.isDone(released)).toBe(true)
    yield* scheduler.trigger("save")
    yield* TestClock.adjust("6 minutes")
    expect(yield* Queue.clear(save.runs)).toEqual([])
  }),
)
