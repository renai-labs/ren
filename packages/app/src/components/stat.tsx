import type { ReactNode } from "react"
import { Card } from "@ren/ui/card"
import { formatCount } from "@ren/ui/format"
import type { InsightsResult, InsightsRow } from "@ren/client"
import { useQuery, type keepPreviousData } from "@tanstack/react-query"
import { Insights } from "../lib/insights.js"
import { RouterContext } from "../lib/router-context.js"
import { cn } from "cn"

type Figure = { label: string; value: string; detail?: ReactNode }

const first = (data: InsightsResult) => data.rows.at(0)

export function useComparison(
  inputs: ReturnType<typeof Insights.inputs>,
  options: { placeholderData?: typeof keepPreviousData } = {},
) {
  const query = RouterContext.useRouterContext().api.insights.query.queryOptions
  const current = useQuery({ ...query(inputs.current), ...options, select: first })
  const previous = useQuery({ ...query(inputs.previous), ...options, select: first })
  return { current, previous: previous.data }
}

export function StatGrid(props: { figures: Figure[]; className: string }) {
  return (
    <Card className={cn("grid grid-cols-2 gap-0 py-0 lg:divide-x", props.className)}>
      {props.figures.map((figure) => (
        <div key={figure.label} className="px-5 py-4">
          <Stat {...figure} />
        </div>
      ))}
    </Card>
  )
}

export function trends(current: InsightsRow | undefined, previous: InsightsRow | undefined, since?: string) {
  const figure = (label: string, key: "sessions" | "tasksDone" | "prsMerged" | "cost") => {
    const read = (row: InsightsRow) => (key === "cost" ? Insights.cost(row) : (row[key] ?? undefined))
    const value = (current && read(current)) ?? 0
    const prior = previous && read(previous)
    return {
      label,
      value: key === "cost" ? Insights.money(value) : formatCount(value),
      detail: <Trend current={value} previous={prior} upIsGood={key !== "cost"} since={since} />,
    }
  }
  return {
    chats: figure("Chats", "sessions"),
    tasks: figure("Tasks done", "tasksDone"),
    merged: figure("Pull requests merged", "prsMerged"),
    cost: figure("Cost", "cost"),
  }
}

export function Stat(props: Figure) {
  return (
    <span data-slot="stat" className="flex min-w-0 flex-col items-start gap-[calc(var(--ui-gutter)/2)]">
      <span data-slot="stat-label" className="ui-caption ui-leading-normal font-normal">
        {props.label}
      </span>
      <span
        data-slot="stat-value"
        className="text-(length:--ui-title) ui-leading-tight font-medium tracking-heading ui-ink-primary tabular-nums"
      >
        {props.value}
      </span>
      {props.detail ? (
        <span data-slot="stat-detail" className="text-xs font-normal text-muted-foreground tabular-nums">
          {props.detail}
        </span>
      ) : null}
    </span>
  )
}

function Trend(props: {
  current: number
  previous: number | undefined
  upIsGood: boolean
  since?: string | undefined
}) {
  if (!props.previous) return null
  const ratio = props.current / props.previous
  const percent = Math.round(Math.abs(ratio - 1) * 100)
  const since = props.since ? ` ${props.since}` : ""
  if (percent === 0) return <>No change{since}</>
  const up = ratio > 1
  return (
    <>
      <span className={up === props.upIsGood ? "text-chart-2" : "text-destructive"}>
        {up ? "↑" : "↓"} {percent >= 1000 ? `${Math.round(ratio)}×` : `${percent}%`}
      </span>
      {since}
    </>
  )
}
