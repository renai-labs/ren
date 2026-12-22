import type { InsightsQueryInput, InsightsRow } from "@ren/client"
import {
  IconBrain,
  IconChevronRight,
  IconCpu,
  IconCube,
  IconGhostFilled,
  IconKey,
  IconLock,
  IconUsers,
} from "@tabler/icons-react"
import { useQuery } from "@tanstack/react-query"
import { getRouteApi, Link } from "@tanstack/react-router"
import { useState, type ReactNode } from "react"
import { Button } from "@ren/ui/button"
import { Card } from "@ren/ui/card"
import { formatCount, formatTokens } from "@ren/ui/format"
import { cn } from "cn"
import { BarChart, ChartLegend } from "../../components/bar-chart.js"
import { DefaultIcon } from "../../components/default-icon.js"
import { EmptyState, RetryLoad } from "../../components/empty-state.js"
import { FilterMenu, type FilterProperty } from "../../components/filter-menu.js"
import { Page, PageActions, SectionLoading } from "../../components/page.js"
import { PeriodSelect } from "../../components/period-select.js"
import { PersonAvatar } from "../../components/person-avatar.js"
import { ProviderMark } from "../../components/provider-mark.js"
import { StatGrid, trends, useComparison } from "../../components/stat.js"
import { GoogleMark } from "../../icons/brands.js"
import { Logomark } from "../../icons/logomark.js"
import { Insights } from "../../lib/insights.js"
import { settingsPages } from "../../lib/page-layout.js"
import { RouterContext } from "../../lib/router-context.js"
import { useMemberOptions, useMembers, type Member } from "../../lib/use-members.js"
import { useNow } from "../../lib/use-now.js"
import { UsageQuery } from "./usage-query.js"
import { UsageSearch } from "./usage-search.js"

function UsageView(props: UsageSearch.Bindings & { actions?: ReactNode }) {
  const period = UsageQuery.periodOf(props.search)
  return (
    <>
      <PageActions>
        {props.actions}
        <UsageFilter {...props} />
        <PeriodSelect {...Insights.periodControl(period, Insights.periods, props.onSearchChange)} />
      </PageActions>
      <UsageReport {...props} />
    </>
  )
}

function UsageReport(props: UsageSearch.Bindings) {
  const inputs = UsageQuery.inputs(props.scope, props.search, useNow())
  const days = Insights.daysOf(UsageQuery.periodOf(props.search))
  const { current, previous } = useComparison(inputs, UsageQuery.retain)
  const total = current.data ?? UsageQuery.zero
  const active = [Insights.cost(total), total.calls, total.tasksDone].some(Boolean)
  if (current.isError || (!current.isPending && !active)) {
    const filtered = UsageQuery.filtered(props.search)
    const clear = () => props.onSearchChange(UsageQuery.selection({}))
    const message = `No usage${filtered ? " for these filters" : ""} in the last ${days} days.`
    const action =
      current.isError || filtered ? (
        <Button variant="outline" onClick={current.isError ? () => void current.refetch() : clear}>
          {current.isError ? "Try again" : "Clear filters"}
        </Button>
      ) : null
    return <EmptyState action={action}>{current.isError ? "Couldn’t load usage." : message}</EmptyState>
  }
  return (
    <div data-screen="usage" className="flex flex-col gap-4 in-data-[page-width=grid]:gap-(--ui-space-2xl)">
      <UsageTotals
        total={total}
        previous={previous}
        days={days}
        pending={current.isPending}
        stale={current.isPlaceholderData}
      />
      <UsageChart input={inputs.series} total={total} days={days} />
      <div className="grid gap-4 lg:grid-cols-3">
        {UsageQuery.breakdowns(inputs.current).map((input) => (
          <UsageList key={input.groupBy} input={input} />
        ))}
      </div>
    </div>
  )
}

const spend = [
  { key: "models", label: "Models", fill: "fill-spend-models", swatch: "bg-spend-models" },
  { key: "compute", label: "Compute", fill: "fill-spend-compute", swatch: "bg-spend-compute" },
  { key: "tools", label: "Tool calls", fill: "fill-spend-tools", swatch: "bg-spend-tools" },
] as const

const parts = (row: InsightsRow) => spend.map((series) => row.cost[series.key])

function UsageTotals(props: {
  total: InsightsRow
  previous: InsightsRow | undefined
  days: number
  pending: boolean
  stale: boolean
}) {
  const total = props.total
  const stats = trends(total, props.previous, `vs prior ${props.days}\u00a0days`)
  const read = total.tokens.input + total.tokens.cacheRead + total.tokens.cacheWrite
  const compute = total.computeMs > 0 && `${Insights.duration(total.computeMs)} of sandboxes`
  const failed = total.calls > 0 && `${Insights.failureRate(total.errors, total.calls)} failed`
  const cached = read > 0 && `${Math.round((total.tokens.cacheRead / read) * 100)}% from cache`
  const figures = [
    stats.cost,
    { label: "Compute", value: Insights.money(total.cost.compute), detail: compute },
    stats.chats,
    { label: "Model calls", value: formatCount(total.calls), detail: failed },
    { label: "Tokens", value: formatTokens(Insights.tokens(total)), detail: cached },
  ]
  return (
    <SectionLoading resource="usage totals" loading={props.pending}>
      <StatGrid
        figures={figures}
        className={cn("transition-opacity sm:grid-cols-3 lg:grid-cols-5", props.stale && "opacity-60")}
      />
    </SectionLoading>
  )
}

function UsageChart(props: { input: InsightsQueryInput; total: InsightsRow; days: number }) {
  const query = UsageQuery.useResult(props.input)
  const weekly = props.input.groupBy === "week"
  const title = weekly ? "Cost per week" : "Cost per day"
  const bars = Insights.bars(query.data?.rows, props.input.groupBy, parts, {
    length: weekly ? 13 : props.days,
    values: () => parts(UsageQuery.zero),
  })
  return (
    <SectionLoading resource="cost over time" loading={query.isPending}>
      <Card className={cn("gap-4 p-5 transition-opacity", query.isPlaceholderData && "opacity-60")}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <h2 className="text-sm font-medium">{title}</h2>
          <ChartLegend series={spend} totals={parts(props.total).map(Insights.money)} />
        </div>
        {query.isError ? (
          <RetryLoad resource="usage over time" query={query} />
        ) : (
          <BarChart label={title} series={spend} bars={bars} format={Insights.money} minStep={10_000} />
        )}
      </Card>
    </SectionLoading>
  )
}

const fields = {
  space: { label: "Space", any: "All spaces", icon: IconCube },
  member: { label: "Member", any: "Anyone", icon: IconUsers },
  agent: { label: "Agent", any: "Any agent", icon: IconGhostFilled },
  model: { label: "Model", any: "Any model", icon: IconBrain },
}
const shown = 5

const providerMarks: Readonly<Record<string, string>> = { anthropic: "Anthropic", openai: "OpenAI" }

const muted = "size-4 text-muted-foreground"

function ModelIcon(props: { model: string }) {
  const provider = props.model.split("/")[0] ?? props.model
  if (provider === "google") return <GoogleMark className="size-4" />
  const mark = providerMarks[provider]
  return mark ? <ProviderMark provider={mark} /> : <IconCpu className={muted} />
}

function AgentIcon(props: { name: string }) {
  if (props.name === "ren") return <Logomark className="size-4" />
  return <DefaultIcon kind="skill" name={props.name} className="size-4 rounded-sm" />
}

const inferenceKeys = { label: "Inference keys", icon: () => <IconKey className={muted} /> }
const other = { label: "Compute & other", icon: () => <IconCpu className={muted} /> }

function choice(by: UsageSearch.Breakdown, value: string, label?: string | null, member?: Member) {
  if (by === "space") {
    const Icon = label?.startsWith("Private space") ? IconLock : IconCube
    return {
      value,
      label: label ?? value,
      icon: (props: { className?: string }) => <Icon className={props.className} />,
    }
  }
  if (by === "member") {
    const name = member?.name ?? label ?? "Former member"
    return { value, label: name, icon: () => <PersonAvatar name={name} image={member?.image} /> }
  }
  if (by === "agent") return { value, label: value, icon: () => <AgentIcon name={value} /> }
  return { value, label: value.slice(value.lastIndexOf("/") + 1), icon: () => <ModelIcon model={value} /> }
}

const sample = Array.from({ length: shown }, (_, index) => ({
  ...UsageQuery.zero,
  key: `Loading item ${index + 1}`,
  label: "Loading item",
  cost: { ...UsageQuery.zero.cost, models: (shown - index) * 1_000_000 },
}))

function Rows(props: { by: UsageSearch.Breakdown; resource: string; rows: ReadonlyArray<InsightsRow> }) {
  const [open, setOpen] = useState(false)
  const members = useMembers()
  if (props.rows.length === 0)
    return <p className="px-3 pb-2 text-sm text-muted-foreground">No usage in this period.</p>
  const largest = Math.max(0, ...props.rows.map(Insights.cost))
  const hidden = props.rows.length - shown
  const unassigned = props.by === "space" ? inferenceKeys : other
  return (
    <div className="flex flex-col gap-1">
      <ul aria-label={`Cost by ${props.resource}`} className="flex flex-col gap-0.5">
        {(open ? props.rows : props.rows.slice(0, shown)).map((row, index) => {
          const item = row.key === null ? unassigned : choice(props.by, row.key, row.label, members.member(row.key))
          const cost = Insights.cost(row)
          const fill = largest > 0 ? (cost / largest) * 100 : 0
          return (
            <li
              key={row.key ?? `none-${index}`}
              data-slot="usage-row"
              className="relative flex min-h-9 items-center justify-between gap-4 px-3 py-1.5 text-sm"
            >
              <span
                aria-hidden
                className="absolute inset-y-0.5 left-0 rounded-md bg-muted/70"
                // oxlint-disable-next-line react/forbid-dom-props -- the bar's length is this row's share of the largest cost
                style={{ width: `${Math.max(fill, 0.5)}%` }}
              />
              <span className="relative flex min-w-0 items-center gap-2.5">
                <span className="flex size-5 shrink-0 items-center justify-center">
                  {item.icon({ className: muted })}
                </span>
                <span className="min-w-0 break-words">{item.label}</span>
              </span>
              <span className="relative shrink-0 tabular-nums">{Insights.money(cost)}</span>
            </li>
          )
        })}
      </ul>
      {hidden > 0 ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-start text-muted-foreground"
          aria-expanded={open}
          onClick={() => setOpen((was) => !was)}
        >
          {open ? "Show fewer" : `Show ${hidden} more`}
        </Button>
      ) : null}
    </div>
  )
}

function UsageList({ input }: { input: ReturnType<typeof UsageQuery.breakdown> }) {
  const by = input.groupBy
  const query = UsageQuery.useResult(input)
  const agent = by === "agent"
  const agents = UsageQuery.useAgents(agent ? input : {})
  const pending = query.isPending || (agent && agents.isPending)
  const failure = query.isError ? query : agent && agents.isError && agents
  const title = `${fields[by].label}s`
  const resource = title.toLowerCase()
  const listed = (rows: ReadonlyArray<InsightsRow>) => {
    if (by === "member") return rows.filter((row) => row.key !== null)
    if (!agent) return rows
    const names = new Set(agents.data?.items.map((item) => item.name))
    return rows.filter((row) => row.key !== null && names.has(row.key))
  }
  return (
    <Card className={cn("gap-3 px-2 pt-5 pb-2 transition-opacity", query.isPlaceholderData && "opacity-60")}>
      <div className="flex items-baseline justify-between gap-3 px-3">
        <h2 className="text-sm font-medium">{title}</h2>
        <span className="text-xs text-muted-foreground">Cost</span>
      </div>
      <SectionLoading resource={resource} loading={pending}>
        {failure ? (
          <RetryLoad className="items-start px-3 pb-2" resource={resource} query={failure} />
        ) : (
          <Rows by={by} resource={resource} rows={pending || !query.data ? sample : listed(query.data.rows)} />
        )}
      </SectionLoading>
    </Card>
  )
}

function UsageFilter(props: UsageSearch.Bindings) {
  const query = RouterContext.useRouterContext().api.insights.query.queryOptions
  const members = useQuery(useMemberOptions()).data ?? []
  const range = Insights.windows(UsageQuery.periodOf(props.search), useNow()).current
  const scoped = UsageQuery.scopeOf(props.scope, props.search)
  const keys = (scope: Insights.Scope, by: UsageSearch.Breakdown) =>
    query(UsageQuery.breakdown(Insights.input(scope, range, "none"), by))
  const spaces = useQuery({ ...keys(props.scope, "space"), enabled: !props.scope.spaceId })
  const agents = UsageQuery.useAgents(scoped)
  const models = useQuery(keys(scoped, "model"))
  const breakdowns = UsageSearch.Breakdown.literals
  const properties = breakdowns.flatMap((key): FilterProperty[] => {
    if (key === "space" && props.scope.spaceId) return []
    if (key === "agent" && !scoped.spaceId) return []
    let options: FilterProperty["options"]
    if (key === "member") options = members.map((member) => choice(key, member.id, member.name, member))
    else if (key === "agent") options = (agents.data?.items ?? []).map((agent) => choice(key, agent.name))
    else
      options = ((key === "space" ? spaces : models).data?.rows ?? []).flatMap((row) =>
        row.key ? [choice(key, row.key, row.label)] : [],
      )
    return [{ ...fields[key], key, single: true, options }]
  })
  const value = Object.fromEntries(breakdowns.map((key) => [key, props.search[key] ? [props.search[key]] : []]))
  return (
    <FilterMenu
      label="Filter usage"
      properties={properties}
      value={value}
      onChange={(next) => props.onSearchChange(UsageQuery.selection(next))}
    />
  )
}

const sampleBilling = { availableMicroUsd: 1_000_000, grantedMicroUsd: 1_000_000 }

const item =
  "inline-flex h-(--ui-ctl-lg) items-center gap-2 ui-round ps-(--ui-space-xl) pe-(--ui-space-lg) text-sm ui-weight-normal whitespace-nowrap outline-none transition-[background-color] duration-100 ease-out hover:bg-(--ui-hover) focus-visible:ui-focus-ring focus-visible:ui-flat"

function UsageBalances() {
  const billing = RouterContext.useRead((api) => api.billing.get, undefined, { retry: false })
  const summary = billing.isPending ? sampleBilling : billing.data
  if (!summary) return null
  const { available, granted, depleted } = Insights.credits(summary)
  return (
    <SectionLoading resource="credits" loading={billing.isPending}>
      <Link to="/settings/billing" className={item}>
        <span className="text-muted-foreground">Credits</span>
        <span className={cn("font-medium tabular-nums", depleted && "text-destructive")}>
          {Insights.money(available)}
        </span>
        {depleted ? <span className="text-destructive">Used up</span> : null}
        {granted && !depleted ? (
          <span className="text-muted-foreground tabular-nums">of {Insights.money(granted)}</span>
        ) : null}
        <IconChevronRight aria-hidden className="size-3.5 text-muted-foreground" />
      </Link>
    </SectionLoading>
  )
}

const spaceRoute = getRouteApi("/_authed/_shell/spaces/$spaceId/usage")
const organizationRoute = getRouteApi("/_authed/_shell/settings/_admin/usage")

export function SpaceUsageTab(props: { spaceId: string }) {
  const navigate = spaceRoute.useNavigate()
  const bindings = Insights.bindSearch(spaceRoute.useSearch(), (options) => void navigate(options))
  return <UsageView scope={{ spaceId: props.spaceId }} {...bindings} />
}

export function OrganizationUsagePage() {
  const navigate = organizationRoute.useNavigate()
  const bindings = Insights.bindSearch(organizationRoute.useSearch(), (options) => void navigate(options))
  return (
    <Page {...settingsPages.usage}>
      <UsageView actions={<UsageBalances />} scope={{}} {...bindings} />
    </Page>
  )
}
