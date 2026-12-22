const shortDate = { month: "short", day: "numeric" } as const
const fullDate = { ...shortDate, year: "numeric" } as const
const time = { hour: "numeric", minute: "2-digit" } as const
const clockFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
const narrowRelativeFormat = new Intl.RelativeTimeFormat("en", { style: "narrow", numeric: "auto" })

function formatter(options: Intl.DateTimeFormatOptions) {
  const format = new Intl.DateTimeFormat("en", options)
  return (value: string | Date) => format.format(new Date(value))
}

const localShortDate = formatter(shortDate)
export const formatDate = formatter(fullDate)
export const formatUtcDate = formatter({ ...fullDate, timeZone: "UTC" })
export const formatDateTime = formatter({ dateStyle: "medium", timeStyle: "short" })
export const formatClock = (value: number | Date) => clockFormat.format(value)

export const formatShortDate = (value: string | Date, timeZone?: string) =>
  (timeZone === undefined ? localShortDate : formatter({ ...shortDate, timeZone }))(value)

export const formatInZone = (instant: string, timeZone: string) =>
  formatter({ ...fullDate, ...time, timeZone, timeZoneName: "short" })(instant)

export const formatTimeInZone = (instant: string, timeZone: string) => formatter({ ...time, timeZone })(instant)

export function formatCountdown(value: string, now: number) {
  const minutes = Math.round((Date.parse(value) - now) / 60_000)
  if (minutes < 60) return narrowRelativeFormat.format(minutes, "minute")
  if (minutes < 24 * 60) return narrowRelativeFormat.format(Math.round(minutes / 60), "hour")
  return narrowRelativeFormat.format(Math.round(minutes / (24 * 60)), "day")
}

const legacyZones: Readonly<Record<string, string>> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Europe/Kiev": "Europe/Kyiv",
}

export function localTimeZone() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return legacyZones[zone] ?? zone
}

export function timeZones() {
  const zones = Intl.supportedValuesOf("timeZone")
  return zones.includes("UTC") ? zones : ["UTC", ...zones]
}

export const civilDate = (date: Date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, "0"))
    .join("-")

export const startOfDay = (t: number) => new Date(t).setHours(0, 0, 0, 0)

export function addDays(t: number, days: number) {
  const d = new Date(t)
  return d.setDate(d.getDate() + days)
}

export const formatUtcMonth = formatter({ month: "short", year: "numeric", timeZone: "UTC" })
const weekdayTimeFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})
export const formatWeekdayTime = (value: string | Date) => weekdayTimeFormat.format(new Date(value)).replace(",", "")
