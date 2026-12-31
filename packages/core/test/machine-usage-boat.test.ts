import { afterAll, beforeEach, expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { asc } from "drizzle-orm"
import { Clock, ConfigProvider, DateTime, Duration, Effect, Layer, Logger } from "effect"
import { FetchHttpClient } from "effect/http"
import { DurableRunner } from "../src/durable-runner.js"
import { Boat } from "../src/machine-provider/boat.js"
import { MachineUsage } from "../src/machine-usage.js"
import { Machines } from "../src/machines.js"
import { Usage } from "../src/usage.js"
import { BoatServer } from "./lib/boat-server.js"
import { testEffect } from "./lib/effect.js"

const boat = BoatServer.make({ key: "boat_test" })
afterAll(() => boat.stop())
beforeEach(() => boat.reset())

// oxlint-disable-next-line ren/no-comments -- A server process: each one that a test builds has read nothing yet.
const process = Layer.fresh(MachineUsage.layer).pipe(
  Layer.provide(Layer.fresh(Machines.layer([Boat.provider]))),
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(
    ConfigProvider.layer(
      ConfigProvider.fromUnknown({
        BOAT_API_KEY: "boat_test",
        BOAT_API_URL: boat.url,
        BOAT_IMAGE: "ren-hand-1",
        BOAT_OWNER: "ren-test",
        DEVICE_RELAY: "server",
      }),
    ),
  ),
)

const it = testEffect(
  Usage.layer.pipe(Layer.provideMerge(DurableRunner.layerMemory), Layer.provideMerge(Testing.layer)),
)

const minute = 60_000
const hour = 60 * minute

// oxlint-disable-next-line ren/no-comments -- Noon of yesterday: every hour that a test uses is over.
const noon =
  DateTime.toEpochMillis(DateTime.startOf(DateTime.subtractDuration(DateTime.nowUnsafe(), Duration.days(1)), "day")) +
  12 * hour

const at = (ms: number) => new Date(noon + ms)

const run = (start: number, end: number | null) => ({ start: noon + start, end: end === null ? null : noon + end })

const suffix = "01M5VZPQGNDCJ83K6SSKJMWH91"

const machine = (sandboxId: string, id = `env_${suffix}`, owner = "ren-test") => ({
  id: sandboxId,
  labels: {
    ren_owner: owner,
    ren_machine: `${owner}/${id}/2`,
    ren_kind: "hand",
    ren_id: id,
    ren_generation: "2",
    ren_organization: "org_01",
    ren_space: "spc_01",
    ren_sandbox: `${owner}/${sandboxId}`,
  },
})

const stored = Effect.flatMap(Database.Service, (database) =>
  database.db
    .select()
    .from(Database.Schema.usage_event)
    .orderBy(asc(Database.Schema.usage_event.time), asc(Database.Schema.usage_event.id))
    .pipe(Effect.orDie),
)

const costs = Effect.map(stored, (rows) => rows.map((row) => row.cost_micro_usd))

const sweeps = (body: (sweep: Effect.Effect<void>) => Effect.Effect<unknown, unknown, Database.Service>) => {
  const messages: Array<string> = []
  return Effect.gen(function* () {
    const usage = yield* MachineUsage.Service
    yield* body(usage.sweep)
    return messages.filter((message) => !message.startsWith("Ren records no machine cost"))
  }).pipe(
    Effect.provide(process),
    Effect.provide(Logger.layer([Logger.make((options) => void messages.push(String(options.message)))])),
  )
}

it.live("records what Boat billed for each run of a machine in each hour, one time", () =>
  Effect.gen(function* () {
    boat.add({ ...machine("bx_aaaaaaaa"), type: "large", runs: [run(0, 10 * minute), run(50 * minute, 80 * minute)] })
    boat.add({ ...machine("bx_bbbbbbbb", undefined, "ren-other"), runs: [run(0, 10 * minute)] })
    boat.add({ id: "bx_cccccccc", runs: [run(0, 10 * minute)] })
    const messages = yield* sweeps((sweep) => Effect.andThen(sweep, sweep))
    const shared = {
      source: "boat",
      type: "machine.compute",
      workload: `hand:env_${suffix}:2`,
      organization: "org_01",
      space: "spc_01",
      brain: null,
      payer: "ren",
      provider: "boat",
    }
    const data = (duration_ms: number) => ({
      machine_id: `mch_${suffix}`,
      instance_id: "bx_aaaaaaaa",
      part: "machine",
      duration_ms,
      vcpu_ms: 8 * duration_ms,
      memory_mib_ms: 16_384 * duration_ms,
    })
    expect(yield* stored).toMatchObject([
      {
        ...shared,
        id: `bx_aaaaaaaa:${at(0).toISOString()}`,
        time: at(10 * minute),
        cost_micro_usd: 12_000,
        data: data(10 * minute),
      },
      { ...shared, time: at(hour), cost_micro_usd: 12_000, data: data(10 * minute) },
      { ...shared, time: at(80 * minute), cost_micro_usd: 24_000, data: data(20 * minute) },
    ])
    expect(messages).toEqual([])
  }),
)

it.live("a new server process that reads the same runs again records them one time", () =>
  Effect.gen(function* () {
    boat.add({ ...machine("bx_aaaaaaaa"), runs: [run(0, 90 * minute)] })
    yield* sweeps((sweep) => sweep)
    yield* sweeps((sweep) => sweep)
    expect(yield* costs).toEqual([36_000, 18_000])
  }),
)

it.live("three chats on one machine cost what one machine costs", () =>
  Effect.gen(function* () {
    const sandbox = boat.add({ ...machine("bx_aaaaaaaa"), runs: [run(0, hour)] })
    for (const chat of ["ses_1", "ses_2", "ses_3"]) sandbox.files.set(`/home/user/workspace/${chat}/notes.md`, chat)
    yield* sweeps((sweep) => sweep)
    expect(yield* costs).toEqual([36_000])
  }),
)

it.live("a machine that sleeps costs nothing, and one that idles awake costs its time", () =>
  Effect.gen(function* () {
    boat.add({ ...machine("bx_aaaaaaaa"), state: "archived", runs: [run(0, minute), run(5 * hour, 5 * hour + minute)] })
    yield* sweeps((sweep) => sweep)
    expect(yield* costs).toEqual([600, 600])
  }),
)

it.live("a run of seconds costs seconds, and one that goes on is billed again each hour until it ends", () =>
  Effect.gen(function* () {
    boat.add({ ...machine("bx_aaaaaaaa"), runs: [run(0, 5_000)] })
    const always = boat.add({
      ...machine("bx_bbbbbbbb", "env_01M5VZPQGNDCJ83K6SSKJMWH92"),
      runs: [run(30 * minute, null)],
    })
    yield* sweeps((sweep) => sweep)
    const rows = yield* stored
    expect(rows.at(0)).toMatchObject({ cost_micro_usd: 50, data: { duration_ms: 5_000 } })
    const hours = rows.slice(1)
    expect(hours.slice(0, 3).map((row) => [row.time, row.cost_micro_usd])).toEqual([
      [at(hour), 18_000],
      [at(2 * hour), 36_000],
      [at(3 * hour), 36_000],
    ])
    expect(new Set(hours.map((row) => row.id)).size).toBe(hours.length)
    const last = always.runs.at(0)
    if (last) last.end = Date.now()
    yield* sweeps((sweep) => sweep)
    expect((yield* stored).length).toBe(rows.length)
  }),
)

it.live("a minimum that Boat adds to a run is recorded as Boat billed it", () =>
  Effect.gen(function* () {
    boat.add({ ...machine("bx_aaaaaaaa"), runs: [run(0, 5_000)], minimumSeconds: 60 })
    expect(yield* sweeps((sweep) => sweep)).toEqual([])
    expect(yield* costs).toEqual([600])
  }),
)

it.live("a run one second short of the minimum is recorded as the minimum", () =>
  Effect.gen(function* () {
    boat.add({ ...machine("bx_aaaaaaaa"), runs: [run(0, 59_000)], minimumSeconds: 60 })
    expect(yield* sweeps((sweep) => sweep)).toEqual([])
    expect(yield* stored).toMatchObject([{ cost_micro_usd: 600, data: { duration_ms: minute } }])
  }),
)

it.live("a run over the end of an hour is recorded with one minimum, not one for each hour", () =>
  Effect.gen(function* () {
    boat.add({
      ...machine("bx_aaaaaaaa"),
      runs: [run(hour - 3_000, hour + 2_000), run(3 * hour, 3 * hour + 10 * minute)],
      minimumSeconds: 60,
    })
    boat.add({ ...machine("bx_bbbbbbbb"), type: "large", runs: [run(0, hour + 5_000)], minimumSeconds: 60 })
    expect(yield* sweeps((sweep) => Effect.andThen(sweep, sweep))).toEqual([])
    const rows = yield* stored
    const costOf = (id: string) => rows.filter((row) => row.id.startsWith(id)).map((row) => row.cost_micro_usd)
    expect(costOf("bx_aaaaaaaa")).toEqual([360, 240, 6_000])
    expect(costOf("bx_bbbbbbbb")).toEqual([72_000, 100])
  }),
)

it.live("a short run over the end of the last hour waits until its whole bill is known", () =>
  Effect.gen(function* () {
    const lastHour = DateTime.toEpochMillis(
      DateTime.startOf(DateTime.subtractDuration(DateTime.nowUnsafe(), Duration.minutes(15)), "hour"),
    )
    boat.add({
      ...machine("bx_aaaaaaaa"),
      runs: [run(0, hour), { start: lastHour - 3_000, end: lastHour + 2_000 }],
      minimumSeconds: 60,
    })
    const messages = yield* sweeps((sweep) =>
      Effect.gen(function* () {
        yield* sweep
        expect(yield* costs).toEqual([36_000])
        const clock = yield* Clock.Clock
        const later = Duration.toMillis(Duration.hours(1))
        yield* sweep.pipe(
          Effect.provideService(Clock.Clock, {
            currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe() + later,
            currentTimeMillis: Effect.map(clock.currentTimeMillis, (now) => now + later),
            currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
            currentTimeNanos: clock.currentTimeNanos,
            monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
            monotonicTimeNanos: clock.monotonicTimeNanos,
            sleep: (duration) => clock.sleep(duration),
          }),
        )
      }),
    )
    expect(messages).toEqual([])
    expect(yield* costs).toEqual([36_000, 360, 240])
  }),
)

it.live("a machine that Ren deleted still has its last run recorded", () =>
  Effect.gen(function* () {
    boat.add({ ...machine("bx_aaaaaaaa"), isDeleted: true, runs: [run(0, 10 * minute)] })
    yield* sweeps((sweep) => sweep)
    expect(yield* costs).toEqual([6_000])
  }),
)

it.live("a run that Boat shows late is recorded, also when newer usage is stored", () =>
  Effect.gen(function* () {
    boat.add({ ...machine("bx_aaaaaaaa"), runs: [run(3 * hour, 4 * hour)] })
    yield* sweeps((sweep) =>
      Effect.gen(function* () {
        yield* sweep
        boat.add({ ...machine("bx_bbbbbbbb"), runs: [run(0, 10 * minute)] })
        yield* sweep
      }),
    )
    expect(yield* costs).toEqual([6_000, 36_000])
  }),
)

it.live("a machine whose usage cannot be read is named, and is read when Boat answers again", () =>
  Effect.gen(function* () {
    const broken = boat.add({ ...machine("bx_aaaaaaaa"), unreadable: true, runs: [run(-12 * hour, -11 * hour)] })
    boat.add({ ...machine("bx_bbbbbbbb"), runs: [run(0, hour)] })
    const messages = yield* sweeps((sweep) =>
      Effect.gen(function* () {
        yield* sweep
        expect(yield* costs).toEqual([36_000])
        broken.unreadable = false
        yield* sweep
      }),
    )
    expect(messages).toHaveLength(1)
    expect(messages.at(0)).toContain("The usage of Boat sandbox bx_aaaaaaaa")
    expect(messages.at(0)).toContain("could not be read; the next sweep reads it again")
    expect(yield* costs).toEqual([36_000, 36_000])
  }),
)

it.live("a restart does not lose usage that the last process could not read", () =>
  Effect.gen(function* () {
    const broken = boat.add({ ...machine("bx_aaaaaaaa"), unreadable: true, runs: [run(-12 * hour, -11 * hour)] })
    boat.add({ ...machine("bx_bbbbbbbb"), runs: [run(0, hour)] })
    yield* sweeps((sweep) => sweep)
    broken.unreadable = false
    yield* sweeps((sweep) => sweep)
    expect(yield* costs).toEqual([36_000, 36_000])
  }),
)

it.live("time that Boat billed without a run is named, not recorded as zero, and recorded once the run shows", () =>
  Effect.gen(function* () {
    const sandbox = boat.add({ ...machine("bx_aaaaaaaa"), hidesRuns: true, runs: [run(0, 10 * minute)] })
    const messages = yield* sweeps((sweep) =>
      Effect.gen(function* () {
        yield* sweep
        expect(yield* stored).toEqual([])
        sandbox.hidesRuns = false
        yield* sweep
      }),
    )
    expect(messages).toHaveLength(1)
    expect(messages.at(0)).toContain("Boat billed 600 seconds of sandbox bx_aaaaaaaa")
    expect(yield* costs).toEqual([6_000])
  }),
)

it.live("time that Boat does not bill, after a stop that it refused, is not a cost", () =>
  Effect.gen(function* () {
    boat.add({
      ...machine("bx_aaaaaaaa"),
      runs: [run(0, 2 * hour)],
      unbilled: run(90 * minute, 2 * hour),
    })
    expect(yield* sweeps((sweep) => sweep)).toEqual([])
    expect(yield* costs).toEqual([36_000, 18_000])
  }),
)

it.live("a start that failed before it was a machine, and a template build, are named with their cost", () =>
  Effect.gen(function* () {
    boat.add({ id: "bx_aaaaaaaa", isDeleted: true, labels: { ren_owner: "ren-test" }, runs: [run(0, 5 * minute)] })
    const messages = yield* sweeps((sweep) => Effect.andThen(sweep, sweep))
    expect(messages).toHaveLength(1)
    expect(messages.at(0)).toContain("Boat billed 300 seconds ($0.003000)")
    expect(yield* stored).toEqual([])
  }),
)

it.live("a refused key records nothing and says so, and the usage is recorded once the key works", () =>
  Effect.gen(function* () {
    boat.add({ ...machine("bx_aaaaaaaa"), runs: [run(0, hour)] })
    boat.faults.push({ on: "GET /api/v1/usage", answer: () => boat.refuse(401, "unauthorized", "Unauthorized") })
    const messages = yield* sweeps((sweep) =>
      Effect.gen(function* () {
        yield* sweep
        expect(yield* stored).toEqual([])
        yield* sweep
      }),
    )
    expect(messages.at(0)).toContain("The usage of boat was not read")
    expect(yield* costs).toEqual([36_000])
  }),
)
