import { useState } from "react"
import { insightsRow as row } from "../../kit/insights.js"
import { Page } from "../../../../src/components/page.js"
import { UsageBalances } from "../../../../src/features/usage/usage-balances.js"
import { UsageFilter } from "../../../../src/features/usage/usage-filter.js"
import { UsageTotals, UsageChart } from "../../../../src/features/usage/usage-summary.js"
import { AgentIcon, ModelIcon, UsageLists } from "../../../../src/features/usage/usage-lists.js"
import { UsageView } from "../../../../src/features/usage/usage-view.js"
import { UsageQuery } from "../../../../src/features/usage/usage-query.js"
import type { UsageSearch } from "../../../../src/features/usage/usage-search.js"
import { Insights } from "../../../../src/lib/insights.js"
import { fail, pending, type MockRequest } from "../../kit/mock/fetch.js"
import { control, story, type Ctx } from "../../kit/story.js"

const section = "Settings",
  at = "/settings/usage",
  spaceId = "spc_01M8BC4QA84ZWS2AFJ95WW89GK",
  src = "packages/app/src/features/usage/"
const period = control.select("Usage period", ["7d", "30d", "90d"], "30d"),
  scope = control.select("Scope", ["organization", "space"])
const samples = {
  space: ["Engineering", "Design", "Private space · Alex", "Product", "Mobile", "Operations", "Support"],
  member: ["Maya Chen", "Aiko Sato", "Marcus Chen", "Former member", "Sam Wilson", "Tess Shah", "Max Cole"],
  agent: ["ren", "planner", "reviewer", "builder"],
  model: [
    "anthropic/claude-sonnet",
    "openai/gpt",
    "google/gemini",
    "local/review",
    "openai/assist",
    "anthropic/research",
    "google/flash",
  ],
}
const fixtures = (ctx: Ctx) => ({
  "GET /insights": (req: MockRequest) => {
    const group = req.query.get("groupBy") ?? "none"
    if (
      ctx.is("data", "failed") ||
      (ctx.is("data", "chart-failed") && ["day", "week"].includes(group)) ||
      (ctx.is("data", "breakdown-failed") && group in samples)
    )
      return fail(500)
    if (ctx.is("data", "loading")) return pending
    if (ctx.is("data", "empty")) return { rows: [] }
    if (group === "none") return { rows: [row(12)] }
    if (group === "day" || group === "week") {
      const start = Date.parse(req.query.get("from") ?? "2026-11-01"),
        end = Date.parse(req.query.get("to") ?? "2026-12-01"),
        unit = 86400000 * (group === "week" ? 7 : 1)
      return {
        rows: Array.from({ length: Math.min(90, Math.max(1, Math.ceil((end - start) / unit))) }, (_, i) =>
          row((i % 5) + 1, new Date(start + i * unit).toISOString()),
        ),
      }
    }
    const labels = samples[group as keyof typeof samples] ?? samples.space
    return {
      rows: labels.map((label, i) =>
        row(
          labels.length - i,
          group === "space" && i === 0
            ? spaceId
            : group === "space" && i === labels.length - 1
              ? null
              : group === "member"
                ? `preview-member-${i}`
                : label,
          label,
        ),
      ),
    }
  },
  "GET /ren-inference/connections": [],
})
const data = control.data(["loaded", "empty", "loading", "failed", "chart-failed", "breakdown-failed"])
const scopeOf = (ctx: Ctx) => (ctx.is("scope", "space") ? { spaceId } : {})
const searchOf = (ctx: Ctx): UsageSearch.Search => ({
  period: ctx.get<Insights.Period>("period"),
  ...(ctx.on("filtered") ? { agent: "reviewer" } : {}),
})
const current = { scope, data, period, filtered: control.boolean("Agent filter applied") }
const props = (ctx: Ctx) => ({ scope: scopeOf(ctx), search: searchOf(ctx) })
function Panel({ ctx, filter }: { ctx: Ctx; filter: boolean }) {
  const [search, set] = useState(searchOf(ctx))
  const bindings = {
    scope: scopeOf(ctx),
    search,
    onSearchChange: (v: Partial<UsageSearch.Search>) => set((s) => ({ ...s, ...v })),
  }
  return filter ? (
    <UsageFilter {...bindings} />
  ) : (
    <Page title="Usage" width="wide">
      <UsageView {...bindings} />
    </Page>
  )
}
export const view = story({
  title: "Usage view",
  section,
  at,
  width: 1080,
  height: 850,
  source: [src + "usage-view.tsx"],
  controls: current,
  api: fixtures,
  render: (ctx) => <Panel ctx={ctx} filter={false} />,
})
export const filter = story({
  title: "Usage filter",
  section,
  at,
  source: [src + "usage-filter.tsx"],
  controls: { ...current, state: control.state(["closed", "open"]) },
  api: fixtures,
  render: (ctx) => <Panel ctx={ctx} filter />,
  play: async (ctx, play) => {
    if (ctx.is("state", "open")) await play.click('[aria-label="Filter usage"]')
  },
})
export const totals = story({
  title: "Usage totals",
  section,
  width: 1000,
  source: [src + "usage-summary.tsx"],
  controls: {
    activity: control.number("Activity multiplier", 4, { min: 0, max: 1000 }),
    comparison: control.select("Previous period", ["none", "higher", "lower", "equal"]),
    pending: control.boolean("Loading"),
    stale: control.boolean("Showing prior result"),
    period,
  },
  render: (ctx) => {
    const value = ctx.number("activity")
    return (
      <UsageTotals
        total={row(value)}
        previous={
          ctx.is("comparison", "none")
            ? undefined
            : row(
                ctx.is("comparison", "higher")
                  ? value * 2
                  : ctx.is("comparison", "lower")
                    ? Math.floor(value / 2)
                    : value,
              )
        }
        days={parseInt(ctx.get("period"), 10)}
        pending={ctx.on("pending")}
        stale={ctx.on("stale")}
      />
    )
  },
})
export const chart = story({
  title: "Usage cost chart",
  section,
  width: 760,
  source: [src + "usage-summary.tsx"],
  controls: { data, period },
  api: fixtures,
  render: (ctx) => (
    <UsageChart
      total={row(12)}
      days={parseInt(ctx.get("period"), 10)}
      input={UsageQuery.inputs({}, searchOf(ctx), Date.now()).series}
    />
  ),
})
export const lists = story({
  title: "Usage breakdown lists",
  section,
  width: 1000,
  source: [src + "usage-lists.tsx"],
  controls: { ...current, state: control.state(["collapsed", "expanded"]) },
  api: fixtures,
  render: (ctx) => <UsageLists {...props(ctx)} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "expanded") && ctx.is("data", "loaded", "chart-failed"))
      await play.click('button[aria-expanded="false"]:not([aria-haspopup])')
  },
})
export const modelIcon = story({
  title: "Usage model icon",
  section,
  source: [src + "usage-lists.tsx"],
  controls: { model: control.select("Provider", samples.model.slice(0, 4)) },
  render: (ctx) => <ModelIcon model={ctx.text("model")} />,
})
export const agentIcon = story({
  title: "Usage agent icon",
  section,
  source: [src + "usage-lists.tsx"],
  controls: { agent: control.text("Agent name", "ren") },
  presets: [{ label: "Custom agent", values: { agent: "reviewer" } }],
  render: (ctx) => <AgentIcon name={ctx.text("agent")} />,
})
export const balances = story({
  title: "Usage credit balance",
  section,
  at,
  source: [src + "usage-balances.tsx"],
  controls: { data: control.data(["remaining", "depleted", "no-allowance", "loading"]) },
  api: (ctx) => ({
    "GET /billing": ctx.is("data", "loading")
      ? pending
      : {
          plan: "pro",
          planStatus: "active",
          pendingPlan: null,
          renewsAt: null,
          availableMicroUsd: ctx.is("data", "remaining") ? 32_000_000 : 0,
          grantedMicroUsd: ctx.is("data", "no-allowance") ? 0 : 50_000_000,
        },
  }),
  render: () => <UsageBalances />,
})
function route(space: boolean) {
  return story({
    title: space ? "Space usage page" : "Organization usage page",
    section,
    source: [
      src + "usage-pages.tsx",
      space
        ? "packages/app/src/routes/_authed/_shell/spaces/$spaceId/usage.tsx"
        : "packages/app/src/routes/_authed/_shell/settings/_admin/usage.tsx",
    ],
    controls: {
      data,
      period,
      filtered: current.filtered,
      menu: control.select("Menu", ["closed", "filter", "period"]),
    },
    route: (ctx) =>
      (space ? `/spaces/${spaceId}/usage` : at) +
      `?period=${ctx.get("period")}` +
      (ctx.on("filtered") ? "&agent=reviewer" : ""),
    api: fixtures,
    play: async (ctx, play) => {
      if (!ctx.is("menu", "closed"))
        await play.click(`[aria-label="${ctx.is("menu", "filter") ? "Filter usage" : "Usage period"}"]`)
    },
  })
}
export const organizationPage = route(false)
export const spacePage = route(true)
