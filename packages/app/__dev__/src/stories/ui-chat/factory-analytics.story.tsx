import { FactoryAnalytics } from "@ren/ui/factory-analytics"
import {
  addDays,
  buildAnalytics,
  simulate,
  startOfDay,
  type Analytics,
  type DailyStat,
  type FactoryWorld,
} from "@ren/ui/factory-model"
import { text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const zero = (day: DailyStat): DailyStat => ({
  ...day,
  prs: 0,
  tickets: 0,
  qaPasses: 0,
  cost: { plan: 0, build: 0, review: 0, qa: 0, monitoring: 0 },
  tokens: { plan: 0, build: 0, review: 0, qa: 0, monitoring: 0 },
  runs: { plan: 0, build: 0, review: 0, qa: 0, monitoring: 0 },
  stageMs: { plan: 0, build: 0, review: 0, qa: 0, human: 0 },
  incidents: 0,
  recoverMs: 0,
})

const cache = new Map<string, { world: FactoryWorld; analytics: Analytics }>()

function dataOf(kind: string) {
  const found = cache.get(kind)
  if (found) return found
  const now = Date.now()
  const world = simulate(now)
  const analytics = buildAnalytics(world)
  const start = kind === "recent" ? addDays(startOfDay(now), -21) : kind === "empty" ? startOfDay(now) : undefined
  const made =
    start === undefined
      ? { world, analytics }
      : {
          world:
            kind === "empty"
              ? { ...world, startedWorkingAt: start, tasks: [], events: [], timelines: [] }
              : { ...world, startedWorkingAt: start },
          analytics: {
            ...analytics,
            startedWorkingAt: start,
            days: analytics.days.map((day) => (kind === "empty" || day.day < start ? zero(day) : day)),
          },
        }
  cache.set(kind, made)
  return made
}

const periods = {
  today: "Today",
  week: "This week",
  month: "This month",
  quarter: "Last 3 months",
  year: "This year",
  all: "All time",
} as const

function retitled(world: FactoryWorld, title: string): FactoryWorld {
  if (!title) return world
  return {
    ...world,
    tasks: world.tasks.map((task) => ({ ...task, title })),
    timelines: world.timelines.map((timeline) => ({ ...timeline, task: { ...timeline.task, title } })),
  }
}

function Dashboard(props: { ctx: Ctx }) {
  const data = dataOf(props.ctx.get("data"))
  return (
    <div className="flex flex-col" style={{ height: 760 }}>
      <FactoryAnalytics world={retitled(data.world, props.ctx.text("title"))} analytics={data.analytics} />
    </div>
  )
}

export default story({
  title: "Factory analytics",
  section: "Spaces",
  description:
    "The Software Factory space's dashboard: a sentence of what Ren shipped, triaged, QA'd and spent in a period you pick, a year of merged pull requests as a contribution grid with a tooltip per day, what needs you, and the time, cost, tokens and runs per stage. The space's factory view feeds it from the space's tasks and the insights API; this story uses the simulated world the app falls back to.",
  source: ["packages/ui/src/components/factory-analytics.tsx"],
  dropped:
    "Account: the dashboard reads no role. Loading is the factory view's (a Loading frame around it). The Needs you list shows at most 3 items, so its scrolling and fade (above 6) cannot be reached. The compact (phone) layout follows the window width (useIsMobile), not the container, so the workbench's width cannot show it.",
  width: 1200,
  controls: {
    data: control.data(
      [
        { value: "year", label: "A year of work (simulated)" },
        { value: "recent", label: "Started three weeks ago" },
        { value: "empty", label: "Nothing yet (started today)" },
      ],
      "year",
    ),
    period: control.select(
      "Period",
      Object.entries(periods).map(([value, label]) => ({ value, label })),
      "week",
    ),
    tab: control.select("Breakdown tab", ["Time", "Cost", "Tokens", "Runs"], "Time"),
    title: control.text("Every task's title", "", {
      help: "Empty: the simulated titles. Needs you names tasks by title where they have no Linear or Sentry ref.",
    }),
    state: control.state(
      [
        { value: "rest", label: "At rest" },
        { value: "menu", label: "Period menu open" },
        { value: "cell", label: "A day's tooltip on the grid" },
        { value: "early", label: "Tooltip on a day before Ren started" },
      ],
      "rest",
    ),
  },
  presets: [
    {
      label: "Narrow desktop, a day's tooltip",
      values: { state: "cell" },
      width: 800,
      note: "Above 768px of window the whole dashboard scales down to fit (zoom) instead of reflowing.",
    },
    { label: "All time, cost", values: { period: "all", tab: "Cost" } },
    {
      label: "Long task title",
      values: { title: text.sentences },
      note: "The detail wraps; every Needs you row takes the tallest row's height (equal rows), and the dashboard scales down to keep its height.",
    },
    {
      label: "Unbreakable task title",
      values: { title: text.unbreakable },
    },
    { label: "New factory, today", values: { data: "empty", period: "today" } },
  ],
  render: (ctx) => <Dashboard key={`${ctx.get("data")}:${ctx.text("title")}`} ctx={ctx} />,
  play: async (ctx, play) => {
    const period = ctx.get<keyof typeof periods>("period")
    const trigger = () => play.find("[aria-haspopup=menu], button[aria-haspopup]")
    if (period !== "week") {
      await play.click(await trigger())
      await play.click(`text=${periods[period]}`)
    }
    if (!ctx.is("tab", "Time")) await play.click(`[role=tab]:nth-child(${["Time", "Cost", "Tokens", "Runs"].indexOf(ctx.get("tab")) + 1})`)
    if (ctx.is("state", "menu")) {
      await play.click(await trigger())
      return
    }
    if (ctx.is("state", "cell", "early")) {
      const grid = await play.find('svg[role=img][aria-label^="Pull requests"]')
      const box = grid.getBoundingClientRect()
      const scale = box.width / Number(grid.getAttribute("viewBox")?.split(" ")[2] ?? box.width)
      const column = ctx.is("state", "early") ? 2 : 40
      const x = box.left + (7 + column * ((1040 - 14) / 51)) * scale
      const y = box.top + (17 + 3 * ((127.9 - 10) / 6)) * scale
      grid.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: x, clientY: y, pointerType: "mouse" }))
      await play.wait(200)
    }
  },
})
