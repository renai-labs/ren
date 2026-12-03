import type { SessionInfo, SessionPage, SpaceInfo, TaskInfo, TaskPage } from "@ren/client"
import { ChatReact } from "@ren/chat/react"
import { Row } from "../../../../src/components/page.js"
import { OverviewActivity } from "../../../../src/features/spaces/overview-activity.js"
import { OverviewSummary } from "../../../../src/features/spaces/overview-summary.js"
import { FactoryDashboard } from "../../../../src/features/spaces/factory-view.js"
import { DoneRow, OverviewRecent } from "../../../../src/features/spaces/overview-recent.js"
import { OverviewRows } from "../../../../src/features/spaces/overview-rows.js"
import { ChatRow, OverviewAttention, SeeAll, TaskRow } from "../../../../src/features/spaces/overview-attention.js"
import { ChatState } from "../../../../src/features/spaces/space-inbox.js"
import { Insights } from "../../../../src/lib/insights.js"
import { insightsRow } from "../../kit/insights.js"
import { fail, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { paged } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { useRecorded } from "../../kit/data.js"
import { fakeId, ids } from "../spaces-core/shape.js"

const spaceId = ids.engineering,
  at = `/spaces/${spaceId}/overview`,
  section = "Spaces",
  src = "packages/app/src/features/spaces/"
const base = { section, at, width: 830 } as const
const period = control.select("Period", ["7d", "30d", "90d"]),
  data = control.data(["loaded", "empty", "loading", "failed"]),
  trend = control.select("Previous period", ["lower", "higher", "equal", "zero", "missing", "loading", "failed"])
const group = control.select("Attention source", ["mixed", "reviews", "failed-runs", "chats"]),
  title = control.text("Task title", "Review release notes"),
  reason = control.text("Review reason", "Confirm the rollout window."),
  chat = control.text("Chat title", "Release checklist")
const taskKey = "GET /tasks?includeDone=true&page=1&pageSize=100",
  chatKey = `GET /sessions?createdBy=${ids.me}&origin=chat&page=1&pageSize=30`
const time = (days: number) => new Date(Date.now() - days * 86400000).toISOString()
function tasks(ctx: Ctx, item: TaskInfo, completed: boolean, direct = false) {
  const count = completed ? ctx.number("recent") : ctx.is("group", "chats") ? 0 : ctx.number("waiting")
  return Array.from({ length: direct ? 1 : count }, (_, i): TaskInfo => {
    const needsReview = !ctx.is("group", "failed-runs") && (!ctx.is("group", "mixed") || i % 2 === 0)
    return {
      ...item,
      id: fakeId("tsk", (completed ? 1000 : 100) + i),
      number: i + 101,
      identifier: `ENG-${i + 101}`,
      spaceId,
      title: (ctx.text("title") || "Review release notes") + (i ? ` ${i + 1}` : ""),
      status: completed ? "done" : "in_progress",
      updatedAt: time(completed && ctx.is("age", "old") ? 150 : i / 24),
      humanReview: !completed && needsReview,
      humanReviewReason: needsReview ? ctx.text("reason") || null : null,
      session: !completed && !needsReview ? { id: ids.chat, state: "failed" } : null,
      links:
        completed && ctx.on("linked")
          ? [{ id: fakeId("tlk", i), kind: "github_pr", url: "https://example.com/pull/42" }]
          : [],
    }
  })
}
function api(ctx: Ctx) {
  return {
    "GET /insights": (r: MockRequest) => {
      if (ctx.is("data", "loading")) return pending
      if (ctx.is("data", "failed")) return fail(500)
      if (ctx.is("data", "empty")) return { rows: [] }
      const bucket = r.query.get("groupBy")
      const start = Date.parse(r.query.get("from") ?? time(7)),
        end = Date.parse(r.query.get("to") ?? time(0))
      if (bucket === "none") {
        const previous = end <= Date.now()
        if (previous && ctx.is("trend", "loading")) return pending
        if (previous && ctx.is("trend", "failed")) return fail(500)
        if (previous && ctx.is("trend", "missing")) return { rows: [] }
        const value = previous
          ? ctx.is("trend", "zero")
            ? 0
            : ctx.is("trend", "equal")
              ? 4
              : ctx.is("trend", "higher")
                ? 8
                : 2
          : 4
        return { rows: [insightsRow(value)] }
      }
      const step = 86400000 * (bucket === "week" ? 7 : 1)
      return {
        rows: Array.from({ length: Math.ceil((end - start) / step) }, (_, i) =>
          insightsRow(
            ctx.is("series", "zero") ? 0 : ctx.is("series", "spike") ? (i === 1 ? 1000 : 1) : 1 + (i % 5),
            new Date(start + i * step).toISOString(),
          ),
        ),
      }
    },
    "GET /tasks": async (r: MockRequest) => {
      if (ctx.is("data", "loading")) return pending
      if (ctx.is("data", "failed") || ctx.is("requests", "tasks-failed")) return fail(500)
      const page = await recorded<TaskPage>(taskKey)
      const item = page.items[0]!
      return paged(r, page, ctx.is("data", "empty") ? [] : [...tasks(ctx, item, false), ...tasks(ctx, item, true)])
    },
    "GET /sessions?status=busy": async (r: MockRequest) => {
      if (ctx.is("data", "loading")) return pending
      if (ctx.is("data", "failed") || ctx.is("requests", "chats-failed")) return fail(500)
      const page = await recorded<SessionPage>(chatKey)
      return paged(
        r,
        page,
        ctx.is("data", "empty") || ctx.is("group", "reviews", "failed-runs")
          ? []
          : Array.from({ length: ctx.number("chats") }, (_, i): SessionInfo => ({
              ...page.items[0]!,
              spaceId,
              id: fakeId("ses", i),
              status: "busy",
              title: ctx.text("chat") ? `${ctx.text("chat")}${i ? ` ${i + 1}` : ""}` : null,
              updatedAt: time(i / 24),
            })),
      )
    },
  }
}
const props = (ctx: Ctx) => ({ spaceId, period: ctx.get<Insights.Period>("period") })
export const summary = story({
  ...base,
  title: "Space overview summary",
  source: [src + "overview-summary.tsx"],
  controls: { period, data, trend },
  api,
  render: (ctx) => <OverviewSummary {...props(ctx)} />,
})
export const activity = story({
  ...base,
  title: "Space overview activity",
  source: [src + "overview-activity.tsx"],
  controls: {
    period,
    data,
    series: control.select("Tasks per bucket", ["typical", "zero", "spike"]),
    focus: control.boolean("Focus latest bucket", false, { when: { data: ["loaded"] } }),
  },
  api,
  render: (ctx) => <OverviewActivity {...props(ctx)} />,
  play: async (ctx, play) => {
    if (ctx.on("focus") && ctx.is("data", "loaded")) await play.focus('[data-slot="bar-chart"] button[tabindex="0"]')
  },
})
const recentControls = {
  period,
  data,
  title,
  recent: control.quantity("Finished tasks", 4, [0, 1, 5, 9]),
  linked: control.boolean("Has a pull request", true),
  age: control.select("Completion date", ["this-period", "old"]),
}
export const recent = story({
  ...base,
  title: "Recently finished tasks",
  source: [src + "overview-recent.tsx"],
  controls: recentControls,
  api,
  render: (ctx) => <OverviewRecent {...props(ctx)} />,
})
const attentionControls = {
  data,
  group,
  title,
  reason,
  chat,
  waiting: control.quantity("Tasks", 3, [0, 1, 6, 8]),
  chats: control.quantity("Busy chats", 2, [0, 1, 6, 8]),
  requests: control.select("Request outcome", ["both-ok", "tasks-failed", "chats-failed"], "both-ok", {
    when: { data: ["loaded"] },
  }),
}
export const attention = story({
  ...base,
  title: "Space overview · Needs you",
  source: [src + "overview-attention.tsx"],
  controls: attentionControls,
  api,
  render: () => <OverviewAttention spaceId={spaceId} />,
})
export const rows = story({
  ...base,
  title: "Space overview rows",
  source: [src + "overview-rows.tsx"],
  controls: {
    count: control.quantity("Rows", 3, [0, 1, 6]),
    title,
    empty: control.text("Empty message", "Nothing needs you right now."),
  },
  render: (ctx) => (
    <OverviewRows empty={ctx.text("empty")}>
      {Array.from({ length: ctx.number("count") }, (_, i) => (
        <Row key={i} title={`${ctx.text("title")} ${i + 1}`} description={`ENG-${101 + i}`} />
      ))}
    </OverviewRows>
  ),
})
function State({ ctx }: { ctx: Ctx }) {
  const atoms = ChatReact.useAtoms()
  const sample = useRecorded<SessionPage>(chatKey).items[0]!
  return (
    <ChatReact.Provider
      atoms={{
        ...atoms,
        attention: {
          ...atoms.attention,
          read: () => (ctx.is("state", "fallback") ? undefined : ctx.get<"asking" | "running" | "idle">("state")),
        },
      }}
    >
      <ChatState chat={{ ...sample, status: ctx.on("busy") ? "busy" : "idle" }} />
    </ChatReact.Provider>
  )
}
function SingleTask({ ctx, done }: { ctx: Ctx; done: boolean }) {
  const first = useRecorded<TaskPage>(taskKey).items[0]!
  const task = tasks(ctx, first, done, true)[0]!
  return done ? <DoneRow task={task} spaceId={spaceId} now={Date.now()} /> : <TaskRow spaceId={spaceId} task={task} />
}
export const taskRow = story({
  ...base,
  title: "Overview task needing attention",
  source: [src + "overview-attention.tsx"],
  controls: { group: control.select("Attention", ["reviews", "failed-runs"]), title, reason },
  render: (ctx) => <SingleTask ctx={ctx} done={false} />,
})
export const doneRow = story({
  ...base,
  title: "Recently finished task row",
  source: [src + "overview-recent.tsx"],
  controls: { title, linked: control.boolean("Has a pull request", true), age: recentControls.age },
  render: (ctx) => <SingleTask ctx={ctx} done />,
})
function BusyRow({ ctx }: { ctx: Ctx }) {
  const sample = useRecorded<SessionPage>(chatKey).items[0]!
  return (
    <ChatRow
      chat={{
        ...sample,
        title: ctx.text("chat") || null,
        status: ctx.on("busy") ? "busy" : "idle",
        updatedAt: time(ctx.number("age")),
      }}
      now={Date.now()}
    />
  )
}
export const chatRow = story({
  ...base,
  title: "Overview chat row",
  source: [src + "overview-attention.tsx"],
  controls: { chat, busy: control.boolean("Busy", true), age: control.number("Days ago", 1, { min: 0, max: 365 }) },
  render: (ctx) => <BusyRow ctx={ctx} />,
})
export const allLink = story({
  ...base,
  title: "Overview attention link",
  width: "hug",
  source: [src + "overview-attention.tsx"],
  controls: { tasks: control.quantity("Tasks", 7, [0, 6, 7]), chats: control.quantity("Chats", 2, [0, 1, 7]) },
  render: (ctx) => (
    <SeeAll spaceId={spaceId} total={ctx.number("tasks") + ctx.number("chats")} tasks={ctx.number("tasks")} />
  ),
})
function Factory() {
  const space = useRecorded<SpaceInfo>(`GET /spaces/${ids.factory}`)
  return <FactoryDashboard space={space} />
}
export const factory = story({
  ...base,
  title: "Space overview · Factory dashboard",
  width: 1120,
  height: 850,
  at: `/spaces/${ids.factory}/overview`,
  source: [src + "factory-view.tsx"],
  controls: { data, title, recent: recentControls.recent, waiting: attentionControls.waiting },
  api,
  render: () => <Factory />,
})
export const chatState = story({
  ...base,
  width: "hug",
  title: "Space chat status",
  source: [src + "space-inbox.tsx"],
  controls: {
    state: control.state(["asking", "running", "idle", "fallback"]),
    busy: control.boolean("Busy session", true, { when: { state: ["fallback"] } }),
  },
  render: (ctx) => <State ctx={ctx} />,
})
export default story({
  section,
  title: "Space overview page",
  source: [src + "space-overview.tsx", "packages/app/src/routes/_authed/_shell/spaces/$spaceId/overview.tsx"],
  route: (ctx) => at + `?period=${ctx.get("period")}`,
  controls: { ...recentControls, ...attentionControls, trend, menu: control.boolean("Open period menu") },
  api: (ctx) => ({
    ...api(ctx),
    [`GET /spaces/${spaceId}`]: async () => {
      const space = await recorded<SpaceInfo>(`GET /spaces/${spaceId}`)
      return { ...space, factory: { ...space.factory, agents: [] } }
    },
    "GET /spaces": async () => {
      const page = await recorded<{ items: SpaceInfo[]; page: number; pageSize: number; total: number }>(
        "GET /spaces?page=1&pageSize=100",
      )
      return {
        ...page,
        items: page.items.map((s) => (s.id === spaceId ? { ...s, factory: { ...s.factory, agents: [] } } : s)),
      }
    },
  }),
  play: async (ctx, play) => {
    if (ctx.on("menu")) await play.click('[aria-label="Period"]')
  },
})
