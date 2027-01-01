import { expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { asc, eq, sql } from "drizzle-orm"
import { Clock, ConfigProvider, DateTime, Duration, Effect, Layer, Logger, Order, Schema } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { BrainClient } from "../src/brain-client.js"
import { DurableRunner } from "../src/durable-runner.js"
import { Cloudflare } from "../src/machine-provider/cloudflare.js"
import { MachineProvider } from "../src/machine-provider.js"
import { MachineUsage } from "../src/machine-usage.js"
import { Machines } from "../src/machines.js"
import { Signer } from "../src/signer.js"
import { Usage } from "../src/usage.js"
import { testEffect } from "./lib/effect.js"
import { Host } from "./lib/host.js"
import { Seed } from "./lib/seed.js"

const pageSize = 10_000

const thisHour = DateTime.startOf(DateTime.nowUnsafe(), "hour")
const hoursAgo = (hours: number) => DateTime.formatIso(DateTime.subtractDuration(thisHour, Duration.hours(hours)))

interface Row {
  readonly dimensions: { readonly datetimeHour: string; readonly name: string; readonly objectId: string }
  readonly sum: Readonly<Record<string, number>>
  readonly avg?: { readonly sampleInterval: number }
}

const Condition = Schema.Record(Schema.String, Schema.String)
const Asked = Schema.Struct({
  query: Schema.String,
  variables: Schema.Struct({
    account: Schema.String,
    filter: Schema.Struct({
      namespaceId: Schema.String,
      datetimeHour_geq: Schema.String,
      datetimeHour_lt: Schema.String,
      OR: Schema.optionalKey(Schema.Array(Condition)),
    }),
  }),
})

const api = {
  active: [] as Array<Row>,
  requests: [] as Array<Row>,
  asked: [] as Array<typeof Asked.Type>,
  failing: false,
  failsBefore: "",
  longest: Duration.days(32),
  exact: Duration.days(1),
}

const reset = Effect.sync(() => {
  api.active = []
  api.requests = []
  api.asked = []
  api.failing = false
  api.failsBefore = ""
  api.longest = Duration.days(32)
  api.exact = Duration.days(1)
})

// oxlint-disable-next-line ren/no-comments -- What Cloudflare gives for a long time: it counts one request in ten.
const sampled = (row: Row): ReadonlyArray<Row> => {
  const requests = Math.floor((row.sum.requests ?? 0) / 10) * 10
  return requests > 0 ? [{ ...row, sum: { requests }, avg: { sampleInterval: 10 } }] : []
}

const meets = (row: Row, condition: typeof Condition.Type) =>
  Object.entries(condition).every(([name, wanted]) => {
    const { datetimeHour, name: called, objectId } = row.dimensions
    if (name === "datetimeHour") return datetimeHour === wanted
    if (name === "objectId") return objectId === wanted
    if (name === "name_gt") return called > wanted
    if (name === "datetimeHour_gt") return datetimeHour > wanted
    if (name === "objectId_gt") return objectId > wanted
    throw new Error(`The stand-in does not know the filter ${name}`)
  })

const inOrder = Order.combineAll([
  Order.mapInput(Order.String, (row: Row) => row.dimensions.datetimeHour),
  Order.mapInput(Order.String, (row: Row) => row.dimensions.objectId),
  Order.mapInput(Order.String, (row: Row) => row.dimensions.name),
])

// oxlint-disable-next-line ren/no-comments -- Answers as Cloudflare's analytics do: the rows of one namespace in the asked hours, in order, one page at a time.
const analytics = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.gen(function* () {
      if (request.body._tag !== "Uint8Array") return yield* Effect.die(new Error("The request has no body"))
      const asked = Schema.decodeUnknownSync(Schema.fromJsonString(Asked))(new TextDecoder().decode(request.body.body))
      api.asked.push(asked)
      if (api.failing || asked.variables.filter.datetimeHour_geq < api.failsBefore)
        return HttpClientResponse.fromWeb(request, Response.json({ data: null, errors: [{ message: "try later" }] }))
      const filter = asked.variables.filter
      const length = Date.parse(filter.datetimeHour_lt) - Date.parse(filter.datetimeHour_geq)
      if (length > Duration.toMillis(api.longest))
        return HttpClientResponse.fromWeb(request, Response.json({ data: null, errors: [{ message: "too long" }] }))
      const counted = length > Duration.toMillis(api.exact) ? api.requests.flatMap(sampled) : api.requests
      const rows = (asked.query.includes("durableObjectsPeriodicGroups") ? api.active : counted)
        .filter(
          (row) =>
            filter.namespaceId === "namespace-1" &&
            row.dimensions.datetimeHour >= filter.datetimeHour_geq &&
            row.dimensions.datetimeHour < filter.datetimeHour_lt &&
            (filter.OR?.some((condition) => meets(row, condition)) ?? true),
        )
        .toSorted(inOrder)
        .slice(0, pageSize)
      return HttpClientResponse.fromWeb(
        request,
        Response.json({ data: { viewer: { accounts: [{ rows }] } }, errors: null }),
      )
    }),
  ),
)

// oxlint-disable-next-line ren/no-comments -- Another provider of the same Ren, whose usage cannot be read.
const broken = Effect.succeed(
  MachineProvider.make({
    id: MachineProvider.ID.make("broken"),
    title: "Broken",
    description: "Reports no usage",
    config: Schema.Struct({}),
    binding: Schema.Struct({}),
    life: { _tag: "Connected" },
    egress: [],
    canMount: false,
    usage: () => Effect.fail(new MachineProvider.Failed({ message: "no answer" })),
  }),
)

const settings = {
  CELL_URL: "http://127.0.0.1:1",
  BRAIN_KEYS: Host.brainKeys,
  CLOUDFLARE_ACCOUNT_ID: "account-1",
  CLOUDFLARE_ANALYTICS_TOKEN: "analytics-token",
  BRAIN_OBJECT_NAMESPACE_ID: "namespace-1",
  CLOUDFLARE_GB_SECOND_MICRO_USD: "10",
  CLOUDFLARE_REQUEST_MICRO_USD: "0.5",
  CLOUDFLARE_ROW_READ_MICRO_USD: "0.01",
  CLOUDFLARE_ROW_WRITTEN_MICRO_USD: "2",
}

const layerWith = (providers: ReadonlyArray<typeof Cloudflare.provider | typeof broken>) =>
  MachineUsage.layer.pipe(
    Layer.provideMerge(Usage.layer),
    Layer.provide(
      Machines.layer<Effect.Error<typeof Cloudflare.provider>, Effect.Services<typeof Cloudflare.provider>>(providers),
    ),
    Layer.provide(BrainClient.layer.pipe(Layer.provide(Signer.layerLocal))),
    Layer.provide(analytics),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(settings))),
    Layer.provideMerge(DurableRunner.layerMemory),
    Layer.provideMerge(Testing.layer),
  )

const it = testEffect(layerWith([Cloudflare.provider]))

const active = (name: string, hour: string, seconds: number, objectId = `object-of-${name}`): Row => ({
  dimensions: { datetimeHour: hour, name, objectId },
  sum: { activeTime: seconds * 1_000_000, duration: seconds * 0.128, rowsRead: 1000, rowsWritten: 20 },
})

const requested = (name: string, hour: string, requests: number, objectId = `object-of-${name}`): Row => ({
  dimensions: { datetimeHour: hour, name, objectId },
  sum: { requests },
  avg: { sampleInterval: 1 },
})

const brainOf = Effect.gen(function* () {
  const owner = yield* Seed.owner()
  const brainId = Brain.ID.create()
  yield* Seed.brain({ ...owner, brainId, scope: "session" })
  return { ...owner, brainId }
})

// oxlint-disable-next-line ren/no-comments -- A sweep at a time that is some minutes from now.
const sweepAfter = Effect.fnUntraced(function* (minutes: number) {
  const usage = yield* MachineUsage.Service
  const clock = yield* Clock.Clock
  const later = minutes * 60_000
  yield* usage.sweep.pipe(
    Effect.provideService(Clock.Clock, {
      currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe() + later,
      currentTimeMillis: Effect.map(clock.currentTimeMillis, (millis) => millis + later),
      currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe() + BigInt(later) * 1_000_000n,
      currentTimeNanos: Effect.map(clock.currentTimeNanos, (nanos) => nanos + BigInt(later) * 1_000_000n),
      monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
      monotonicTimeNanos: clock.monotonicTimeNanos,
      sleep: (duration) => clock.sleep(duration),
    }),
  )
})

// oxlint-disable-next-line ren/no-comments -- Ren records an hour when a sweep half an hour later gives the same numbers.
const twoSweeps = Effect.andThen(sweepAfter(0), sweepAfter(30))

const collecting = (messages: Array<string>) =>
  Effect.provide(Logger.layer([Logger.make((options) => void messages.push(String(options.message)))]))

const events = Database.Schema.usage_event

const stored = Effect.flatMap(Database.Service, (database) =>
  database.db.select().from(events).where(eq(events.source, "cloudflare")).orderBy(asc(events.time)).pipe(Effect.orDie),
)

const storedByBrain = Effect.map(stored, (rows) => Object.fromEntries(rows.map((row) => [row.brain, row.data])))

it.live(
  "a brain on Cloudflare gets one usage row for each hour that it was awake, one time, at the rates in the config",
  () =>
    Effect.gen(function* () {
      yield* reset
      const brain = yield* brainOf
      api.active.push(active(brain.brainId, hoursAgo(5), 100), active(brain.brainId, hoursAgo(4), 50))
      api.requests.push(requested(brain.brainId, hoursAgo(5), 30), requested(brain.brainId, hoursAgo(4), 2))
      yield* twoSweeps
      yield* twoSweeps
      const shared = {
        source: "cloudflare",
        type: "machine.compute",
        workload: `brain:${brain.brainId}`,
        organization: brain.organizationId,
        space: brain.spaceId,
        brain: brain.brainId,
        payer: "ren",
        provider: "cloudflare",
      }
      const machine = {
        machine_id: Machine.ofBrain(brain.brainId),
        instance_id: `object-of-${brain.brainId}`,
        part: "machine",
        rows_read: 1000,
        rows_written: 20,
      }
      expect(yield* stored).toMatchObject([
        {
          ...shared,
          time: new Date(hoursAgo(4)),
          cost_micro_usd: 193,
          data: { ...machine, duration_ms: 100_000, memory_mib_ms: 12_207_031, requests: 30 },
        },
        {
          ...shared,
          time: new Date(hoursAgo(3)),
          cost_micro_usd: 115,
          data: { ...machine, duration_ms: 50_000, memory_mib_ms: 6_103_516, requests: 2 },
        },
      ])
    }),
)

it.live("an hour is recorded only when its numbers are complete, and one that arrives late is still recorded", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    api.active.push(active(brain.brainId, hoursAgo(1), 10), active(brain.brainId, hoursAgo(4), 40))
    api.requests.push(requested(brain.brainId, hoursAgo(1), 1), requested(brain.brainId, hoursAgo(4), 4))
    yield* twoSweeps
    expect((yield* stored).map((row) => row.time)).toEqual([new Date(hoursAgo(3))])
    api.active.push(active(brain.brainId, hoursAgo(9), 90))
    api.requests.push(requested(brain.brainId, hoursAgo(9), 9))
    yield* twoSweeps
    expect((yield* stored).map((row) => row.time)).toEqual([new Date(hoursAgo(8)), new Date(hoursAgo(3))])
  }),
)

it.live("an hour without its time awake is not recorded, and requests that come late are counted", () =>
  Effect.gen(function* () {
    yield* reset
    const [whole, late, timeless] = [yield* brainOf, yield* brainOf, yield* brainOf]
    api.active.push(active(whole.brainId, hoursAgo(5), 100), active(late.brainId, hoursAgo(5), 40))
    api.requests.push(requested(whole.brainId, hoursAgo(5), 30), requested(timeless.brainId, hoursAgo(5), 3))
    yield* sweepAfter(0)
    api.requests.push(requested(late.brainId, hoursAgo(5), 4))
    yield* sweepAfter(20)
    yield* sweepAfter(30)
    expect((yield* stored).map((row) => row.brain)).toEqual([whole.brainId])
    yield* sweepAfter(50)
    expect(yield* storedByBrain).toMatchObject({
      [whole.brainId]: { duration_ms: 100_000, requests: 30 },
      [late.brainId]: { duration_ms: 40_000, requests: 4 },
    })
    expect(yield* stored).toHaveLength(2)
  }),
)

it.live("a brain that stayed in memory for an hour without a request is recorded with none", () =>
  Effect.gen(function* () {
    yield* reset
    const [quiet, busy] = [yield* brainOf, yield* brainOf]
    api.active.push(active(quiet.brainId, hoursAgo(5), 3600), active(busy.brainId, hoursAgo(5), 10))
    api.requests.push(requested(busy.brainId, hoursAgo(5), 2))
    yield* twoSweeps
    expect(yield* storedByBrain).toMatchObject({
      [quiet.brainId]: { duration_ms: 3_600_000, requests: 0 },
      [busy.brainId]: { duration_ms: 10_000, requests: 2 },
    })
  }),
)

it.live("where Cloudflare counts only a sample of one hour, the estimate is recorded and named in the log", () =>
  Effect.gen(function* () {
    yield* reset
    api.exact = Duration.minutes(30)
    const [many, few] = [yield* brainOf, yield* brainOf]
    const messages: Array<string> = []
    api.active.push(active(many.brainId, hoursAgo(5), 140), active(few.brainId, hoursAgo(5), 60))
    api.requests.push(requested(many.brainId, hoursAgo(5), 15), requested(few.brainId, hoursAgo(5), 4))
    yield* twoSweeps.pipe(collecting(messages))
    expect(yield* stored).toMatchObject([{ brain: many.brainId, data: { requests: 10 } }])
    expect(messages.join()).toContain(`an estimate for object-of-${many.brainId}:${hoursAgo(5)}`)
    expect(messages.join()).not.toContain(few.brainId)
  }),
)

it.live("a part that could not be read is read again until its hours are recorded", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    const messages: Array<string> = []
    api.active.push(active(brain.brainId, hoursAgo(24 * 6), 7), active(brain.brainId, hoursAgo(5), 100))
    api.requests.push(requested(brain.brainId, hoursAgo(24 * 6), 1), requested(brain.brainId, hoursAgo(5), 30))
    api.failsBefore = hoursAgo(24 * 4)
    yield* twoSweeps.pipe(collecting(messages))
    expect((yield* stored).map((row) => row.time)).toEqual([new Date(hoursAgo(4))])
    expect(messages.join()).toContain("the next sweep reads it again")
    expect(messages.join()).not.toContain("is not recorded")
    api.failsBefore = ""
    yield* sweepAfter(35)
    yield* sweepAfter(65)
    expect((yield* stored).map((row) => row.time)).toEqual([new Date(hoursAgo(24 * 6 - 1)), new Date(hoursAgo(4))])
  }),
)

it.live("an hour is recorded only when its highest numbers come again half an hour later", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    api.active.push(active(brain.brainId, hoursAgo(5), 100))
    const sweep = (minutes: number, requests: number) =>
      Effect.suspend(() => {
        api.requests = [requested(brain.brainId, hoursAgo(5), requests)]
        return sweepAfter(minutes)
      })
    yield* sweep(0, 10)
    yield* sweep(5, 30)
    yield* sweep(30, 30)
    yield* sweep(36, 10)
    yield* sweep(70, 10)
    expect(yield* stored).toEqual([])
    yield* sweep(75, 30)
    expect(yield* stored).toMatchObject([{ data: { duration_ms: 100_000, requests: 30 } }])
  }),
)

it.live("two answers whose decimals differ only in the last digit are the same", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    const row = active(brain.brainId, hoursAgo(5), 85)
    api.requests.push(requested(brain.brainId, hoursAgo(5), 9))
    api.active = [{ ...row, sum: { ...row.sum, duration: 10.993341312000002 } }]
    yield* sweepAfter(0)
    api.active = [{ ...row, sum: { ...row.sum, duration: 10.993341312 } }]
    yield* sweepAfter(30)
    expect(yield* stored).toMatchObject([{ data: { duration_ms: 85_000, requests: 9 } }])
  }),
)

it.live("an hour that never became whole is named in the log when Ren stops reading it", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    const messages: Array<string> = []
    const day = 24 * 60
    api.requests.push(requested(brain.brainId, hoursAgo(5), 9))
    yield* Effect.andThen(sweepAfter(0), sweepAfter(6 * day)).pipe(collecting(messages))
    expect(messages.join()).not.toContain("is not recorded")
    yield* sweepAfter(8 * day).pipe(collecting(messages))
    expect(messages.join()).toContain(`object-of-${brain.brainId}:${hoursAgo(5)} is not recorded`)
    expect(yield* stored).toEqual([])
  }),
)

it.live("rows of an object that come without its name count for its brain, in the same usage row", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    const nameless = (row: Row): Row => ({ ...row, dimensions: { ...row.dimensions, name: "" } })
    api.active.push(active(brain.brainId, hoursAgo(5), 100), nameless(active(brain.brainId, hoursAgo(5), 20)))
    api.requests.push(nameless(requested(brain.brainId, hoursAgo(5), 30)))
    yield* twoSweeps
    expect(yield* stored).toMatchObject([
      { brain: brain.brainId, data: { duration_ms: 120_000, requests: 30, rows_read: 2000, rows_written: 40 } },
    ])
  }),
)

it.live("the requests are all counted, also where Cloudflare gives only a sample for a long time", () =>
  Effect.gen(function* () {
    yield* reset
    api.exact = Duration.hours(3)
    const [many, few] = [yield* brainOf, yield* brainOf]
    api.active.push(active(many.brainId, hoursAgo(5), 140), active(few.brainId, hoursAgo(100), 60))
    api.requests.push(requested(many.brainId, hoursAgo(5), 15), requested(few.brainId, hoursAgo(100), 4))
    yield* twoSweeps
    expect(yield* storedByBrain).toMatchObject({
      [many.brainId]: { requests: 15 },
      [few.brainId]: { requests: 4 },
    })
  }),
)

it.live("one query asks for a day at most, also when Ren has no usage yet", () =>
  Effect.gen(function* () {
    yield* reset
    yield* sweepAfter(0)
    const lengths = api.asked.map(
      ({ variables }) => Date.parse(variables.filter.datetimeHour_lt) - Date.parse(variables.filter.datetimeHour_geq),
    )
    expect(Math.max(...lengths)).toBeLessThanOrEqual(Duration.toMillis("1 day"))
    expect(lengths.reduce((sum, length) => sum + length, 0)).toBe(2 * Duration.toMillis("166 hours"))
  }),
)

it.live("when Cloudflare refuses a time, Ren reads it in shorter parts", () =>
  Effect.gen(function* () {
    yield* reset
    api.longest = Duration.hours(10)
    const brain = yield* brainOf
    api.active.push(active(brain.brainId, hoursAgo(24 * 6), 7), active(brain.brainId, hoursAgo(30), 100))
    api.requests.push(requested(brain.brainId, hoursAgo(24 * 6), 1), requested(brain.brainId, hoursAgo(30), 30))
    yield* twoSweeps
    expect(yield* stored).toMatchObject([{ data: { duration_ms: 7000 } }, { data: { duration_ms: 100_000 } }])
  }),
)

it.live("without all its settings the provider starts and reports no usage", () =>
  Effect.gen(function* () {
    const reports = (changed: Partial<Record<keyof typeof settings, string>>) =>
      Cloudflare.provider.pipe(
        Effect.map((provider) => provider.usage !== undefined),
        Effect.provide(BrainClient.layer.pipe(Layer.provide(Signer.layerLocal))),
        Effect.provide(analytics),
        Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({ ...settings, ...changed })),
      )
    expect(yield* reports({})).toBe(true)
    expect(yield* reports({ CLOUDFLARE_ANALYTICS_TOKEN: "" })).toBe(false)
    expect(yield* reports({ BRAIN_OBJECT_NAMESPACE_ID: "", CLOUDFLARE_REQUEST_MICRO_USD: "" })).toBe(false)
  }),
)

it.live("a brain that Ren stopped and erased keeps its last usage, and a new generation does not count it again", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    const database = yield* Database.Service
    api.active.push(active(brain.brainId, hoursAgo(5), 100))
    api.requests.push(requested(brain.brainId, hoursAgo(5), 30))
    yield* twoSweeps
    const machine = Database.Schema.machine
    yield* database.db
      .update(machine)
      .set({ generation: sql`${machine.generation} + 1`, phase: "stopped" })
      .where(eq(machine.id, Machine.ofBrain(brain.brainId)))
    api.active.push(active(brain.brainId, hoursAgo(4), 7))
    api.requests.push(requested(brain.brainId, hoursAgo(4), 1))
    yield* twoSweeps
    expect((yield* stored).map((row) => [row.organization, row.space, row.data])).toMatchObject([
      [brain.organizationId, brain.spaceId, { duration_ms: 100_000 }],
      [brain.organizationId, brain.spaceId, { duration_ms: 7000 }],
    ])
  }),
)

it.live("an object that is no brain of this Ren is not recorded", () =>
  Effect.gen(function* () {
    yield* reset
    for (const name of [Brain.ID.create(), "", "someone-else"]) {
      api.active.push(active(name, hoursAgo(5), 100))
      api.requests.push(requested(name, hoursAgo(5), 1))
    }
    yield* twoSweeps
    expect(yield* stored).toEqual([])
  }),
)

it.live("more objects than one page holds are all read, also when a page ends inside an hour", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    const others = Array.from({ length: pageSize + 5 }, (_, index) => ({
      name: `other-${index}`,
      hour: hoursAgo(index < pageSize - 2 ? 6 : 5),
      objectId: `a-${String(index).padStart(6, "0")}`,
    }))
    api.active.push(
      ...others.map((each) => active(each.name, each.hour, 1, each.objectId)),
      active(brain.brainId, hoursAgo(5), 100, "z-last"),
    )
    api.requests.push(
      ...others.map((each) => requested(each.name, each.hour, 1, each.objectId)),
      requested(brain.brainId, hoursAgo(5), 30, "z-last"),
    )
    yield* twoSweeps
    expect(yield* stored).toMatchObject([{ brain: brain.brainId, data: { duration_ms: 100_000, requests: 30 } }])
    expect(api.asked.filter((each) => each.variables.filter.OR)).toHaveLength(4)
  }),
)

it.live("a failure of the analytics fails the sweep and records nothing", () =>
  Effect.gen(function* () {
    yield* reset
    api.failing = true
    const usage = yield* MachineUsage.Service
    expect(yield* Effect.flip(usage.sweep)).toMatchObject({ _tag: "MachineProvider.Failed" })
    expect(yield* stored).toEqual([])
  }),
)

const mixed = testEffect(layerWith([broken, Cloudflare.provider]))

mixed.live("a provider whose usage cannot be read does not stop the usage of the others", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    api.active.push(active(brain.brainId, hoursAgo(5), 100))
    api.requests.push(requested(brain.brainId, hoursAgo(5), 30))
    const usage = yield* MachineUsage.Service
    expect(yield* Effect.flip(usage.sweep)).toMatchObject({ message: "no answer" })
    yield* Effect.ignore(sweepAfter(30))
    expect(yield* stored).toHaveLength(1)
  }),
)
