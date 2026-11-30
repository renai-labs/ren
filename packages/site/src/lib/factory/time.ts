export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

export function startOfDay(t: number): number {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function addDays(t: number, days: number): number {
  const d = new Date(t)
  d.setDate(d.getDate() + days)
  return d.getTime()
}

export function isWeekend(t: number): boolean {
  const day = new Date(t).getDay()
  return day === 0 || day === 6
}

export function localHour(t: number): number {
  const d = new Date(t)
  return d.getHours() + d.getMinutes() / 60
}
