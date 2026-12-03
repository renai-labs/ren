import { useState } from "react"
import type { SessionPage, SpaceInfo } from "@ren/client"
import { InboxPanes } from "../../../../src/features/spaces/inbox-panes.js"
import { SpaceInbox } from "../../../../src/features/spaces/space-inbox.js"
import { SpaceFactory, type FactoryView } from "../../../../src/features/spaces/space-factory.js"
import { RunSheet } from "../../../../src/routes/_authed/_shell/automations/-run-sheet.js"
import { fail, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { many, paged } from "../../kit/samples.js"
import { ids, fakeId } from "../spaces-core/shape.js"
const section = "Spaces",
  at = `/spaces/${ids.engineering}`,
  src = "packages/app/src/features/spaces/",
  route = "packages/app/src/routes/_authed/_shell/spaces/$spaceId/"
const unavailable = fakeId("ses", 99)
const scopeControls = {
  data: control.data(["loaded", "empty", "loading", "failed"]),
  state: control.state(["list", "selected", "missing", "forbidden", "reader-loading"]),
  mine: control.boolean("Only my chats"),
  title: control.text("Chat title", "Release checklist"),
  count: control.quantity("Chats", 4, [0, 1, 4, 35]),
}
function threadApi(ctx: Ctx) {
  return {
    [`GET /sessions/${unavailable}`]: ctx.is("state", "reader-loading")
      ? pending
      : fail(ctx.is("state", "forbidden") ? "ForbiddenError" : "NotFoundError"),
    [`POST /sessions/${unavailable}/chat`]: fail("NotFoundError"),
    [`GET /sessions/${unavailable}/messages`]: fail("NotFoundError"),
    "POST /sessions/:id/chat": ctx.is("state", "opening") ? pending : { status: "stopped" },
    "GET /sessions/:id/messages": ctx.is("state", "opening")
      ? pending
      : (req: MockRequest) => recorded(`GET /sessions/${req.params.id}/messages?limit=200`),
  }
}
function inboxApi(ctx: Ctx) {
  return {
    ...threadApi(ctx),
    "GET /sessions": async (req: MockRequest) => {
      if (ctx.is("data", "loading")) return pending
      if (ctx.is("data", "failed")) return fail(500)
      const page = await recorded<SessionPage>(`GET /sessions?createdBy=${ids.me}&origin=chat&page=1&pageSize=30`)
      const seed = { ...page.items[0]!, id: ids.chat, spaceId: ids.engineering, title: ctx.text("title") || null }
      const items = many([seed], ctx.is("data", "empty") ? 0 : ctx.number("count"))
        .map((item, i) => ({
          ...item,
          createdBy: i % 2 ? ids.priya : ids.me,
          title: i ? `${ctx.text("title")} ${i + 1}` : seed.title,
        }))
        .filter((item) => !req.query.has("createdBy") || item.createdBy === ids.me)
      return paged(req, page, items)
    },
  }
}
const selected = (ctx: Ctx) =>
  ctx.is("state", "selected") ? ids.chat : ctx.is("state", "list") ? undefined : unavailable
function Panes({ ctx, shell }: { ctx: Ctx; shell: boolean }) {
  const [mine, setMine] = useState(ctx.on("mine"))
  const [session, setSession] = useState<string | undefined>(selected(ctx))
  const props = { mine, onMineChange: setMine, session, onSessionChange: setSession }
  return (
    <div className="flex h-full min-h-0 flex-col">
      {shell ? (
        <SpaceInbox {...props} />
      ) : (
        <InboxPanes {...props} agentName={(id) => (id ? "Review agent" : "Ren")} agentIcon={() => null} />
      )}
    </div>
  )
}
const inbox = {
  section,
  at,
  width: 1040,
  height: 680,
  controls: scopeControls,
  api: inboxApi,
  presets: [
    { label: "Narrow reader", values: { state: "missing" }, width: 420 },
    { label: "Next page", values: { count: 35 } },
  ],
} as const
export const panes = story({
  ...inbox,
  title: "Space inbox panes",
  source: [src + "inbox-panes.tsx"],
  render: (ctx) => <Panes ctx={ctx} shell={false} />,
})
export const inboxTab = story({
  ...inbox,
  title: "Space inbox",
  source: [src + "space-inbox.tsx"],
  render: (ctx) => <Panes ctx={ctx} shell />,
})
export const inboxPage = story({
  ...inbox,
  title: "Space inbox page",
  width: 1440,
  source: [route + "index.tsx"],
  route: (ctx) => {
    const q = new URLSearchParams()
    if (ctx.on("mine")) q.set("chats", "mine")
    const id = selected(ctx)
    if (id) q.set("session", id)
    return at + "?" + q
  },
})
const factoryAt = `/spaces/${ids.factory}/factory`
const factoryControls = {
  view: control.select("View", ["flow", "spec"]),
  access: control.account(["editor", "read-only"]),
  data: control.data(["loaded", "empty", "loading", "failed"]),
  state: control.state(["view", "dirty", "invalid", "saving", "save-failed", "saved"], "view", {
    when: { view: ["spec"], access: ["editor"], data: ["loaded", "empty"] },
  }),
}
function factoryApi(ctx: Ctx) {
  const changed: Partial<SpaceInfo> = {}
  const space = async () => {
    const s = await recorded<SpaceInfo>(`GET /spaces/${ids.factory}`)
    return {
      ...s,
      canUpdate: ctx.is("access", "editor"),
      ...(ctx.is("data", "empty") ? { factory: { agents: [], maxHandoffs: 10 } } : {}),
      ...changed,
    }
  }
  return {
    [`GET /spaces/${ids.factory}`]: space,
    "GET /spaces": async () => {
      const p = await recorded<{ items: SpaceInfo[]; page: number; pageSize: number; total: number }>(
        "GET /spaces?page=1&pageSize=100",
      )
      const s = await space()
      return { ...p, items: p.items.map((v) => (v.id === s.id ? s : v)) }
    },
    ...(ctx.is("data", "loading", "failed") ? { "GET /agents": ctx.is("data", "loading") ? pending : fail(500) } : {}),
    [`PATCH /spaces/${ids.factory}`]: (req: MockRequest) => {
      if (ctx.is("state", "saving")) return pending
      if (ctx.is("state", "save-failed")) return fail("ForbiddenError")
      if (req.body && typeof req.body === "object" && "factory" in req.body)
        changed.factory = req.body.factory as SpaceInfo["factory"]
      return space()
    },
  }
}
const factory = { section, at: factoryAt, width: 960, height: 700, controls: factoryControls, api: factoryApi }
function Editor({ ctx }: { ctx: Ctx }) {
  const [view, set] = useState(ctx.get<FactoryView>("view"))
  return <SpaceFactory view={view} onView={set} />
}
const specDraft = async (ctx: Ctx, play: import("../../kit/play.js").Play) => {
  if (
    ctx.is("state", "view") ||
    !ctx.is("view", "spec") ||
    !ctx.is("access", "editor") ||
    ctx.is("data", "failed", "loading")
  )
    return
  const input = await play.find('textarea[aria-label="Factory spec"]')
  if (!(input instanceof HTMLTextAreaElement)) throw new Error("No spec editor")
  await play.type(
    ctx.is("state", "invalid") ? "agents: [" : input.value.replace(/maxHandoffs: \d+/, "maxHandoffs: 19"),
    input,
  )
  if (ctx.is("state", "saving", "saved", "save-failed")) await play.press("Control+Enter")
}
export const factoryTab = story({
  ...factory,
  title: "Space factory",
  source: [src + "space-factory.tsx"],
  render: (ctx) => <Editor ctx={ctx} />,
  play: specDraft,
})
export const factoryPage = story({
  ...factory,
  title: "Space factory page",
  width: 1440,
  source: [route + "factory.tsx"],
  route: (ctx) => factoryAt + "?view=" + ctx.get("view"),
  play: specDraft,
})
function Sheet({ ctx }: { ctx: Ctx }) {
  const [open, set] = useState(!ctx.is("state", "closed"))
  return (
    <RunSheet
      session={open ? (ctx.is("state", "missing") ? unavailable : ids.chat) : undefined}
      onClose={() => set(false)}
    />
  )
}
export const runSheet = story({
  title: "Automation run sheet",
  section: "Automations",
  at: "/automations",
  overlay: true,
  source: ["packages/app/src/routes/_authed/_shell/automations/-run-sheet.tsx"],
  controls: { state: control.state(["open", "opening", "closed", "missing"]) },
  api: threadApi,
  render: (ctx) => <Sheet ctx={ctx} />,
})
