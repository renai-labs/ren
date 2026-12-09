export * as ScheduleTime from "./time.js"

import { Database } from "@ren/db/database"
import type { Schedule } from "@ren/schema/schedule"
import { Cron, DateTime, Duration, Option, Result } from "effect"

type Row = typeof Database.Schema.schedule.$inferSelect

export const statusOf = (row: Pick<Row, "paused_reason" | "next_run_at">): Schedule.Status => {
  if (row.paused_reason) return "paused"
  return row.next_run_at ? "active" : "ended"
}

export const whenOf = (row: Pick<Row, "run_at" | "cron" | "time_zone" | "until_at">): Schedule.When =>
  row.run_at
    ? { at: DateTime.fromDateUnsafe(row.run_at) }
    : {
        cron: row.cron ?? "",
        timeZone: row.time_zone ?? "UTC",
        ...(row.until_at && { until: DateTime.fromDateUnsafe(row.until_at) }),
      }

const hour = Duration.toMillis(Duration.hours(1))

const offsetAt = (instant: number, zone: DateTime.TimeZone) =>
  DateTime.zonedOffset(DateTime.makeZonedUnsafe(instant, { timeZone: zone }))

const wallOf = (instant: number, zone: DateTime.TimeZone) => instant + offsetAt(instant, zone)

// oxlint-disable-next-line ren/no-comments -- As Temporal Schedules: a local time maps to no instant in the spring-forward gap, and to two in the repeated fall-back hour.
const instantsOf = (wall: number, zone: DateTime.TimeZone) => {
  const guess = wall - offsetAt(wall, zone)
  return [...new Set([guess - 3 * hour, guess + 3 * hour].map((probe) => wall - offsetAt(probe, zone)))]
    .filter((instant) => wallOf(instant, zone) === wall)
    .toSorted((left, right) => left - right)
}

// oxlint-disable-next-line ren/no-comments -- Effect's Cron throws when no date matches, such as February 30.
const nextOf = Option.liftThrowable(Cron.next)

const previousOf = Option.liftThrowable(Cron.prev)

// oxlint-disable-next-line ren/no-comments -- The cron reads local time: Effect's Cron runs in UTC over local times, and instantsOf maps each back. A repeated hour's two copies can sort after a later local time, so the search reads 3 hours past the first match.
const fireAfter = (cron: Cron.Cron, zone: DateTime.TimeZone, after: number) => {
  const found: Array<number> = []
  let wall = wallOf(after, zone) - 3 * hour
  let limit = Number.POSITIVE_INFINITY
  while (wall <= limit) {
    const next = nextOf(cron, wall)
    if (Option.isNone(next)) return Option.none<number>()
    wall = next.value.getTime()
    const later = instantsOf(wall, zone).filter((instant) => instant > after)
    found.push(...later)
    if (later.length > 0 && limit === Number.POSITIVE_INFINITY) limit = wall + 3 * hour
  }
  return Option.some(Math.min(...found))
}

const fireAtOrBefore = (cron: Cron.Cron, zone: DateTime.TimeZone, end: number) => {
  const found: Array<number> = []
  let wall = wallOf(end, zone) + 3 * hour + 1
  let limit = Number.NEGATIVE_INFINITY
  while (wall >= limit) {
    const previous = previousOf(cron, wall)
    if (Option.isNone(previous)) return Option.none<number>()
    wall = previous.value.getTime()
    const earlier = instantsOf(wall, zone).filter((instant) => instant <= end)
    found.push(...earlier)
    if (earlier.length > 0 && limit === Number.NEGATIVE_INFINITY) limit = wall - 3 * hour
  }
  return Option.some(Math.max(...found))
}

const cronOf = (row: Pick<Row, "cron" | "time_zone">) =>
  Option.flatMap(row.time_zone ? DateTime.zoneMakeNamed(row.time_zone) : Option.none(), (zone) =>
    Option.map(row.cron ? Result.getSuccess(Cron.parse(row.cron, "UTC")) : Option.none(), (cron) => ({ cron, zone })),
  )

// oxlint-disable-next-line ren/no-comments -- The next fire after a time, or none: a one-time schedule has one fire, a cron none after its end.
export const nextFire = (row: Pick<Row, "cron" | "time_zone" | "until_at" | "run_at">, after: Date) => {
  if (row.run_at) return row.run_at.getTime() > after.getTime() ? Option.some(row.run_at) : Option.none()
  return Option.filter(
    Option.flatMap(cronOf(row), (parsed) =>
      Option.map(fireAfter(parsed.cron, parsed.zone, after.getTime()), (fire) => new Date(fire)),
    ),
    (fire) => !row.until_at || fire.getTime() <= row.until_at.getTime(),
  )
}

// oxlint-disable-next-line ren/no-comments -- The latest fire that is due; the earlier missed fires do not run.
export const latestFire = (row: Row, now: Date) => {
  if (row.run_at) return row.run_at
  const end = row.until_at && row.until_at.getTime() < now.getTime() ? row.until_at : now
  return Option.match(
    Option.flatMap(cronOf(row), (parsed) => fireAtOrBefore(parsed.cron, parsed.zone, end.getTime())),
    {
      onNone: () => row.next_run_at ?? now,
      onSome: (latest) => (row.next_run_at && latest < row.next_run_at.getTime() ? row.next_run_at : new Date(latest)),
    },
  )
}

// oxlint-disable-next-line ren/no-comments -- The shortest time between the next fires of a cron, over its next 100 fires.
export const shortestGap = (row: Pick<Row, "cron" | "time_zone" | "until_at" | "run_at">, after: Date) =>
  Array.from({ length: 100 }).reduce<{ readonly last: Option.Option<Date>; readonly gap: number }>(
    (state) =>
      Option.match(
        Option.flatMap(state.last, (last) => nextFire(row, last)),
        {
          onNone: () => ({ last: Option.none(), gap: state.gap }),
          onSome: (fire) => ({
            last: Option.some(fire),
            gap: Option.match(state.last, {
              onNone: () => state.gap,
              onSome: (last) => Math.min(state.gap, fire.getTime() - last.getTime()),
            }),
          }),
        },
      ),
    { last: nextFire(row, after), gap: Number.POSITIVE_INFINITY },
  ).gap

// oxlint-disable-next-line ren/no-comments -- A timed run of a cron retries until the cron's next fire after the run was claimed (a missed fire is claimed late); a one-time or manual run for an hour.
export const deadlineOf = (
  row: Pick<Row, "cron" | "time_zone" | "until_at" | "run_at">,
  run: { readonly scheduledAt: Date; readonly claimedAt: Date; readonly trigger: "timed" | "manual" },
) => {
  const from = run.claimedAt.getTime() > run.scheduledAt.getTime() ? run.claimedAt : run.scheduledAt
  const hourLater = DateTime.toDateUtc(DateTime.addDuration(DateTime.makeUnsafe(from), Duration.hours(1)))
  if (run.trigger === "manual" || row.run_at) return hourLater
  return Option.getOrElse(nextFire({ ...row, until_at: null }, from), () => hourLater)
}
