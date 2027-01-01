export * as CloudflareUsage from "./cloudflare-usage.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Device } from "@ren/schema/device"
import { Machine } from "@ren/schema/machine"
import type { Space } from "@ren/schema/space"
import { and, eq, inArray } from "drizzle-orm"
import { Array, Config, DateTime, Duration, Effect, Equal, Option, Schema, Struct } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { MachineProvider } from "../machine-provider.js"

const endpoint = "https://api.cloudflare.com/client/v4/graphql"

// oxlint-disable-next-line ren/no-comments -- The most rows that one query gives.
const pageSize = 10_000

// oxlint-disable-next-line ren/no-comments -- Cloudflare's numbers of an hour arrive up to half an hour late and are too low until then. A usage row never changes, so an hour is read only this long after its end.
const settled = Duration.hours(2)

// oxlint-disable-next-line ren/no-comments -- A finished hour can still be missing from one answer, so each sweep reads the hours of the last day again.
const readAgain = Duration.days(1)

// oxlint-disable-next-line ren/no-comments -- One copy of Cloudflare's numbers can stay behind for some minutes and give the same low answer again and again.
const unchangedFor = Duration.minutes(30)

// oxlint-disable-next-line ren/no-comments -- An hour in which an object was awake without a request looks the same as one whose requests did not arrive yet. So such an hour waits this long after its end.
const quietFor = Duration.days(1)

// oxlint-disable-next-line ren/no-comments -- For a long time Cloudflare counts only a sample of the requests: over 31 days, one in ten, and an object with few requests is missing. So one query asks for a day at most.
const longest = Duration.days(1)

const shortest = Duration.hours(1)

// oxlint-disable-next-line ren/no-comments -- How far back Ren reads. A server reads all of it once after its start, because an earlier one can have left hours that it could not read or write.
const lookBack = Duration.days(7)

// oxlint-disable-next-line ren/no-comments -- An hour can also come later than a day after it, and an answer without it looks as if nothing ran then. So a server reads all of lookBack again this often, which is one query for each day.
const readAllAgain = Duration.hours(6)

const Count = Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))

const ObjectHour = Schema.Struct({
  datetimeHour: Schema.DateTimeUtcFromString,
  name: Schema.String,
  objectId: Schema.String,
})

interface Row {
  readonly dimensions: { readonly datetimeHour: DateTime.Utc }
}

// oxlint-disable-next-line ren/no-comments -- `activeTime` is in microseconds. `duration` is what Cloudflare bills for it, in GB-seconds.
const Active = Schema.Struct({
  dimensions: ObjectHour,
  sum: Schema.Struct({ activeTime: Count, duration: Count, rowsRead: Count, rowsWritten: Count }),
})

// oxlint-disable-next-line ren/no-comments -- `sampleInterval` is 1 when every request was counted.
const Requested = Schema.Struct({
  dimensions: Schema.Struct({ ...ObjectHour.fields, type: Schema.String }),
  sum: Schema.Struct({ requests: Count }),
  avg: Schema.Struct({ sampleInterval: Count }),
})

// oxlint-disable-next-line ren/no-comments -- Memory and disk are in byte-seconds, and what Cloudflare bills for them. The brain sets both labels when it starts the container; one that started without them has none. `lower` and `upper` are the same when every measurement was counted.
const Contained = Schema.Struct({
  dimensions: Schema.Struct({
    datetimeHour: Schema.DateTimeUtcFromString,
    instanceId: Schema.String,
    brain: Schema.NullOr(Schema.String),
    memoryMib: Schema.NullOr(Schema.String),
  }),
  sum: Schema.Struct({ cpuTimeSec: Count, allocatedMemory: Count, allocatedDisk: Count }),
  confidence: Schema.Struct({
    sum: Schema.Struct({ allocatedMemory: Schema.Struct({ lower: Schema.Number, upper: Schema.Number }) }),
  }),
})

const MemorySize = Schema.NumberFromString.check(Schema.isGreaterThan(0))

interface Objects {
  readonly active: ReadonlyArray<typeof Active.Type>
  readonly requested: ReadonlyArray<typeof Requested.Type>
}

const answerOf = <A extends Row>(row: Schema.Codec<A, unknown>) =>
  Schema.Struct({
    data: Schema.NullOr(
      Schema.Struct({ viewer: Schema.Struct({ accounts: Schema.Array(Schema.Struct({ rows: Schema.Array(row) })) }) }),
    ),
    errors: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.Struct({ message: Schema.String })))),
  })

const hourKey = (id: string, hour: DateTime.Utc) => `${id}:${DateTime.formatIso(hour)}`

const keyOf = (row: { readonly dimensions: typeof ObjectHour.Type }) =>
  hourKey(row.dimensions.objectId, row.dimensions.datetimeHour)

const total = <A>(rows: ReadonlyArray<A>, of: (row: A) => number) => rows.reduce((sum, row) => sum + of(row), 0)

// oxlint-disable-next-line ren/no-comments -- What tells whether two answers are the same. All are whole numbers: a sum of decimals can differ in its last digits between two answers with the same rows.
type Numbers = Readonly<Record<string, number>>

const highest = (one: Numbers, other: Numbers): Numbers =>
  Object.fromEntries(Object.entries(one).map(([name, value]) => [name, Math.max(value, other[name] ?? value)]))

interface Hour {
  readonly id: string
  readonly hour: DateTime.Utc
  readonly numbers: Numbers
  readonly isWhole: boolean
  readonly isQuiet: boolean
  readonly isEstimate: boolean
  readonly span: MachineProvider.MachineUsage
}

type Owner = Pick<MachineProvider.MachineUsage, "workload" | "organizationId" | "spaceId"> & {
  readonly machineId: Machine.ID
}

// oxlint-disable-next-line ren/no-comments -- Who had each name in one hour. A name can have an owner today and none that is sure for an earlier hour: then nobody is charged.
interface Owners {
  readonly has: (name: string) => boolean
  readonly at: (name: string, hour: DateTime.Utc) => Owner | undefined
}

type OwnersOf = (names: ReadonlyArray<string>) => Effect.Effect<Owners>

class Refused extends Schema.TaggedError<Refused>()("CloudflareUsage.Refused", { message: Schema.String }) {}

// oxlint-disable-next-line ren/no-comments -- One kind of thing that Cloudflare bills. `read` gives the numbers of some hours, `ofOneHour` completes an answer that cannot be read in shorter parts.
interface Dataset<A> {
  readonly source: string
  readonly read: (from: DateTime.Utc, until: DateTime.Utc) => Effect.Effect<A, MachineProvider.Failed | Refused>
  readonly isSample: (answer: A) => boolean
  readonly ofOneHour: (answer: A) => A
  readonly hoursOf: (answers: ReadonlyArray<A>) => Effect.Effect<ReadonlyArray<Hour>>
}

interface Table<A extends Row> {
  readonly name: string
  readonly id: "objectId" | "instanceId"
  readonly idOf: (row: A) => string
  readonly fields: string
  readonly row: Schema.Codec<A, unknown>
  readonly filter: Readonly<Record<string, Schema.Json>>
}

// oxlint-disable-next-line ren/no-comments -- A message on a WebSocket whose object can sleep. Automatic answers to pings are not among them.
const isMessage = (row: typeof Requested.Type) => row.dimensions.type === "hibernation"

// oxlint-disable-next-line ren/no-comments -- Cloudflare keeps messages in groups of ten, which looks like a sample, but counts them all.
const isEstimate = (row: typeof Requested.Type) => !isMessage(row) && row.avg.sampleInterval > 1

// oxlint-disable-next-line ren/no-comments -- A sample leaves out an object with few requests, so an object that was awake without a request is a sign of one too.
const isSample = (answer: Objects) => {
  const asked = new Set(answer.requested.map(keyOf))
  return answer.requested.some(isEstimate) || answer.active.some((row) => !asked.has(keyOf(row)))
}

// oxlint-disable-next-line ren/no-comments -- An object can stay in memory for a whole hour without a request. In the answer for one hour, where every request was counted, an object without one had none.
const withoutRequests = (answer: Objects): Objects => {
  if (answer.requested.some(isEstimate)) return answer
  const asked = new Set(answer.requested.map(keyOf))
  const quiet = new Map(
    answer.active.filter((row) => !asked.has(keyOf(row))).map((row) => [keyOf(row), row.dimensions]),
  )
  return {
    active: answer.active,
    requested: [
      ...answer.requested,
      ...[...quiet.values()].map((dimensions) => ({
        dimensions: { ...dimensions, type: "http" },
        sum: { requests: 0 },
        avg: { sampleInterval: 1 },
      })),
    ],
  }
}

const Rate = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

const mebibytesOf = (gigabytes: number) => (gigabytes * 1e9) / 1024 ** 2

// oxlint-disable-next-line ren/no-comments -- Cloudflare bills 20 messages that come in on a WebSocket as one request, and counts each one in its analytics.
const messagesForOneRequest = 20

const token = "CLOUDFLARE_ANALYTICS_TOKEN"

const account = { token: Config.Redacted(token), account: Config.String("CLOUDFLARE_ACCOUNT_ID") }

const objectRates = {
  gbSecond: Config.schema(Rate, "CLOUDFLARE_GB_SECOND_MICRO_USD"),
  request: Config.schema(Rate, "CLOUDFLARE_REQUEST_MICRO_USD"),
  rowRead: Config.schema(Rate, "CLOUDFLARE_ROW_READ_MICRO_USD"),
  rowWritten: Config.schema(Rate, "CLOUDFLARE_ROW_WRITTEN_MICRO_USD"),
}

const objectRateNames = [
  "CLOUDFLARE_GB_SECOND_MICRO_USD",
  "CLOUDFLARE_REQUEST_MICRO_USD",
  "CLOUDFLARE_ROW_READ_MICRO_USD",
  "CLOUDFLARE_ROW_WRITTEN_MICRO_USD",
]

const containerRates = {
  vcpuSecond: Config.schema(Rate, "CLOUDFLARE_CONTAINER_VCPU_SECOND_MICRO_USD"),
  gibSecond: Config.schema(Rate, "CLOUDFLARE_CONTAINER_GIB_SECOND_MICRO_USD"),
  diskGbSecond: Config.schema(Rate, "CLOUDFLARE_CONTAINER_DISK_GB_SECOND_MICRO_USD"),
}

const containerRateNames = [
  "CLOUDFLARE_CONTAINER_VCPU_SECOND_MICRO_USD",
  "CLOUDFLARE_CONTAINER_GIB_SECOND_MICRO_USD",
  "CLOUDFLARE_CONTAINER_DISK_GB_SECOND_MICRO_USD",
]

// oxlint-disable-next-line ren/no-comments -- The settings of a part belong together: with the key and without one of the others Ren starts, says what is missing and records nothing for that part. A part that this Ren does not use now is read too when its settings are there, because Cloudflare gives the last hours only later; a wrong setting of such a part does not stop Ren.
const meterOf = Effect.fnUntraced(function* <E, R>(input: {
  readonly part: string
  readonly isInUse: boolean
  readonly names: ReadonlyArray<string>
  readonly metered: Effect.Effect<MachineProvider.Metered, E, R>
}) {
  const missing = yield* Effect.filter([token, "CLOUDFLARE_ACCOUNT_ID", ...input.names], (name) =>
    Config.String(name).pipe(
      Config.withDefault(""),
      Effect.map((value) => value.trim() === ""),
    ),
  )
  if (missing.length === 0 && input.isInUse) return yield* input.metered
  if (missing.length === 0)
    return yield* input.metered.pipe(
      Effect.tap(() =>
        Effect.logInfo(
          `Ren still reads the usage of ${input.part}, which it does not use now. Remove its settings two days after the last use`,
        ),
      ),
      Effect.catch((error) =>
        Effect.logWarning(`The last usage of ${input.part} is not read: a setting is wrong`, error).pipe(
          Effect.as({ _tag: "Unmetered" as const, part: input.part, reason: "a setting is wrong" }),
        ),
      ),
    )
  const reason = `${missing.join(", ")} is not set`
  if (input.isInUse && !missing.includes(token)) yield* Effect.logWarning(`Usage of ${input.part} is lost: ${reason}`)
  return { _tag: "Unmetered" as const, part: input.part, reason }
})

const connect = Effect.gen(function* () {
  const config = yield* Config.all(account)
  const http = yield* HttpClient.HttpClient

  const read = Effect.fnUntraced(function* <A extends Row>(
    table: Table<A>,
    filter: Readonly<Record<string, Schema.Json>>,
  ) {
    const kind = `Account${table.name.charAt(0).toUpperCase()}${table.name.slice(1)}Filter_InputObject`
    const answer = yield* HttpClientRequest.post(endpoint).pipe(
      HttpClientRequest.bearerToken(config.token),
      HttpClientRequest.bodyJsonUnsafe({
        query: `query Usage($account: String!, $filter: ${kind}!) {
          viewer {
            accounts(filter: { accountTag: $account }) {
              rows: ${table.name}(limit: ${pageSize}, orderBy: [datetimeHour_ASC, ${table.id}_ASC], filter: $filter) {
                ${table.fields}
              }
            }
          }
        }`,
        variables: { account: config.account, filter },
      }),
      http.execute,
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(answerOf(table.row))),
      Effect.timeout("30 seconds"),
      Effect.mapError(
        (error) => new MachineProvider.Failed({ message: `Cloudflare’s analytics did not answer: ${error.message}` }),
      ),
    )
    const found = answer.data?.viewer.accounts.at(0)
    if (found && !answer.errors?.length) return found.rows
    return yield* new Refused({ message: answer.errors?.at(0)?.message ?? "the account is unknown" })
  })

  // oxlint-disable-next-line ren/no-comments -- One thing can have several rows in an hour, and a page can end between them. So the next page starts with the last thing of this one again.
  const readAll = <A extends Row>(
    table: Table<A>,
    hours: Readonly<Record<string, Schema.Json>>,
    after: Readonly<Record<string, Schema.Json>> = {},
  ): Effect.Effect<ReadonlyArray<A>, MachineProvider.Failed | Refused> =>
    Effect.flatMap(read(table, { ...hours, ...after }), (rows) => {
      const last = rows.at(-1)
      if (!last || rows.length < pageSize) return Effect.succeed(rows)
      const [id, hour] = [table.idOf(last), last.dimensions.datetimeHour]
      const whole = rows.filter(
        (row) => table.idOf(row) !== id || !DateTime.Equivalence(row.dimensions.datetimeHour, hour),
      )
      if (whole.length === 0)
        return Effect.fail(
          new MachineProvider.Failed({ message: `Cloudflare’s analytics have too many rows of ${id}` }),
        )
      const datetimeHour = DateTime.formatIso(hour)
      const next = { OR: [{ datetimeHour_gt: datetimeHour }, { datetimeHour, [`${table.id}_geq`]: id }] }
      return Effect.map(readAll(table, hours, next), (rest) => [...whole, ...rest])
    })

  return <A extends Row>(table: Table<A>, from: DateTime.Utc, until: DateTime.Utc) =>
    readAll(table, {
      ...table.filter,
      datetimeHour_geq: DateTime.formatIso(from),
      datetimeHour_lt: DateTime.formatIso(until),
    })
})

const events = Database.Schema.usage_event

const hourMillis = Duration.toMillis(shortest)

const hourly = Effect.fnUntraced(function* <A>(dataset: Dataset<A>) {
  const database = yield* Database.Service

  // oxlint-disable-next-line ren/no-comments -- The highest numbers that a sweep saw for each hour of a thing, and since when. Cloudflare answers from several copies, and one that is behind gives lower numbers for a while. `isStored`: the database has its row.
  const seen = new Map<
    string,
    {
      readonly hour: DateTime.Utc
      readonly numbers: Numbers
      readonly since: DateTime.Utc
      readonly isStored: boolean
    }
  >()

  // oxlint-disable-next-line ren/no-comments -- The starts of the hours that Cloudflare gave to this server.
  const given = new Set<number>()
  let readAllAt = DateTime.makeUnsafe(0)

  // oxlint-disable-next-line ren/no-comments -- Remembers the numbers of an answer, and tells whether they can be recorded now.
  const settles = (answer: Hour, at: { readonly asked: DateTime.Utc; readonly answered: DateTime.Utc }) => {
    const before = seen.get(answer.id)
    const numbers = before ? highest(before.numbers, answer.numbers) : answer.numbers
    const since = before && Equal.equals(before.numbers, numbers) ? before.since : at.answered
    seen.set(answer.id, { hour: answer.hour, numbers, since, isStored: Boolean(before?.isStored) })
    return (
      !before?.isStored &&
      answer.isWhole &&
      Equal.equals(answer.numbers, numbers) &&
      Duration.isGreaterThanOrEqualTo(DateTime.distance(since, at.asked), unchangedFor) &&
      (!answer.isQuiet ||
        Duration.isGreaterThanOrEqualTo(DateTime.distance(answer.hour, at.asked), Duration.sum(shortest, quietFor)))
    )
  }

  interface Part {
    readonly from: DateTime.Utc
    readonly until: DateTime.Utc
    readonly answer: A
  }

  // oxlint-disable-next-line ren/no-comments -- Reads the newer half of a time that is too long and after it the older one. Cloudflare can also refuse a shorter time, by the plan of the account, or answer with a sample.
  const readHours = (
    from: DateTime.Utc,
    until: DateTime.Utc,
  ): Effect.Effect<ReadonlyArray<Part>, MachineProvider.Failed> => {
    const length = DateTime.distance(from, until)
    const inParts = Effect.gen(function* () {
      const middle = DateTime.startOf(DateTime.addDuration(from, Duration.times(length, 0.5)), "hour")
      const newer = yield* readHours(middle, until)
      return [...newer, ...(yield* readOlder(from, middle))]
    })
    if (Duration.isGreaterThan(length, longest)) return inParts
    const canSplit = Duration.isGreaterThan(length, shortest)
    return dataset.read(from, until).pipe(
      Effect.flatMap((answer) => {
        if (!canSplit) return Effect.succeed([{ from, until, answer: dataset.ofOneHour(answer) }])
        return dataset.isSample(answer) ? inParts : Effect.succeed([{ from, until, answer }])
      }),
      Effect.catchTag("CloudflareUsage.Refused", (refused) =>
        canSplit
          ? inParts
          : Effect.fail(
              new MachineProvider.Failed({ message: `Cloudflare’s analytics refused a query: ${refused.message}` }),
            ),
      ),
    )
  }

  // oxlint-disable-next-line ren/no-comments -- A failure of an older time keeps what was read of the newer one.
  const readOlder = (from: DateTime.Utc, until: DateTime.Utc): Effect.Effect<ReadonlyArray<Part>> =>
    readHours(from, until).pipe(
      Effect.catchTag("MachineProvider.Failed", (error) =>
        Effect.logWarning(
          `Usage from ${DateTime.formatIso(from)} to ${DateTime.formatIso(until)} could not be read; the next sweep reads it again: ${error.message}`,
        ).pipe(Effect.as([])),
      ),
    )

  // oxlint-disable-next-line ren/no-comments -- Only the database knows which hours are recorded: a write can fail, and another server can have written an hour.
  const markStored = Effect.gen(function* () {
    const waiting = [...seen].flatMap(([id, entry]) => (entry.isStored ? [] : [id]))
    const found = yield* Effect.forEach(Array.chunksOf(waiting, 1000), (ids) =>
      database.db
        .select({ id: events.id })
        .from(events)
        .where(and(eq(events.source, dataset.source), inArray(events.id, ids)))
        .pipe(Effect.orDie),
    )
    for (const row of found.flat()) {
      const entry = seen.get(row.id)
      if (entry) seen.set(row.id, Struct.assign(entry, { isStored: true }))
    }
  })

  const metered: MachineProvider.Metered = {
    _tag: "Metered",
    source: dataset.source,
    // oxlint-disable-next-line ren/no-comments -- It does not use the time of the newest row: an older hour can still be missing. An hour is read until Cloudflare gave it and its rows are stored, each hour of the last day every time, and the older ones from time to time.
    read: Effect.fn("CloudflareUsage.read")(function* () {
      const asked = yield* DateTime.now
      const until = DateTime.toEpochMillis(DateTime.startOf(DateTime.subtractDuration(asked, settled), "hour"))
      const oldest = DateTime.toEpochMillis(DateTime.startOf(DateTime.subtractDuration(asked, lookBack), "hour"))
      yield* markStored
      yield* Effect.forEach(
        [...seen].filter(([, entry]) => DateTime.toEpochMillis(entry.hour) < oldest),
        ([id, dropped]) =>
          Effect.suspend(() => {
            seen.delete(id)
            return dropped.isStored
              ? Effect.void
              : Effect.logWarning(
                  `The usage of ${id} is not recorded: Cloudflare never gave its numbers whole and unchanged`,
                )
          }),
        { discard: true },
      )
      if (Duration.isGreaterThanOrEqualTo(DateTime.distance(readAllAt, asked), readAllAgain)) {
        given.clear()
        readAllAt = asked
      }
      for (const hour of given) if (hour < oldest) given.delete(hour)

      const open = new Set(
        [...seen.values()].flatMap((entry) => (entry.isStored ? [] : [DateTime.toEpochMillis(entry.hour)])),
      )
      const isWanted = (hour: number) =>
        hour >= oldest &&
        hour < until &&
        (hour >= until - Duration.toMillis(readAgain) || !given.has(hour) || open.has(hour))
      const wanted = Array.makeBy((until - oldest) / hourMillis, (index) => oldest + index * hourMillis).filter(
        isWanted,
      )
      const [newest, ...older] = Array.zip(
        wanted.filter((hour) => !isWanted(hour - hourMillis)),
        wanted.filter((hour) => !isWanted(hour + hourMillis)),
      )
        .map(([first, last]) => [DateTime.makeUnsafe(first), DateTime.makeUnsafe(last + hourMillis)] as const)
        .toReversed()
      if (!newest) return []
      const parts = [
        ...(yield* readHours(...newest)),
        ...(yield* Effect.forEach(older, (range) => readOlder(...range))).flat(),
      ]
      const hours = yield* dataset.hoursOf(parts.map((part) => part.answer))
      const answered = yield* DateTime.now
      const ready = hours.filter((hour) => settles(hour, { asked, answered }))
      for (const part of parts)
        for (
          let hour = DateTime.toEpochMillis(part.from);
          hour < DateTime.toEpochMillis(part.until);
          hour += hourMillis
        )
          given.add(hour)
      const estimates = ready.filter((hour) => hour.isEstimate).map((hour) => hour.id)
      if (estimates.length > 0)
        yield* Effect.logInfo(
          `Cloudflare counted only a sample; the numbers are an estimate for ${estimates.join(", ")}`,
        )
      return ready.map((hour) => hour.span)
    }),
  }
  return metered
})

// oxlint-disable-next-line ren/no-comments -- Says in the log what is not recorded: rows of things that Ren does not know, and one time each hour of a brain that can be of several owners.
const reporter = () => {
  const told = new Set<string>()
  return Effect.fnUntraced(function* (
    owners: Owners,
    found: ReadonlyArray<{ readonly name: string; readonly hour: DateTime.Utc }>,
  ) {
    const unknown = found.filter((row) => !owners.has(row.name)).length
    if (unknown > 0)
      yield* Effect.logInfo(
        `Cloudflare’s analytics have ${unknown} rows without a name that this Ren knows. It records no cost for them`,
      )
    for (const row of found) {
      const what = `${row.name} in the hour from ${DateTime.formatIso(row.hour)}`
      if (told.has(what) || !owners.has(row.name) || owners.at(row.name, row.hour)) continue
      told.add(what)
      yield* Effect.logWarning(`The usage of ${what} is not recorded: Ren cannot tell which organization had it then`)
    }
  })
}

// oxlint-disable-next-line ren/no-comments -- What the objects of one worker used: one span for each object and hour. An object has the name of its owner.
const objects = Effect.fnUntraced(function* (input: {
  readonly source: string
  readonly part: "machine" | "relay"
  readonly namespace: string
  readonly ownersOf: OwnersOf
}) {
  const rates = yield* Config.all(objectRates)
  const read = yield* connect
  const report = reporter()
  const filter = { namespaceId: input.namespace }
  const idOf = (row: { readonly dimensions: typeof ObjectHour.Type }) => row.dimensions.objectId
  return yield* hourly<Objects>({
    source: input.source,
    read: (from, until) =>
      Effect.all({
        active: read(
          {
            name: "durableObjectsPeriodicGroups",
            id: "objectId",
            idOf,
            fields: `dimensions { datetimeHour name objectId }
              sum { activeTime duration rowsRead rowsWritten }`,
            row: Active,
            filter,
          },
          from,
          until,
        ),
        requested: read(
          {
            name: "durableObjectsInvocationsAdaptiveGroups",
            id: "objectId",
            idOf,
            fields: "dimensions { datetimeHour name objectId type } sum { requests } avg { sampleInterval }",
            row: Requested,
            filter,
          },
          from,
          until,
        ),
      }),
    isSample,
    ofOneHour: withoutRequests,
    hoursOf: Effect.fnUntraced(function* (answers) {
      const active = answers.flatMap((answer) => answer.active)
      const requested = answers.flatMap((answer) => answer.requested)
      // oxlint-disable-next-line ren/no-comments -- Some rows of an object come without its name.
      const named = new Map(
        [...active, ...requested].flatMap((row) =>
          row.dimensions.name === "" ? [] : [[row.dimensions.objectId, row.dimensions.name] as const],
        ),
      )
      const owners = yield* input.ownersOf([...new Set(named.values())])
      const awake = Map.groupBy(active, keyOf)
      const asked = Map.groupBy(requested, keyOf)
      const found = [...new Map([...active, ...requested].map((row) => [keyOf(row), row.dimensions]))].map(
        ([id, at]) => ({ id, at, name: named.get(at.objectId) ?? "" }),
      )
      yield* report(
        owners,
        found.map((object) => ({ name: object.name, hour: object.at.datetimeHour })),
      )
      return found.flatMap(({ id, at, name }): ReadonlyArray<Hour> => {
        const owner = owners.at(name, at.datetimeHour)
        if (!owner) return []
        const rows = awake.get(id) ?? []
        const calls = asked.get(id) ?? []
        const numbers = {
          activeTime: total(rows, (row) => row.sum.activeTime),
          requests: total(calls, (row) => (isMessage(row) ? 0 : row.sum.requests)),
          messages: total(calls, (row) => (isMessage(row) ? row.sum.requests : 0)),
          rowsRead: total(rows, (row) => row.sum.rowsRead),
          rowsWritten: total(rows, (row) => row.sum.rowsWritten),
          billedMs: Math.round(total(rows, (row) => row.sum.duration) * 1000),
        }
        const duration = total(rows, (row) => row.sum.duration)
        return [
          {
            id,
            hour: at.datetimeHour,
            numbers,
            // oxlint-disable-next-line ren/no-comments -- Without its time or its requests, half of the answer is missing, and a later sweep reads both halves again.
            isWhole: rows.length > 0 && calls.length > 0,
            isQuiet: numbers.requests + numbers.messages === 0,
            isEstimate: calls.some(isEstimate),
            span: {
              id,
              workload: owner.workload,
              organizationId: owner.organizationId,
              ...(owner.spaceId && { spaceId: owner.spaceId }),
              endedAt: DateTime.addDuration(at.datetimeHour, Duration.hours(1)),
              compute: {
                machine_id: owner.machineId,
                instance_id: at.objectId,
                part: input.part,
                duration_ms: Math.round(numbers.activeTime / 1000),
                memory_mib_ms: Math.round(mebibytesOf(duration) * 1000),
                requests: numbers.requests,
                messages: numbers.messages,
                rows_read: numbers.rowsRead,
                rows_written: numbers.rowsWritten,
              },
              costMicroUsd: Math.round(
                duration * rates.gbSecond +
                  (numbers.requests + numbers.messages / messagesForOneRequest) * rates.request +
                  numbers.rowsRead * rates.rowRead +
                  numbers.rowsWritten * rates.rowWritten,
              ),
            },
          },
        ]
      })
    }),
  })
})

const isSampled = (row: typeof Contained.Type) =>
  row.confidence.sum.allocatedMemory.lower !== row.confidence.sum.allocatedMemory.upper

// oxlint-disable-next-line ren/no-comments -- What the containers used in which brains run `claude`: one span for each container and hour. Cloudflare bills the processor for the time in use, and memory and disk for the size of the container.
const containers = Effect.fnUntraced(function* (ownersOf: OwnersOf) {
  const rates = yield* Config.all(containerRates)
  const read = yield* connect
  const report = reporter()
  return yield* hourly<ReadonlyArray<typeof Contained.Type>>({
    source: "cloudflare-claude",
    read: (from, until) =>
      read(
        {
          name: "containersUsageAdaptiveGroups",
          id: "instanceId",
          idOf: (row) => row.dimensions.instanceId,
          fields: `dimensions { datetimeHour instanceId brain: label(name: "brain") memoryMib: label(name: "memory_mib") }
            sum { cpuTimeSec allocatedMemory allocatedDisk }
            confidence(level: 0.95) { sum { allocatedMemory { lower upper } } }`,
          row: Contained,
          filter: {},
        },
        from,
        until,
      ),
    isSample: (rows) => rows.some(isSampled),
    ofOneHour: (rows) => rows,
    hoursOf: Effect.fnUntraced(function* (answers) {
      const rows = answers.flat()
      const owners = yield* ownersOf([...new Set(rows.map((row) => row.dimensions.brain ?? ""))])
      yield* report(
        owners,
        rows.map((row) => ({ name: row.dimensions.brain ?? "", hour: row.dimensions.datetimeHour })),
      )
      const known = rows.flatMap((row) => {
        const owner = owners.at(row.dimensions.brain ?? "", row.dimensions.datetimeHour)
        const size = Schema.decodeUnknownOption(MemorySize)(row.dimensions.memoryMib)
        return owner && Option.isSome(size) ? [{ ...row, owner, size: size.value }] : []
      })
      // oxlint-disable-next-line ren/no-comments -- A container that started again with another size in the same hour has a row for each size.
      const byHour = Map.groupBy(known, (row) => hourKey(row.dimensions.instanceId, row.dimensions.datetimeHour))
      return [...byHour].flatMap(([id, parts]): ReadonlyArray<Hour> => {
        const first = parts.at(0)
        if (!first) return []
        const { owner, dimensions: at } = first
        const memoryMibMs = (row: (typeof parts)[number]) => (row.sum.allocatedMemory / 1024 ** 2) * 1000
        const numbers = {
          cpuMs: Math.round(total(parts, (row) => row.sum.cpuTimeSec) * 1000),
          memoryMibMs: Math.round(total(parts, memoryMibMs)),
          diskMibMs: Math.round((total(parts, (row) => row.sum.allocatedDisk) / 1024 ** 2) * 1000),
        }
        return [
          {
            id,
            hour: at.datetimeHour,
            numbers,
            isWhole: true,
            isQuiet: false,
            isEstimate: parts.some(isSampled),
            span: {
              id,
              workload: owner.workload,
              organizationId: owner.organizationId,
              ...(owner.spaceId && { spaceId: owner.spaceId }),
              endedAt: DateTime.addDuration(at.datetimeHour, Duration.hours(1)),
              compute: {
                machine_id: owner.machineId,
                instance_id: at.instanceId,
                part: "claude",
                duration_ms: Math.round(total(parts, (row) => memoryMibMs(row) / row.size)),
                vcpu_ms: numbers.cpuMs,
                memory_mib_ms: numbers.memoryMibMs,
                disk_mib_ms: numbers.diskMibMs,
              },
              costMicroUsd: Math.round(
                total(parts, (row) => row.sum.cpuTimeSec) * rates.vcpuSecond +
                  (total(parts, (row) => row.sum.allocatedMemory) / 1024 ** 3) * rates.gibSecond +
                  (total(parts, (row) => row.sum.allocatedDisk) / 1e9) * rates.diskGbSecond,
              ),
            },
          },
        ]
      })
    }),
  })
})

interface Holder {
  readonly id: Brain.ID
  readonly organizationId: Auth.OrganizationID
  readonly spaceId?: Space.ID
}

// oxlint-disable-next-line ren/no-comments -- Who had a brain ID in one hour. An object has the ID of its brain, and after a brain is deleted another space or organization can have a new one with the same ID. `brain_erase` keeps the organization of a deleted brain, but only of one: after more than one generation it can be any of them, so then only a brain that had the whole hour is sure.
const holderAt = (
  current: (Holder & { readonly since: Date }) | undefined,
  last: (Holder & { readonly until: Date; readonly nextGeneration: number }) | undefined,
  hour: DateTime.Utc,
): Holder | undefined => {
  const from = DateTime.toDateUtc(hour)
  if (current && current.since <= from) return current
  if (last && last.nextGeneration > 2) return undefined
  // oxlint-disable-next-line ren/no-comments -- A brain that was only stopped has such a row too, from after its start.
  const before = last && current && last.until > current.since ? undefined : last
  if (!current || current.since >= DateTime.toDateUtc(DateTime.addDuration(hour, shortest))) return before
  return before && before.until > from ? undefined : current
}

const brainOwners = Effect.map(Database.Service, (database): OwnersOf => {
  const brain = Database.Schema.brain
  const erased = Database.Schema.brain_erase
  return Effect.fnUntraced(function* (names) {
    const chunks = Array.chunksOf(names.filter(Schema.is(Brain.ID)), 1000)
    const brains = yield* Effect.forEach(chunks, (ids) =>
      database.db
        .select({
          id: brain.id,
          organizationId: brain.organization_id,
          spaceId: brain.space_id,
          since: brain.created_at,
        })
        .from(brain)
        .where(inArray(brain.id, ids))
        .pipe(Effect.orDie),
    )
    const ended = yield* Effect.forEach(chunks, (ids) =>
      database.db
        .select({
          id: erased.brain_id,
          organizationId: erased.organization_id,
          until: erased.created_at,
          nextGeneration: erased.next_generation,
        })
        .from(erased)
        .where(inArray(erased.brain_id, ids))
        .pipe(Effect.orDie),
    )
    const today = new Map(brains.flat().map((row) => [String(row.id), row]))
    const gone = new Map(ended.flat().map((row) => [String(row.id), row]))
    return {
      has: (name) => today.has(name) || gone.has(name),
      at: (name, hour) => {
        const holder = holderAt(today.get(name), gone.get(name), hour)
        return (
          holder && {
            workload: { kind: "brain", id: holder.id },
            organizationId: holder.organizationId,
            ...(holder.spaceId && { spaceId: holder.spaceId }),
            machineId: Machine.ofBrain(holder.id),
          }
        )
      },
    }
  })
})

// oxlint-disable-next-line ren/no-comments -- The owner of each computer, also of a removed one. Ren gives each computer a new ID, so it has one owner for ever. A computer serves many spaces, so its relay belongs to none.
const deviceOwners = Effect.map(Database.Service, (database): OwnersOf => {
  const device = Database.Schema.device
  return Effect.fnUntraced(function* (names) {
    const found = yield* Effect.forEach(Array.chunksOf(names.filter(Schema.is(Device.ID)), 1000), (ids) =>
      database.db
        .select({ id: device.id, organizationId: device.organization_id, machineId: device.machine_id })
        .from(device)
        .where(inArray(device.id, ids))
        .pipe(Effect.orDie),
    )
    const owners = new Map<string, Owner>(
      found.flat().map((row) => [
        String(row.id),
        {
          workload: { kind: "hand", id: row.machineId },
          organizationId: row.organizationId,
          machineId: row.machineId,
        },
      ]),
    )
    return { has: (name) => owners.has(name), at: (name) => owners.get(name) }
  })
})

// oxlint-disable-next-line ren/no-comments -- What Ren's brains on Cloudflare used, from Cloudflare's analytics: their objects, and the containers for `claude`.
export const brains = Effect.fnUntraced(function* (options: { readonly isInUse: boolean }) {
  const ownersOf = yield* brainOwners
  const object = yield* meterOf({
    part: "the brains on Cloudflare",
    isInUse: options.isInUse,
    names: ["BRAIN_OBJECT_NAMESPACE_ID", ...objectRateNames],
    metered: Effect.flatMap(Config.String("BRAIN_OBJECT_NAMESPACE_ID"), (namespace) =>
      objects({ source: "cloudflare", part: "machine", namespace, ownersOf }),
    ),
  })
  const claude = yield* meterOf({
    part: "the containers for Claude on Cloudflare",
    isInUse: options.isInUse,
    names: containerRateNames,
    metered: containers(ownersOf),
  })
  return [object, claude] as const
})

// oxlint-disable-next-line ren/no-comments -- What the relay of people's computers used: one object for each computer.
export const relay = (options: { readonly isInUse: boolean }) =>
  meterOf({
    part: "the relay of computers on Cloudflare",
    isInUse: options.isInUse,
    names: ["RELAY_OBJECT_NAMESPACE_ID", ...objectRateNames],
    metered: Effect.gen(function* () {
      const namespace = yield* Config.String("RELAY_OBJECT_NAMESPACE_ID")
      return yield* objects({
        source: "cloudflare-relay",
        part: "relay",
        namespace,
        ownersOf: yield* deviceOwners,
      })
    }),
  })
