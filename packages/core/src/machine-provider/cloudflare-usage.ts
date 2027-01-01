export * as CloudflareUsage from "./cloudflare-usage.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import type { Space } from "@ren/schema/space"
import { inArray } from "drizzle-orm"
import { Array, Config, DateTime, Duration, Effect, Equal, Option, Schema } from "effect"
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

// oxlint-disable-next-line ren/no-comments -- For a long time Cloudflare counts only a sample of the requests: over 31 days, one in ten, and an object with few requests is missing. So one query asks for a day at most.
const longest = Duration.days(1)

const shortest = Duration.hours(1)

// oxlint-disable-next-line ren/no-comments -- How far back Ren reads when it has no usage row of these days.
const lookBack = Duration.days(7)

const Count = Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))

const Dimensions = Schema.Struct({
  datetimeHour: Schema.DateTimeUtcFromString,
  name: Schema.String,
  objectId: Schema.String,
})

interface Row {
  readonly dimensions: typeof Dimensions.Type
}

// oxlint-disable-next-line ren/no-comments -- `activeTime` is in microseconds. `duration` is what Cloudflare bills for it, in GB-seconds.
const Active = Schema.Struct({
  dimensions: Dimensions,
  sum: Schema.Struct({ activeTime: Count, duration: Count, rowsRead: Count, rowsWritten: Count }),
})

// oxlint-disable-next-line ren/no-comments -- `sampleInterval` is 1 when every request was counted.
const Requested = Schema.Struct({
  dimensions: Dimensions,
  sum: Schema.Struct({ requests: Count }),
  avg: Schema.Struct({ sampleInterval: Count }),
})

interface Answer {
  readonly active: ReadonlyArray<typeof Active.Type>
  readonly requested: ReadonlyArray<typeof Requested.Type>
}

const nothing: Answer = { active: [], requested: [] }

const answerOf = <A extends Row>(row: Schema.Codec<A, unknown>) =>
  Schema.Struct({
    data: Schema.NullOr(
      Schema.Struct({ viewer: Schema.Struct({ accounts: Schema.Array(Schema.Struct({ rows: Schema.Array(row) })) }) }),
    ),
    errors: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.Struct({ message: Schema.String })))),
  })

const keyOf = (row: Row) => `${row.dimensions.objectId}:${DateTime.formatIso(row.dimensions.datetimeHour)}`

const total = <A>(rows: ReadonlyArray<A>, of: (row: A) => number) => rows.reduce((sum, row) => sum + of(row), 0)

// oxlint-disable-next-line ren/no-comments -- What tells whether two answers are the same. All are whole numbers. `duration` is not here: it is a sum of decimals, and its last digits differ between two answers with the same rows.
interface Numbers {
  readonly activeTime: number
  readonly requests: number
  readonly rowsRead: number
  readonly rowsWritten: number
}

const highest = (one: Numbers, other: Numbers): Numbers => ({
  activeTime: Math.max(one.activeTime, other.activeTime),
  requests: Math.max(one.requests, other.requests),
  rowsRead: Math.max(one.rowsRead, other.rowsRead),
  rowsWritten: Math.max(one.rowsWritten, other.rowsWritten),
})

interface Owner {
  readonly id: Brain.ID
  readonly organizationId: Auth.OrganizationID
  readonly spaceId: Space.ID
}

class Refused extends Schema.TaggedError<Refused>()("CloudflareUsage.Refused", { message: Schema.String }) {}

const isEstimate = (row: typeof Requested.Type) => row.avg.sampleInterval > 1

// oxlint-disable-next-line ren/no-comments -- A sample leaves out an object with few requests, so an object that was awake without a request is a sign of one too.
const isSample = (answer: Answer) => {
  const asked = new Set(answer.requested.map(keyOf))
  return answer.requested.some(isEstimate) || answer.active.some((row) => !asked.has(keyOf(row)))
}

// oxlint-disable-next-line ren/no-comments -- An object can stay in memory for a whole hour without a request. In the answer for one hour, where every request was counted, an object without one had none.
const withoutRequests = (answer: Answer): Answer => {
  if (answer.requested.some(isEstimate)) return answer
  const asked = new Set(answer.requested.map(keyOf))
  const quiet = new Map(
    answer.active.filter((row) => !asked.has(keyOf(row))).map((row) => [keyOf(row), row.dimensions]),
  )
  return {
    active: answer.active,
    requested: [
      ...answer.requested,
      ...[...quiet.values()].map((dimensions) => ({ dimensions, sum: { requests: 0 }, avg: { sampleInterval: 1 } })),
    ],
  }
}

const mebibytesOf = (gigabytes: number) => (gigabytes * 1e9) / 1024 ** 2

const names = [
  "CLOUDFLARE_ANALYTICS_TOKEN",
  "CLOUDFLARE_ACCOUNT_ID",
  "BRAIN_OBJECT_NAMESPACE_ID",
  "CLOUDFLARE_GB_SECOND_MICRO_USD",
  "CLOUDFLARE_REQUEST_MICRO_USD",
  "CLOUDFLARE_ROW_READ_MICRO_USD",
  "CLOUDFLARE_ROW_WRITTEN_MICRO_USD",
] as const

// oxlint-disable-next-line ren/no-comments -- None without a key. The settings belong together: with a key and without one of the others Ren starts, says what is missing and records no usage of these brains.
const settings = Effect.gen(function* () {
  const missing = yield* Effect.filter(names, (name) =>
    Config.String(name).pipe(
      Config.withDefault(""),
      Effect.map((value) => value.trim() === ""),
    ),
  )
  if (missing.includes("CLOUDFLARE_ANALYTICS_TOKEN")) return Option.none()
  if (missing.length > 0) {
    yield* Effect.logWarning(`Ren records no usage of its brains on Cloudflare: ${missing.join(", ")} is not set`)
    return Option.none()
  }
  return Option.some(
    yield* Config.all({
      token: Config.Redacted("CLOUDFLARE_ANALYTICS_TOKEN"),
      account: Config.String("CLOUDFLARE_ACCOUNT_ID"),
      namespace: Config.String("BRAIN_OBJECT_NAMESPACE_ID"),
      gbSecond: Config.Number("CLOUDFLARE_GB_SECOND_MICRO_USD"),
      request: Config.Number("CLOUDFLARE_REQUEST_MICRO_USD"),
      rowRead: Config.Number("CLOUDFLARE_ROW_READ_MICRO_USD"),
      rowWritten: Config.Number("CLOUDFLARE_ROW_WRITTEN_MICRO_USD"),
    }),
  )
})

// oxlint-disable-next-line ren/no-comments -- What Ren's brains on Cloudflare used, from Cloudflare's analytics: one span for each object and hour. An object has the name of its brain, so Ren's own table gives the organization and the space, also after the brain was stopped and erased. The analytics know no generation.
export const make = Effect.gen(function* () {
  const found = yield* settings
  if (Option.isNone(found)) return Option.none()
  const config = found.value
  const http = yield* HttpClient.HttpClient
  const database = yield* Database.Service
  // oxlint-disable-next-line ren/no-comments -- The highest numbers that a sweep saw for an object's hour, and since when. Cloudflare answers from several copies, and one that is behind gives numbers that were already higher. So an hour is recorded only when a later sweep gives the highest ones again.
  const seen = new Map<
    string,
    {
      readonly hour: DateTime.Utc
      readonly numbers: Numbers
      readonly since: DateTime.Utc
      readonly isRecorded: boolean
    }
  >()

  // oxlint-disable-next-line ren/no-comments -- The start of the oldest part that the last sweep could not read.
  const unread: { from?: DateTime.Utc } = {}

  // oxlint-disable-next-line ren/no-comments -- Remembers the numbers of an answer, and tells whether they can be recorded.
  const settles = (answer: {
    readonly id: string
    readonly hour: DateTime.Utc
    readonly numbers: Numbers
    readonly isWhole: boolean
    readonly now: DateTime.Utc
  }) => {
    const before = seen.get(answer.id)
    const numbers = before ? highest(before.numbers, answer.numbers) : answer.numbers
    const since = before && Equal.equals(before.numbers, numbers) ? before.since : answer.now
    const isSettled =
      answer.isWhole &&
      Equal.equals(answer.numbers, numbers) &&
      Duration.isGreaterThanOrEqualTo(DateTime.distance(since, answer.now), unchangedFor)
    seen.set(answer.id, { hour: answer.hour, numbers, since, isRecorded: isSettled || Boolean(before?.isRecorded) })
    return isSettled
  }

  const read = Effect.fnUntraced(function* <A extends Row>(
    source: { readonly dataset: string; readonly fields: string; readonly row: Schema.Codec<A, unknown> },
    filter: Readonly<Record<string, Schema.Json>>,
  ) {
    const kind = `Account${source.dataset.charAt(0).toUpperCase()}${source.dataset.slice(1)}Filter_InputObject`
    const answer = yield* HttpClientRequest.post(endpoint).pipe(
      HttpClientRequest.bearerToken(config.token),
      HttpClientRequest.bodyJsonUnsafe({
        query: `query Usage($account: String!, $filter: ${kind}!) {
          viewer {
            accounts(filter: { accountTag: $account }) {
              rows: ${source.dataset}(limit: ${pageSize}, orderBy: [datetimeHour_ASC, objectId_ASC, name_ASC], filter: $filter) {
                dimensions { datetimeHour name objectId }
                ${source.fields}
              }
            }
          }
        }`,
        variables: { account: config.account, filter },
      }),
      http.execute,
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(answerOf(source.row))),
      Effect.timeout("30 seconds"),
      Effect.mapError(
        (error) => new MachineProvider.Failed({ message: `Cloudflare’s analytics did not answer: ${error.message}` }),
      ),
    )
    const account = answer.data?.viewer.accounts.at(0)
    if (account && !answer.errors?.length) return account.rows
    return yield* new Refused({ message: answer.errors?.at(0)?.message ?? "the account is unknown" })
  })

  const readAll = <A extends Row>(
    source: Parameters<typeof read<A>>[0],
    hours: Readonly<Record<string, Schema.Json>>,
    after: Readonly<Record<string, Schema.Json>> = {},
  ): Effect.Effect<ReadonlyArray<A>, MachineProvider.Failed | Refused> =>
    Effect.flatMap(read(source, { ...hours, ...after }), (rows) => {
      const last = rows.at(-1)
      if (!last || rows.length < pageSize) return Effect.succeed(rows)
      const { name, objectId } = last.dimensions
      const datetimeHour = DateTime.formatIso(last.dimensions.datetimeHour)
      const next = {
        OR: [
          { datetimeHour_gt: datetimeHour },
          { datetimeHour, objectId_gt: objectId },
          { datetimeHour, objectId, name_gt: name },
        ],
      }
      return Effect.map(readAll(source, hours, next), (rest) => [...rows, ...rest])
    })

  // oxlint-disable-next-line ren/no-comments -- Reads the newer half of a time that is too long and after it the older one. Cloudflare can also refuse a shorter time, by the plan of the account, or count only a sample of it. Of one hour a sample is the best there is.
  const readHours = (from: DateTime.Utc, until: DateTime.Utc): Effect.Effect<Answer, MachineProvider.Failed> => {
    const length = DateTime.distance(from, until)
    const inParts = Effect.gen(function* () {
      const middle = DateTime.startOf(DateTime.addDuration(from, Duration.times(length, 0.5)), "hour")
      const newer = yield* readHours(middle, until)
      const older = yield* readHours(from, middle).pipe(
        Effect.catchTag("MachineProvider.Failed", (error) =>
          Effect.suspend(() => {
            unread.from = unread.from ? DateTime.min(unread.from, from) : from
            return Effect.logWarning(
              `Usage from ${DateTime.formatIso(from)} to ${DateTime.formatIso(middle)} could not be read; the next sweep reads it again: ${error.message}`,
            )
          }).pipe(Effect.as(nothing)),
        ),
      )
      return {
        active: [...older.active, ...newer.active],
        requested: [...older.requested, ...newer.requested],
      }
    })
    if (Duration.isGreaterThan(length, longest)) return inParts
    const canSplit = Duration.isGreaterThan(length, shortest)
    const hours = {
      namespaceId: config.namespace,
      datetimeHour_geq: DateTime.formatIso(from),
      datetimeHour_lt: DateTime.formatIso(until),
    }
    return Effect.all({
      active: readAll(
        {
          dataset: "durableObjectsPeriodicGroups",
          fields: "sum { activeTime duration rowsRead rowsWritten }",
          row: Active,
        },
        hours,
      ),
      requested: readAll(
        {
          dataset: "durableObjectsInvocationsAdaptiveGroups",
          fields: "sum { requests } avg { sampleInterval }",
          row: Requested,
        },
        hours,
      ),
    }).pipe(
      Effect.flatMap((answer) => {
        if (!canSplit) return Effect.succeed(withoutRequests(answer))
        return isSample(answer) ? inParts : Effect.succeed(answer)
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

  const ownersOf = Effect.fnUntraced(function* (names: ReadonlyArray<string>) {
    const brain = Database.Schema.brain
    const found = yield* Effect.forEach(Array.chunksOf(names.filter(Schema.is(Brain.ID)), 1000), (ids) =>
      database.db
        .select({ id: brain.id, organizationId: brain.organization_id, spaceId: brain.space_id })
        .from(brain)
        .where(inArray(brain.id, ids))
        .pipe(Effect.orDie),
    )
    return new Map(found.flat().map((owner) => [String(owner.id), owner]))
  })

  const spanOf = ({
    id,
    at,
    owner,
    numbers,
    duration,
  }: {
    readonly id: string
    readonly at: typeof Dimensions.Type
    readonly owner: Owner
    readonly numbers: Numbers
    readonly duration: number
  }): MachineProvider.MachineUsage => ({
    id,
    workload: { kind: "brain", id: owner.id },
    organizationId: owner.organizationId,
    spaceId: owner.spaceId,
    endedAt: DateTime.addDuration(at.datetimeHour, Duration.hours(1)),
    compute: {
      machine_id: Machine.ofBrain(owner.id),
      instance_id: at.objectId,
      part: "machine",
      duration_ms: Math.round(numbers.activeTime / 1000),
      memory_mib_ms: Math.round(mebibytesOf(duration) * 1000),
      requests: numbers.requests,
      rows_read: numbers.rowsRead,
      rows_written: numbers.rowsWritten,
    },
    costMicroUsd: Math.round(
      duration * config.gbSecond +
        numbers.requests * config.request +
        numbers.rowsRead * config.rowRead +
        numbers.rowsWritten * config.rowWritten,
    ),
  })

  return Option.some(
    Effect.fn("CloudflareUsage.read")(function* (since: Option.Option<DateTime.Utc>) {
      const now = yield* DateTime.now
      const until = DateTime.startOf(DateTime.subtractDuration(now, settled), "hour")
      const oldest = DateTime.startOf(DateTime.subtractDuration(now, lookBack), "hour")
      const recent = Option.match(since, {
        onNone: () => oldest,
        onSome: (time) => DateTime.startOf(DateTime.subtractDuration(time, readAgain), "hour"),
      })
      // oxlint-disable-next-line ren/no-comments -- An older hour that is not recorded yet is read until it is, for as long as Ren looks back.
      const open = [...seen.values()].filter((entry) => !entry.isRecorded).map((entry) => entry.hour)
      const from = DateTime.max(
        oldest,
        [...open, ...(unread.from ? [unread.from] : [])].reduce((first, hour) => DateTime.min(first, hour), recent),
      )
      delete unread.from
      if (DateTime.isGreaterThanOrEqualTo(from, until)) return []
      yield* Effect.forEach(
        [...seen].filter(([, entry]) => DateTime.isLessThan(entry.hour, from)),
        ([id, dropped]) =>
          Effect.suspend(() => {
            seen.delete(id)
            return dropped.isRecorded
              ? Effect.void
              : Effect.logWarning(
                  `The usage of ${id} is not recorded: Cloudflare never gave its numbers whole and unchanged`,
                )
          }),
        { discard: true },
      )
      const { active, requested } = yield* readHours(from, until)
      // oxlint-disable-next-line ren/no-comments -- Some rows of an object come without its name.
      const named = new Map(
        [...active, ...requested].flatMap((row) =>
          row.dimensions.name === "" ? [] : [[row.dimensions.objectId, row.dimensions.name] as const],
        ),
      )
      const owners = yield* ownersOf([...new Set(named.values())])
      const awake = Map.groupBy(active, keyOf)
      const asked = Map.groupBy(requested, keyOf)
      const objects = [...new Map([...active, ...requested].map((row) => [keyOf(row), row.dimensions]))].map(
        ([id, at]) => ({ id, at, owner: owners.get(named.get(at.objectId) ?? "") }),
      )
      const unknown = objects.filter((object) => !object.owner).length
      if (unknown > 0)
        yield* Effect.logInfo(`Cloudflare’s analytics have ${unknown} rows of objects that are no brain of this Ren`)
      const estimates: Array<string> = []
      const spans = objects.flatMap(({ id, at, owner }): ReadonlyArray<MachineProvider.MachineUsage> => {
        if (!owner) return []
        const rows = awake.get(id) ?? []
        const calls = asked.get(id) ?? []
        const numbers = {
          activeTime: total(rows, (row) => row.sum.activeTime),
          requests: total(calls, (row) => row.sum.requests),
          rowsRead: total(rows, (row) => row.sum.rowsRead),
          rowsWritten: total(rows, (row) => row.sum.rowsWritten),
        }
        // oxlint-disable-next-line ren/no-comments -- Without its time or its requests, half of the answer is missing, and a later sweep reads both halves again.
        const isWhole = rows.length > 0 && calls.length > 0
        const isNew = !seen.get(id)?.isRecorded
        if (!settles({ id, hour: at.datetimeHour, numbers, isWhole, now })) return []
        if (isNew && calls.some(isEstimate)) estimates.push(id)
        return [spanOf({ id, at, owner, numbers, duration: total(rows, (row) => row.sum.duration) })]
      })
      if (estimates.length > 0)
        yield* Effect.logInfo(
          `Cloudflare counted only a sample; the requests are an estimate for ${estimates.join(", ")}`,
        )
      return spans
    }),
  )
})
