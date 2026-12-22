export * as UsageQuery from "./usage-query.js"

import type { InsightsQueryInput, InsightsRow } from "@ren/client"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { RouterContext } from "../../lib/router-context.js"
import type { Runtime } from "../../lib/runtime.js"
import { Insights } from "../../lib/insights.js"
import { Agents } from "../../lib/agents.js"
import { UsageSearch } from "./usage-search.js"

export const periodOf = (search: UsageSearch.Search) => search.period ?? Insights.defaultPeriod

export const zero: InsightsRow = {
  key: null,
  label: null,
  sessions: 0,
  calls: 0,
  errors: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  cost: { ren: 0, customer: 0, unpricedCalls: 0, models: 0, compute: 0, tools: 0 },
  computeMs: 0,
  tasksDone: null,
  prsMerged: null,
  prsLinked: null,
}

export const retain = { placeholderData: keepPreviousData }

export function useResult(input: InsightsQueryInput) {
  return RouterContext.useRead((api) => api.insights.query, input, retain)
}

export function useAgents(scope: Insights.Scope) {
  const { api } = RouterContext.useRouterContext()
  return useQuery({ ...Agents.pickerOptions(api, scope.spaceId), enabled: Boolean(scope.spaceId) })
}

export const filtered = (search: UsageSearch.Search) => UsageSearch.Breakdown.literals.some((key) => search[key])

export const selection = (filters: Record<string, string[]>) =>
  Object.fromEntries(UsageSearch.Breakdown.literals.map((key) => [key, filters[key]?.[0]]))

export const scopeOf = (scope: Insights.Scope, search: UsageSearch.Search): Insights.Scope =>
  scope.spaceId || !search.space ? scope : { spaceId: search.space }

export const inputs = (scope: Insights.Scope, search: UsageSearch.Search, now: number) =>
  Insights.inputs(scopeOf(scope, search), periodOf(search), now, {
    ...(search.member && { userId: [search.member] }),
    ...(search.agent && { agent: [search.agent] }),
    ...(search.model && { model: [search.model] }),
  })

export const breakdown = (current: InsightsQueryInput, groupBy: UsageSearch.Breakdown) => ({
  ...current,
  groupBy,
  ...(groupBy === "model" && { type: ["model.call"] as const }),
  limit: 100,
})

export const breakdowns = (current: InsightsQueryInput) =>
  UsageSearch.Breakdown.literals
    .filter((key) => key !== (current.spaceId ? "space" : "agent"))
    .map((key) => breakdown(current, key))

export function preload(context: Runtime.Context, base: Insights.Scope, search: UsageSearch.Search) {
  const queries = inputs(base, search, Date.now())
  return [...Object.values(queries), ...breakdowns(queries.current)].map((input) =>
    context.queryClient.query(context.api.insights.query.queryOptions(input)),
  )
}
