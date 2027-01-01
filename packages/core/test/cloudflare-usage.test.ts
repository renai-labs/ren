import { expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { Brain } from "@ren/schema/brain"
import { Device } from "@ren/schema/device"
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
  readonly dimensions: {
    readonly datetimeHour: string
    readonly name: string
    readonly objectId: string
    readonly type?: string
  }
  readonly sum: Readonly<Record<string, number>>
  readonly avg?: { readonly sampleInterval: number }
  readonly namespace?: string
}

interface Container {
  readonly dimensions: {
    readonly datetimeHour: string
    readonly instanceId: string
    readonly brain: string | null
    readonly memoryMib: string | null
  }
  readonly sum: Readonly<Record<string, number>>
  readonly confidence: {
    readonly sum: { readonly allocatedMemory: { readonly lower: number; readonly upper: number } }
  }
}

const Condition = Schema.Record(Schema.String, Schema.String)
const Asked = Schema.Struct({
  query: Schema.String,
  variables: Schema.Struct({
    account: Schema.String,
    filter: Schema.Struct({
      namespaceId: Schema.optionalKey(Schema.String),
      datetimeHour_geq: Schema.String,
      datetimeHour_lt: Schema.String,
      OR: Schema.optionalKey(Schema.Array(Condition)),
    }),
  }),
})

const api = {
  active: [] as Array<Row>,
  requests: [] as Array<Row>,
  containers: [] as Array<Container>,
  containersFail: false,
  asked: [] as Array<typeof Asked.Type>,
  failing: false,
  failsBefore: "",
  longest: Duration.days(32),
  exact: Duration.days(1),
}

const reset = Effect.sync(() => {
  api.active = []
  api.requests = []
  api.containers = []
  api.containersFail = false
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

const idOf = (row: Row | Container) =>
  "objectId" in row.dimensions ? row.dimensions.objectId : row.dimensions.instanceId

const meets = (row: Row | Container, condition: typeof Condition.Type) =>
  Object.entries(condition).every(([name, wanted]) => {
    const { datetimeHour } = row.dimensions
    if (name === "datetimeHour") return datetimeHour === wanted
    if (name === "datetimeHour_gt") return datetimeHour > wanted
    if (name === ("objectId" in row.dimensions ? "objectId_geq" : "instanceId_geq")) return idOf(row) >= wanted
    throw new Error(`The stand-in does not know the filter ${name}`)
  })

const inOrder = Order.combineAll([
  Order.mapInput(Order.String, (row: Row | Container) => row.dimensions.datetimeHour),
  Order.mapInput(Order.String, idOf),
])

const refused = (message: string) => Response.json({ data: null, errors: [{ message }] })

// oxlint-disable-next-line ren/no-comments -- Answers as Cloudflare's analytics do: the rows of one namespace, or of all containers, in the asked hours, in order, one page at a time.
const analytics = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.gen(function* () {
      if (request.body._tag !== "Uint8Array") return yield* Effect.die(new Error("The request has no body"))
      const asked = Schema.decodeUnknownSync(Schema.fromJsonString(Asked))(new TextDecoder().decode(request.body.body))
      api.asked.push(asked)
      const ofContainers = asked.query.includes("containersUsageAdaptiveGroups")
      if (
        api.failing ||
        (ofContainers && api.containersFail) ||
        asked.variables.filter.datetimeHour_geq < api.failsBefore
      )
        return HttpClientResponse.fromWeb(request, refused("try later"))
      const filter = asked.variables.filter
      const length = Date.parse(filter.datetimeHour_lt) - Date.parse(filter.datetimeHour_geq)
      if (length > Duration.toMillis(api.longest)) return HttpClientResponse.fromWeb(request, refused("too long"))
      const counted = length > Duration.toMillis(api.exact) ? api.requests.flatMap(sampled) : api.requests
      const ofObjects = (asked.query.includes("durableObjectsPeriodicGroups") ? api.active : counted).filter(
        (row) => filter.namespaceId === (row.namespace ?? "namespace-1"),
      )
      const rows = (ofContainers ? api.containers : ofObjects)
        .filter(
          (row) =>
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
    usage: [
      {
        _tag: "Metered",
        source: "broken",
        read: () => Effect.fail(new MachineProvider.Failed({ message: "no answer" })),
      },
      { _tag: "Metered", source: "defective", read: () => Effect.die(new Error("a bug")) },
    ],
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
  CLOUDFLARE_CONTAINER_VCPU_SECOND_MICRO_USD: "20",
  CLOUDFLARE_CONTAINER_GIB_SECOND_MICRO_USD: "2.5",
  CLOUDFLARE_CONTAINER_DISK_GB_SECOND_MICRO_USD: "0.07",
  DEVICE_RELAY: "cloudflare",
  RELAY_OBJECT_NAMESPACE_ID: "namespace-relay",
}

const usageOf = (
  providers: ReadonlyArray<typeof Cloudflare.provider | typeof broken>,
  changed: Partial<Record<keyof typeof settings, string>> = {},
) =>
  MachineUsage.layer.pipe(
    Layer.provideMerge(Usage.layer),
    Layer.provide(
      Machines.layer<Effect.Error<typeof Cloudflare.provider>, Effect.Services<typeof Cloudflare.provider>>(providers),
    ),
    Layer.provide(BrainClient.layer.pipe(Layer.provide(Signer.layerLocal))),
    Layer.provide(analytics),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ ...settings, ...changed }))),
    Layer.provideMerge(DurableRunner.layerMemory),
  )

const layerWith = (...input: Parameters<typeof usageOf>) => usageOf(...input).pipe(Layer.provideMerge(Testing.layer))

const it = testEffect(layerWith([Cloudflare.provider]))

const active = (name: string, hour: string, seconds: number, objectId = `object-of-${name}`): Row => ({
  dimensions: { datetimeHour: hour, name, objectId },
  sum: {
    activeTime: seconds * 1_000_000,
    duration: seconds * 0.128,
    rowsRead: 1000,
    rowsWritten: 20,
  },
})

const requested = (name: string, hour: string, requests: number, objectId = `object-of-${name}`): Row => ({
  dimensions: { datetimeHour: hour, name, objectId, type: "http" },
  sum: { requests },
  avg: { sampleInterval: 1 },
})

const brainSince = Effect.fnUntraced(function* (since: string, id?: Brain.ID) {
  const owner = yield* Seed.owner()
  const brainId = id ?? Brain.ID.create()
  yield* Seed.brain({ ...owner, brainId, scope: "session" }, { provider: "cloudflare" })
  const database = yield* Database.Service
  yield* database.db
    .update(Database.Schema.brain)
    .set({ created_at: new Date(since) })
    .where(eq(Database.Schema.brain.id, brainId))
  return { ...owner, brainId }
})

const brainOf = brainSince(hoursAgo(24 * 30))

// oxlint-disable-next-line ren/no-comments -- What the daily cleanup does with a brain that no chat uses.
const deleteBrain = Effect.fnUntraced(function* (brainId: Brain.ID, at: string) {
  const database = yield* Database.Service
  const { brain, brain_erase, machine } = Database.Schema
  yield* database.db.delete(brain).where(eq(brain.id, brainId))
  yield* database.db.delete(machine).where(eq(machine.id, Machine.ofBrain(brainId)))
  yield* database.db
    .update(brain_erase)
    .set({ created_at: new Date(at) })
    .where(eq(brain_erase.brain_id, brainId))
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

// oxlint-disable-next-line ren/no-comments -- A server that starts again on the same database, with nothing in its memory.
const restarted = <A, E, R>(
  effect: Effect.Effect<A, E, R | MachineUsage.Service>,
  ...input: Parameters<typeof usageOf>
) => effect.pipe(Effect.provide(Layer.fresh(usageOf(...input))), Effect.scoped)

const stored = Effect.flatMap(Database.Service, (database) =>
  database.db.select().from(events).where(eq(events.source, "cloudflare")).orderBy(asc(events.time)).pipe(Effect.orDie),
)

const storedOf = (source: string) =>
  Effect.flatMap(Database.Service, (database) =>
    database.db.select().from(events).where(eq(events.source, source)).orderBy(asc(events.time)).pipe(Effect.orDie),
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

it.live("a brain that stayed in memory for an hour without a request is recorded with none, a day later", () =>
  Effect.gen(function* () {
    yield* reset
    const [quiet, busy] = [yield* brainOf, yield* brainOf]
    api.active.push(active(quiet.brainId, hoursAgo(5), 3600), active(busy.brainId, hoursAgo(5), 10))
    api.requests.push(requested(busy.brainId, hoursAgo(5), 2))
    yield* twoSweeps
    expect((yield* stored).map((row) => row.brain)).toEqual([busy.brainId])
    yield* sweepAfter(20 * 60)
    expect(yield* storedByBrain).toMatchObject({
      [quiet.brainId]: { duration_ms: 3_600_000, requests: 0 },
      [busy.brainId]: { duration_ms: 10_000, requests: 2 },
    })
  }),
)

it.live("requests that arrive hours after the time awake are counted, and no zero is recorded before", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    api.active.push(active(brain.brainId, hoursAgo(5), 100))
    yield* twoSweeps
    api.requests.push(requested(brain.brainId, hoursAgo(5), 30))
    yield* Effect.andThen(sweepAfter(35), sweepAfter(65))
    expect(yield* stored).toMatchObject([{ cost_micro_usd: 193, data: { requests: 30 } }])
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

it.live("a part that could not be read is not forgotten when the next sweep fails as a whole", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    api.active.push(active(brain.brainId, hoursAgo(24 * 6), 7), active(brain.brainId, hoursAgo(5), 100))
    api.requests.push(requested(brain.brainId, hoursAgo(24 * 6), 1), requested(brain.brainId, hoursAgo(5), 30))
    api.failsBefore = hoursAgo(24 * 4)
    yield* twoSweeps
    api.failing = true
    yield* sweepAfter(35)
    api.failing = false
    api.failsBefore = ""
    yield* Effect.andThen(sweepAfter(40), sweepAfter(70))
    expect((yield* stored).map((row) => row.time)).toEqual([new Date(hoursAgo(24 * 6 - 1)), new Date(hoursAgo(4))])
  }),
)

it.live("a part that could not be read is still read after a restart of the server", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    api.active.push(active(brain.brainId, hoursAgo(24 * 6), 7), active(brain.brainId, hoursAgo(5), 100))
    api.requests.push(requested(brain.brainId, hoursAgo(24 * 6), 1), requested(brain.brainId, hoursAgo(5), 30))
    api.failsBefore = hoursAgo(24 * 4)
    yield* twoSweeps
    expect((yield* stored).map((row) => row.time)).toEqual([new Date(hoursAgo(4))])
    api.failsBefore = ""
    yield* restarted(Effect.andThen(sweepAfter(35), sweepAfter(65)), [Cloudflare.provider])
    expect((yield* stored).map((row) => row.time)).toEqual([new Date(hoursAgo(24 * 6 - 1)), new Date(hoursAgo(4))])
  }),
)

it.live("an old hour that the database did not take is read and written again, and after that no more", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    const database = yield* Database.Service
    const old = [hoursAgo(24 * 6), hoursAgo(24 * 6 - 1)] as const
    api.active.push(active(brain.brainId, hoursAgo(5), 100))
    api.requests.push(requested(brain.brainId, hoursAgo(5), 30))
    api.failsBefore = hoursAgo(24 * 4)
    yield* twoSweeps
    api.failsBefore = ""
    api.active.push(active(brain.brainId, old[0], 7))
    api.requests.push(requested(brain.brainId, old[0], 1))
    yield* database.db.execute(sql.raw(`alter table usage_event add constraint refuses check (time <> '${old[1]}')`))
    yield* Effect.andThen(sweepAfter(35), sweepAfter(65))
    yield* database.db.execute(sql`alter table usage_event drop constraint refuses`)
    expect(yield* stored).toHaveLength(1)
    yield* sweepAfter(70)
    expect((yield* stored).map((row) => row.time)).toEqual([new Date(old[1]), new Date(hoursAgo(4))])
    api.asked = []
    yield* sweepAfter(75)
    expect(api.asked.every(({ variables }) => variables.filter.datetimeHour_geq > hoursAgo(28))).toBe(true)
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
    expect(lengths.reduce((sum, length) => sum + length, 0)).toBe(5 * Duration.toMillis("166 hours"))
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

it.live("without all the settings of a part the provider starts, and says which part has no usage and why", () =>
  Effect.gen(function* () {
    const parts = (changed: Partial<Record<keyof typeof settings, string>>) =>
      Cloudflare.provider.pipe(
        Effect.map((provider) =>
          provider.usage.map((meter) => (meter._tag === "Metered" ? meter.source : meter.reason)),
        ),
        Effect.provide(BrainClient.layer.pipe(Layer.provide(Signer.layerLocal))),
        Effect.provide(analytics),
        Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({ ...settings, ...changed })),
      )
    expect((yield* Effect.flip(parts({ CLOUDFLARE_GB_SECOND_MICRO_USD: "-1" })))._tag).toBe("ConfigError")
    const noKey = "CLOUDFLARE_ANALYTICS_TOKEN is not set"
    expect(yield* parts({})).toEqual(["cloudflare", "cloudflare-claude"])
    expect(yield* parts({ CLOUDFLARE_ANALYTICS_TOKEN: "" })).toEqual([noKey, noKey])
    expect(yield* parts({ BRAIN_OBJECT_NAMESPACE_ID: "", CLOUDFLARE_REQUEST_MICRO_USD: "" })).toEqual([
      "BRAIN_OBJECT_NAMESPACE_ID, CLOUDFLARE_REQUEST_MICRO_USD is not set",
      "cloudflare-claude",
    ])
    expect(yield* parts({ CLOUDFLARE_CONTAINER_VCPU_SECOND_MICRO_USD: "" })).toEqual([
      "cloudflare",
      "CLOUDFLARE_CONTAINER_VCPU_SECOND_MICRO_USD is not set",
    ])
  }),
)

const container = (
  brain: string,
  hour: string,
  used: { readonly seconds: number; readonly cpu: number },
  options: { readonly instanceId?: string; readonly memoryMib?: string; readonly isEstimate?: boolean } = {},
): Container => {
  const allocatedMemory = used.seconds * 1024 ** 3
  return {
    dimensions: {
      datetimeHour: hour,
      instanceId: options.instanceId ?? `container-of-${brain}`,
      brain,
      memoryMib: options.memoryMib ?? "1024",
    },
    sum: { cpuTimeSec: used.cpu, allocatedMemory, allocatedDisk: used.seconds * 4e9 },
    confidence: {
      sum: { allocatedMemory: { lower: options.isEstimate ? 0 : allocatedMemory, upper: allocatedMemory } },
    },
  }
}

it.live("an hour that Cloudflare gave as empty is recorded when its numbers come two days late", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    const publish = (hour: string) => {
      api.active.push(active(brain.brainId, hour, 100))
      api.requests.push(requested(brain.brainId, hour, 30))
      api.containers.push(container(brain.brainId, hour, { seconds: 100, cpu: 2.5 }))
    }
    publish(hoursAgo(6))
    publish(hoursAgo(4))
    yield* twoSweeps
    yield* sweepAfter(48 * 60)
    publish(hoursAgo(5))
    yield* sweepAfter(54 * 60)
    yield* sweepAfter(54 * 60 + 35)
    const times = [hoursAgo(5), hoursAgo(4), hoursAgo(3)]
    expect((yield* stored).map((event) => event.time.toISOString())).toEqual(times)
    expect((yield* storedOf("cloudflare-claude")).map((event) => event.time.toISOString())).toEqual(times)
  }),
)

it.live("the container of a brain gets its own usage row for each hour, one time, at the rates in the config", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    api.active.push(active(brain.brainId, hoursAgo(5), 100))
    api.requests.push(requested(brain.brainId, hoursAgo(5), 30))
    api.containers.push(
      container(brain.brainId, hoursAgo(5), { seconds: 100, cpu: 2.5 }),
      container(Brain.ID.create(), hoursAgo(5), { seconds: 100, cpu: 2.5 }),
      container("", hoursAgo(5), { seconds: 100, cpu: 2.5 }, { instanceId: "of-something-else", memoryMib: "" }),
    )
    yield* twoSweeps
    yield* twoSweeps
    expect(yield* storedOf("cloudflare-claude")).toMatchObject([
      {
        type: "machine.compute",
        time: new Date(hoursAgo(4)),
        workload: `brain:${brain.brainId}`,
        organization: brain.organizationId,
        space: brain.spaceId,
        brain: brain.brainId,
        payer: "ren",
        provider: "cloudflare",
        cost_micro_usd: 328,
        data: {
          machine_id: Machine.ofBrain(brain.brainId),
          instance_id: `container-of-${brain.brainId}`,
          part: "claude",
          duration_ms: 100_000,
          vcpu_ms: 2500,
          memory_mib_ms: 102_400_000,
          disk_mib_ms: 381_469_727,
        },
      },
    ])
    expect(yield* stored).toHaveLength(1)
  }),
)

it.live("a container that ran in two sizes in one hour gets one row with the use of both", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    const small = container(brain.brainId, hoursAgo(5), { seconds: 100, cpu: 1 })
    const large = container(brain.brainId, hoursAgo(5), { seconds: 800, cpu: 2 }, { memoryMib: "4096" })
    api.containers.push(small, large)
    yield* twoSweeps
    expect(yield* storedOf("cloudflare-claude")).toMatchObject([
      { cost_micro_usd: 2562, data: { duration_ms: 300_000, vcpu_ms: 3000, memory_mib_ms: 921_600_000 } },
    ])
  }),
)

it.live("containers of which Cloudflare counts only a sample are read in shorter parts, and an estimate is named", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    const messages: Array<string> = []
    api.containers.push(container(brain.brainId, hoursAgo(5), { seconds: 100, cpu: 1 }, { isEstimate: true }))
    yield* twoSweeps.pipe(collecting(messages))
    expect(yield* storedOf("cloudflare-claude")).toHaveLength(1)
    const oneHour = api.asked.filter(
      ({ query, variables }) =>
        query.includes("containersUsageAdaptiveGroups") &&
        variables.filter.datetimeHour_geq === hoursAgo(5) &&
        variables.filter.datetimeHour_lt === hoursAgo(4),
    )
    expect(oneHour).toHaveLength(2)
    expect(messages.join()).toContain(`an estimate for container-of-${brain.brainId}:${hoursAgo(5)}`)
  }),
)

it.live("a container without its labels does not keep the other containers from their usage", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    const used = container("", hoursAgo(5), { seconds: 100, cpu: 1 }, { instanceId: "unlabelled" })
    api.containers.push(container(brain.brainId, hoursAgo(5), { seconds: 100, cpu: 1 }), {
      ...used,
      dimensions: { ...used.dimensions, brain: null, memoryMib: null },
    })
    yield* twoSweeps
    expect((yield* storedOf("cloudflare-claude")).map((row) => row.brain)).toEqual([brain.brainId])
  }),
)

it.live("containers that cannot be read do not keep the usage of the brains, and are recorded later", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    api.active.push(active(brain.brainId, hoursAgo(5), 100))
    api.requests.push(requested(brain.brainId, hoursAgo(5), 30))
    api.containers.push(container(brain.brainId, hoursAgo(5), { seconds: 100, cpu: 2.5 }))
    api.containersFail = true
    yield* twoSweeps
    expect(yield* stored).toHaveLength(1)
    expect(yield* storedOf("cloudflare-claude")).toEqual([])
    api.containersFail = false
    yield* Effect.andThen(sweepAfter(60), sweepAfter(90))
    expect(yield* storedOf("cloudflare-claude")).toHaveLength(1)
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

it.live("the last hours of a deleted brain are recorded for the organization that had it", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    api.active.push(active(brain.brainId, hoursAgo(4), 100))
    api.requests.push(requested(brain.brainId, hoursAgo(4), 30))
    api.containers.push(container(brain.brainId, hoursAgo(4), { seconds: 100, cpu: 2.5 }))
    yield* deleteBrain(brain.brainId, hoursAgo(3))
    yield* twoSweeps
    const rows = [...(yield* stored), ...(yield* storedOf("cloudflare-claude"))]
    expect(rows).toMatchObject([
      { organization: brain.organizationId, brain: brain.brainId, space: null, cost_micro_usd: 193 },
      { organization: brain.organizationId, brain: brain.brainId, space: null, cost_micro_usd: 328 },
    ])
  }),
)

it.live("a brain ID that another organization uses again never moves the cost of an hour to the wrong one", () =>
  Effect.gen(function* () {
    yield* reset
    const messages: Array<string> = []
    const first = yield* brainOf
    yield* deleteBrain(first.brainId, hoursAgo(5.5))
    const second = yield* brainSince(hoursAgo(5.25), first.brainId)
    for (const hour of [7, 6, 5]) {
      api.active.push(active(first.brainId, hoursAgo(hour), 100))
      api.requests.push(requested(first.brainId, hoursAgo(hour), 30))
    }
    yield* twoSweeps.pipe(collecting(messages))
    expect((yield* stored).map((row) => [row.time, row.organization, row.space])).toEqual([
      [new Date(hoursAgo(6)), first.organizationId, null],
      [new Date(hoursAgo(4)), second.organizationId, second.spaceId],
    ])
    expect(
      messages.filter((message) => message.includes(`${first.brainId} in the hour from ${hoursAgo(6)}`)),
    ).toHaveLength(1)
  }),
)

it.live("an hour of a brain ID that was used more than two times is recorded only for a brain that had all of it", () =>
  Effect.gen(function* () {
    yield* reset
    const first = yield* brainOf
    yield* deleteBrain(first.brainId, hoursAgo(9))
    yield* brainSince(hoursAgo(8), first.brainId)
    yield* Seed.updateMachine(first.brainId, { generation: 2 })
    yield* deleteBrain(first.brainId, hoursAgo(9))
    const last = yield* brainSince(hoursAgo(5.5), first.brainId)
    for (const hour of [10, 7, 6, 5]) {
      api.active.push(active(first.brainId, hoursAgo(hour), 100))
      api.requests.push(requested(first.brainId, hoursAgo(hour), 30))
    }
    yield* twoSweeps
    expect((yield* stored).map((row) => [row.time, row.organization])).toEqual([
      [new Date(hoursAgo(4)), last.organizationId],
    ])
  }),
)

it.live("a brain that was stopped and started again still pays for its first hour", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainSince(hoursAgo(5.5))
    const database = yield* Database.Service
    yield* database.db.insert(Database.Schema.brain_erase).values({
      brain_id: brain.brainId,
      organization_id: brain.organizationId,
      provider: "cloudflare",
      next_generation: 2,
      created_at: new Date(hoursAgo(5.25)),
    })
    api.active.push(active(brain.brainId, hoursAgo(6), 100))
    api.requests.push(requested(brain.brainId, hoursAgo(6), 30))
    yield* twoSweeps
    expect(yield* stored).toMatchObject([{ organization: brain.organizationId, space: brain.spaceId }])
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
    // oxlint-disable-next-line ren/no-comments -- This object has two rows, and the first page ends between them.
    const split = `a-${String(pageSize - 2).padStart(6, "0")}-x`
    api.active.push(
      ...others.map((each) => active(each.name, each.hour, 1, each.objectId)),
      active(brain.brainId, hoursAgo(5), 60, split),
      active("", hoursAgo(5), 40, split),
    )
    api.requests.push(
      ...others.map((each) => requested(each.name, each.hour, 1, each.objectId)),
      requested(brain.brainId, hoursAgo(5), 30, split),
    )
    yield* twoSweeps
    expect(yield* stored).toMatchObject([{ brain: brain.brainId, data: { duration_ms: 100_000, requests: 30 } }])
    expect(api.asked.filter((each) => each.variables.filter.OR)).toHaveLength(4)
  }),
)

it.live("a failure of the analytics is in the log with its part, and records nothing", () =>
  Effect.gen(function* () {
    yield* reset
    api.failing = true
    const messages: Array<string> = []
    yield* sweepAfter(0).pipe(collecting(messages))
    expect(messages.join()).toContain("The usage of cloudflare-claude was not read")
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
    yield* twoSweeps
    expect(yield* stored).toHaveLength(1)
  }),
)

// oxlint-disable-next-line ren/no-comments -- A Ren whose brains do not run on Cloudflare can have its relay there.
const relayOnly = testEffect(layerWith([broken]))

relayOnly.live(
  "the relay of a computer is recorded for its organization, and 20 messages cost as much as one request",
  () =>
    Effect.gen(function* () {
      yield* reset
      const owner = yield* Seed.owner()
      const device = yield* Seed.laptop(owner, { url: "http://device.test", root: "/", spaceIds: [] })
      const logged: Array<string> = []
      const namespace = "namespace-relay"
      const calls = requested(device.id, hoursAgo(5), 30)
      api.active.push(
        { ...active(device.id, hoursAgo(5), 100), namespace },
        { ...active(Device.ID.create(), hoursAgo(5), 100), namespace },
      )
      // oxlint-disable-next-line ren/no-comments -- Measured on Cloudflare: messages have a type of their own, and look like a sample but are all counted.
      const messages = { ...calls.dimensions, type: "hibernation" }
      api.requests.push(
        { ...calls, namespace },
        { dimensions: messages, sum: { requests: 200 }, avg: { sampleInterval: 9.2 }, namespace },
      )
      yield* Effect.andThen(twoSweeps, twoSweeps).pipe(collecting(logged))
      expect(yield* storedOf("cloudflare-relay")).toMatchObject([
        {
          workload: `hand:${device.machineId}`,
          organization: owner.organizationId,
          space: null,
          brain: null,
          provider: "cloudflare",
          cost_micro_usd: 198,
          data: { machine_id: device.machineId, part: "relay", duration_ms: 100_000, requests: 30, messages: 200 },
        },
      ])
      expect(yield* stored).toEqual([])
      expect(logged.join()).not.toContain("an estimate")
    }),
)

it.live("a deployment that left Cloudflare still records the last hours of its brains and of its relay", () =>
  Effect.gen(function* () {
    yield* reset
    const brain = yield* brainOf
    const device = yield* Seed.laptop(brain, { url: "http://device.test", root: "/", spaceIds: [] })
    const namespace = "namespace-relay"
    api.active.push(active(brain.brainId, hoursAgo(4), 100), { ...active(device.id, hoursAgo(4), 100), namespace })
    api.requests.push(requested(brain.brainId, hoursAgo(4), 30), {
      ...requested(device.id, hoursAgo(4), 30),
      namespace,
    })
    api.containers.push(container(brain.brainId, hoursAgo(4), { seconds: 100, cpu: 2.5 }))
    for (const relay of ["server", ""]) yield* restarted(twoSweeps, [broken], { DEVICE_RELAY: relay })
    expect(yield* stored).toMatchObject([{ organization: brain.organizationId, provider: "cloudflare" }])
    expect(yield* storedOf("cloudflare-claude")).toMatchObject([{ provider: "cloudflare", cost_micro_usd: 328 }])
    expect(yield* storedOf("cloudflare-relay")).toMatchObject([{ provider: "cloudflare", cost_micro_usd: 193 }])
  }),
)

it.live("a wrong rate of a part that Ren does not use now is in the log, and does not stop Ren", () =>
  Effect.gen(function* () {
    yield* reset
    const messages: Array<string> = []
    yield* restarted(sweepAfter(0), [broken], { DEVICE_RELAY: "server", CLOUDFLARE_GB_SECOND_MICRO_USD: "-1" }).pipe(
      collecting(messages),
    )
    expect(messages.join()).toContain("The last usage of the relay of computers on Cloudflare is not read")
  }),
)
