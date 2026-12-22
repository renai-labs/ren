export * as Insights from "./insights.js"

import type { BillingSummary, InsightsQueryInput, InsightsRow } from "@ren/client"
import { addDays, formatShortDate, localTimeZone, startOfDay } from "@ren/ui/time"
import { formatUsd } from "@ren/ui/format"
import { Schema } from "effect"

export const Period = Schema.Literals(["7d", "30d", "90d"])
export type Period = typeof Period.Type
export const defaultPeriod = "30d"

export const daysOf = (period: Period) => Number.parseInt(period, 10)
export const periods = Period.literals.map((value) => {
  const days = daysOf(value)
  return { value, label: `Last ${days} days`, days }
})

export function bindSearch<Search>(
  search: Search,
  navigate: (options: { search: (previous: Search) => Search; replace: true }) => void,
) {
  const onSearchChange = (next: Partial<Search>) =>
    navigate({ search: (previous) => ({ ...previous, ...next }), replace: true })
  return { search, onSearchChange }
}

export const periodControl = <Value extends Period | "all">(
  value: Value,
  options: ReadonlyArray<{ value: Value; label: string }>,
  update: (next: { period: Value }) => void,
) => ({ label: "Usage period", value, options, onChange: (period: Value) => update({ period }) })

export type Scope = { readonly spaceId?: string | undefined }

export type Window = { readonly from: string; readonly to: string }

export type GroupBy = InsightsQueryInput["groupBy"]

const timezone = localTimeZone()

export function windows(period: Period, now: number) {
  const days = daysOf(period)
  const end = addDays(startOfDay(now), 1)
  const start = addDays(end, -days)
  const iso = (time: number) => new Date(time).toISOString()
  return {
    current: { from: iso(start), to: iso(end) },
    previous: { from: iso(addDays(start, -days)), to: iso(start) },
  }
}

export const input = (scope: Scope, window: Window, groupBy: GroupBy): InsightsQueryInput => ({
  ...(scope.spaceId ? { spaceId: scope.spaceId } : {}),
  from: window.from,
  to: window.to,
  timezone,
  groupBy,
  orderBy: "cost",
  limit: 50,
})

export const dollars = (micro: number) => micro / 1_000_000
export const money = (micro: number) => formatUsd(dollars(micro))

export function credits(summary: Pick<BillingSummary, "availableMicroUsd" | "grantedMicroUsd">) {
  const available = Math.max(summary.availableMicroUsd, 0)
  const granted = summary.grantedMicroUsd > 0 ? summary.grantedMicroUsd : null
  return { available, granted, depleted: granted !== null && available === 0 }
}

export const failureRate = (errors: number, calls: number) => `${((errors / Math.max(calls, 1)) * 100).toFixed(1)}%`

export const cost = (row: InsightsRow) => row.cost.models + row.cost.compute + row.cost.tools

export const tokens = (row: InsightsRow) =>
  row.tokens.input + row.tokens.output + row.tokens.reasoning + row.tokens.cacheRead + row.tokens.cacheWrite

export function inputs(
  scope: Scope,
  period: Period,
  now: number,
  filters?: Pick<InsightsQueryInput, "userId" | "agent" | "model">,
) {
  const range = windows(period, now)
  const current = { ...input(scope, range.current, "none"), ...filters }
  return {
    current,
    previous: { ...current, ...range.previous },
    series: { ...current, groupBy: period === "90d" ? "week" : "day" },
  } as const
}

export const bars = (
  rows: ReadonlyArray<InsightsRow> | undefined,
  group: GroupBy,
  values: (row: InsightsRow) => number[],
  sample: { length: number; values: (index: number) => number[] },
) =>
  rows?.map((row, index) => ({
    key: row.key ?? String(index),
    label: `${group === "week" ? "Week of " : ""}${formatShortDate(row.key ?? "")}`,
    values: values(row),
    partial: index === rows.length - 1,
  })) ?? Array.from(sample, (_, index) => ({ key: String(index), label: "", values: sample.values(index) }))

export function duration(ms: number) {
  const minutes = Math.round(ms / 60_000)
  return minutes < 60 ? `${minutes}\u00a0min` : `${Math.round(minutes / 6) / 10}\u00a0h`
}
