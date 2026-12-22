export * as Schedules from "./schedules.js"

import type { ScheduleRunReason, ScheduleWhen } from "@ren/client"
import { Cron, DateTime, Option, Result } from "effect"
import { civilDate, formatInZone } from "@ren/ui/time"

export { civilDate as dateKey, formatInZone as formatRun, localTimeZone, timeZones } from "@ren/ui/time"

export const runReasons: Readonly<Record<ScheduleRunReason, string>> = {
  previous_run_busy: "The previous run was still working.",
  paused: "The schedule was paused.",
  archived: "The schedule was deleted.",
  owner_left: "Its owner left the space.",
  agent_removed: "Its agent left the space.",
  chat_archived: "Its chat was archived.",
}

export const refreshEvery = 5_000

const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((label, index) => ({
  value: `${(index + 1) % 7}`,
  label,
}))

const weekdayNames = new Map<string, string>(weekdays.map((day) => [day.value, day.label.slice(0, 3)]))

const monthDays = Array.from({ length: 31 }, (_, index) => ({
  value: `${index + 1}`,
  label: `Day ${index + 1}`,
}))

export const frequencies = {
  hourly: { label: "Hourly", phrase: "Every hour", day: null },
  daily: { label: "Daily", phrase: "Every day at", day: null },
  weekdays: { label: "Weekdays", phrase: "Every weekday at", day: null },
  weekly: { label: "Weekly", phrase: "Every week on", day: { key: "weekday", label: "Day", items: weekdays } },
  monthly: {
    label: "Monthly",
    phrase: "Every month on",
    day: { key: "monthDay", label: "Day of the month", items: monthDays },
  },
  once: { label: "Once", phrase: "Once on", day: "date" },
  custom: { label: "Custom (cron)", phrase: "Custom schedule", day: null },
} as const
export type Frequency = keyof typeof frequencies

const defaults = {
  time: "09:00",
  weekday: "1",
  monthDay: "1",
  cron: "0 9 * * *",
  date: "",
  until: "",
  untilTime: "",
}

export interface Cadence extends Readonly<typeof defaults> {
  readonly frequency: Frequency
  readonly timeZone: string
}

const hourly = "0 * * * *"
const timePattern = /^([01]\d|2[0-3]):([0-5]\d)$/u
const datePattern = /^\d{4}-\d{2}-\d{2}$/u
const fixedTime = /^(\d+) (\d+) (\S+) \* (\S+)$/u
const weekly = /^[0-6](?:,[0-6])*$/u
const monthly = /^(?:[1-9]|[12]\d|3[01])$/u

const pad = (value: number) => `${value}`.padStart(2, "0")

export const dateOfKey = (key: string) => (datePattern.test(key) ? new Date(`${key}T00:00`) : undefined)

const cronOf = ({ frequency, cron, time, weekday, monthDay }: Cadence) => {
  if (frequency === "custom") return cron.trim()
  if (frequency === "hourly") return hourly
  const clock = timePattern.exec(time)
  if (!clock || frequency === "once") return ""
  const field = frequencies[frequency].day?.key
  const day = field === "monthDay" ? monthDay : "*"
  const defaultDays = frequency === "weekdays" ? "1-5" : "*"
  const days = field === "weekday" ? weekday : defaultDays
  return days ? `${Number(clock[2])} ${Number(clock[1])} ${day} * ${days}` : ""
}

export const startCadence = (frequency: Frequency, timeZone: string, current?: Cadence): Cadence => {
  const base = current ?? { ...defaults, timeZone }
  if (frequency === "once")
    return { ...base, frequency, date: base.date || civilDate(new Date(Date.now() + 24 * 60 * 60 * 1000)) }
  if (frequency === "custom" && current) return { ...base, frequency, cron: cronOf(current) || base.cron }
  return { ...base, frequency }
}

export const scheduleOf = (cadence: Cadence | undefined): ScheduleWhen | undefined => {
  if (!cadence) return
  const { timeZone, frequency, date, time, untilTime } = cadence
  const instant = (day: string, clock: string) => {
    if (!datePattern.test(day) || !timePattern.test(clock)) return
    const zoned = DateTime.makeZoned(`${day}T${clock}Z`, { timeZone, adjustForTimeZone: true })
    return Option.isSome(zoned) ? DateTime.formatIso(zoned.value) : undefined
  }
  if (frequency === "once") {
    const at = instant(date, time)
    return at ? { at } : undefined
  }
  const cron = cronOf(cadence)
  if (!cron) return
  const until = instant(cadence.until, untilTime || "23:59")
  return { cron, timeZone, ...(until && { until }) }
}

const next = Option.liftThrowable(Cron.next)

export function preview({ cadence, active }: { cadence: Cadence; active: boolean }, now: number) {
  const custom = cadence.frequency === "custom"
  if (!active && !custom) return []
  const count = custom ? 3 : 1
  const when = scheduleOf(cadence)
  if (!when) return []
  if ("at" in when) return Date.parse(when.at) > now ? [formatInZone(when.at, cadence.timeZone)] : []
  const cron = Result.getOrUndefined(Cron.parse(when.cron, when.timeZone))
  if (!cron) return []
  const until = when.until ? Date.parse(when.until) : Infinity
  const runs: string[] = []
  let from = now
  while (runs.length < count) {
    const found = Option.getOrUndefined(next(cron, from))
    if (!found || found.getTime() > until) break
    runs.push(formatInZone(found.toISOString(), when.timeZone))
    from = found.getTime() + 1000
  }
  return runs
}

const localOf = (instant: string, timeZone: string) => {
  const local = DateTime.formatIsoOffset(DateTime.makeZonedUnsafe(instant, { timeZone }))
  return { date: local.slice(0, 10), time: local.slice(11, 16) }
}

const recurring = ({ cron, timeZone }: Extract<ScheduleWhen, { cron: string }>): Cadence => {
  const base = { ...defaults, cron, timeZone, frequency: "custom" } as const
  if (cron === hourly) return { ...base, frequency: "hourly" }
  const match = fixedTime.exec(cron)
  if (!match) return base
  const time = `${pad(Number(match[2]))}:${pad(Number(match[1]))}`
  const monthDay = match[3] ?? ""
  const weekday = match[4] ?? ""
  if (monthDay === "*") {
    if (weekday === "*") return { ...base, frequency: "daily", time }
    if (weekday === "1-5") return { ...base, frequency: "weekdays", time }
    if (weekly.test(weekday)) return { ...base, frequency: "weekly", time, weekday }
  }
  if (weekday === "*" && monthly.test(monthDay)) return { ...base, frequency: "monthly", time, monthDay }
  return base
}

export const cadenceOf = (when: ScheduleWhen | undefined, timeZone: string): Cadence => {
  if (!when) return startCadence("daily", timeZone)
  if ("at" in when) return { ...defaults, frequency: "once", timeZone, ...localOf(when.at, timeZone) }
  const cadence = recurring(when)
  if (!when.until) return cadence
  const end = localOf(when.until, when.timeZone)
  return { ...cadence, until: end.date, untilTime: end.time }
}

const clock = (time: string) => {
  const parts = timePattern.exec(time)
  if (!parts) return time
  const hour = Number(parts[1])
  return `${hour % 12 || 12}:${parts[2]} ${hour < 12 ? "AM" : "PM"}`
}

const wordsOf = ({ frequency, cron, time, weekday, monthDay }: Cadence) => {
  if (frequency === "hourly") return frequencies.hourly.phrase
  if (frequency === "custom") return `Cron ${cron.trim()}`
  const at = `At ${clock(time)}, `
  if (frequency === "monthly") return `${at}on day ${monthDay} of the month`
  if (frequency === "weekly")
    return `${at}on ${weekday
      .split(",")
      .map((day) => weekdayNames.get(day))
      .join(", ")}`
  return `${at}every ${frequency === "weekdays" ? "weekday" : "day"}`
}

export const describe = (when: ScheduleWhen, viewerZone: string) => {
  if ("at" in when) return `Once, ${formatInZone(when.at, viewerZone)}`
  const words = wordsOf(recurring(when))
  if (when.timeZone === viewerZone) return words
  const zone = when.timeZone.slice(when.timeZone.lastIndexOf("/") + 1)
  return `${words} · ${zone.replaceAll("_", " ")}`
}
