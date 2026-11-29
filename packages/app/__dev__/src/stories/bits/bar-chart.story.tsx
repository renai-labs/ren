import { Card } from "@ren/ui/card"
import { formatCount, formatUsd } from "@ren/ui/format"
import { formatShortDate } from "@ren/ui/time"
import { BarChart, ChartLegend, type Bar } from "../../../../src/components/bar-chart.js"
import { Insights } from "../../../../src/lib/insights.js"
import { useRecorded } from "../../kit/data.js"
import { control, story, type Ctx } from "../../kit/story.js"

interface Row {
  key: string | null
  cost: { models: number; compute: number; tools: number }
  tasksDone: number
}

const recordedKey =
  "GET /insights?from=2026-10-29T18%3A30%3A00.000Z&groupBy=day&limit=50&orderBy=cost&timezone=Asia%2FKolkata&to=2026-11-28T18%3A30%3A00.000Z"

const spend = [
  { label: "Models", fill: "fill-spend-models", swatch: "bg-spend-models" },
  { label: "Compute", fill: "fill-spend-compute", swatch: "bg-spend-compute" },
  { label: "Tool calls", fill: "fill-spend-tools", swatch: "bg-spend-tools" },
]

const done = [{ label: "Tasks done", fill: "fill-chart-2", swatch: "bg-chart-2" }]

const money = (value: number) => formatUsd(Insights.dollars(value))
const tasks = (value: number) => `${formatCount(value)} ${value === 1 ? "task" : "tasks"}`

const end = Date.parse("2026-11-27T18:30:00.000Z")
const day = 86_400_000

function busy(count: number, weekly: boolean, spike: boolean): Row[] {
  return Array.from({ length: count }, (_unused, index) => {
    const wave = 1 + Math.sin(index / 2.3) * 0.45 + ((index * 7) % 5) / 10
    const weekend = !weekly && index % 7 >= 5 ? 0.35 : 1
    const scale = (weekly ? 6 : 1) * weekend * wave * (spike && index === Math.floor(count / 2) ? 18 : 1)
    return {
      key: new Date(end - (count - 1 - index) * day * (weekly ? 7 : 1)).toISOString(),
      cost: {
        models: Math.round(scale * 9_400_000),
        compute: Math.round(scale * 2_100_000),
        tools: Math.round(scale * 640_000),
      },
      tasksDone: Math.round(scale * 6),
    }
  })
}

function Chart(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const recorded = useRecorded<{ rows: Row[] }>(recordedKey).rows
  const weekly = ctx.is("bucket", "week")
  const count = ctx.number("count")
  const data = ctx.get("data")
  const cost = ctx.is("metric", "cost")
  const rows: Row[] =
    data === "recorded"
      ? recorded.slice(-count)
      : data === "zero"
        ? busy(count, weekly, false).map((row) => ({ ...row, cost: { models: 0, compute: 0, tools: 0 }, tasksDone: 0 }))
        : busy(count, weekly, data === "spike")
  const bars: ReadonlyArray<Bar> = rows.map((row, index) => ({
    key: row.key ?? String(index),
    label: `${weekly ? "Week of " : ""}${formatShortDate(row.key ?? "")}`,
    values: cost ? [row.cost.models, row.cost.compute, row.cost.tools] : [row.tasksDone],
    partial: index === rows.length - 1,
  }))
  const totals = cost
    ? [0, 1, 2].map((part) => money(bars.reduce((sum, bar) => sum + (bar.values[part] ?? 0), 0)))
    : undefined
  const title = cost ? (weekly ? "Cost per week" : "Cost per day") : `Tasks done per ${weekly ? "week" : "day"}`
  return (
    <Card className="gap-4 px-5 py-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <h2 className="text-sm font-medium">{title}</h2>
        {cost && ctx.on("legend") ? <ChartLegend series={spend} totals={totals} /> : null}
      </div>
      <BarChart label={title} series={cost ? spend : done} bars={bars} format={cost ? money : tasks} />
    </Card>
  )
}

export default story({
  title: "Bar chart and legend",
  section: "Data display",
  description:
    "The stacked column chart of the usage page (cost per day or week, split into models, compute and tool calls, with ChartLegend and its totals) and of a space's overview (tasks done, one series): BarChart, one focusable bar per day or week with its figures in a tooltip. Rows come from the insights request.",
  source: ["packages/app/src/components/bar-chart.tsx"],
  dropped:
    "Account: the chart reads no role. Loading: the callers draw placeholder bars under a skeleton, so they never show. Failed data: the usage card replaces the chart with its own message (Usage page story). Content: labels are dates and the caller's series names. More than 30 bars: the longest period (90 days) is drawn by week.",
  width: 720,
  controls: {
    metric: control.select(
      "Chart",
      [
        { value: "cost", label: "Cost (usage page, three series)" },
        { value: "tasks", label: "Tasks done (space overview, one series)" },
      ],
      "cost",
    ),
    data: control.data([
      { value: "busy", label: "A busy period" },
      { value: "recorded", label: "Recorded (seeded instance: three days of compute)" },
      {
        value: "zero",
        label: "Nothing spent (all zero)",
        note: "With no spend the scale tops out at one micro-dollar, so the axis reads $0.00 three times.",
      },
      { value: "spike", label: "One day far above the rest" },
    ]),
    state: control.state([
      { value: "rest", label: "At rest" },
      { value: "hover", label: "Hovered bar: tooltip" },
      { value: "keyboard", label: "Keyboard: focus moved with the arrow keys" },
    ]),
    bucket: control.select("Bucket", ["day", "week"], "day"),
    legend: control.boolean("Legend with totals", true, { when: { metric: ["cost"] } }),
    count: control.quantity("Bars", 30, [1, 7, 13, 30]),
  },
  presets: [
    { label: "Space overview, a week", values: { metric: "tasks", count: 7 } },
    { label: "Weekly, a quarter", values: { bucket: "week", count: 13 } },
    { label: "A month of days, narrow", values: { count: 30 }, width: 360 },
    { label: "Tasks axis (“10 tasks”)", values: { metric: "tasks", data: "spike", count: 7 } },
    { label: "Legend wraps, narrow", values: { count: 7 }, width: 360 },
  ],
  render: (ctx) => <Chart ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "rest")) return
    const bars = await play.find("[data-slot=bar-chart-bar]")
    if (ctx.is("state", "hover")) {
      const all = document.querySelectorAll<HTMLElement>("[data-slot=bar-chart-bar]")
      await play.hover(all[Math.max(0, all.length - 3)] ?? bars)
      await play.find("[data-slot=tooltip-content]", 3000)
      return
    }
    const last = [...document.querySelectorAll<HTMLElement>("[data-slot=bar-chart-bar]")].at(-1) ?? bars
    await play.focus(last)
    await play.press("ArrowLeft")
    await play.press("ArrowLeft")
  },
})
