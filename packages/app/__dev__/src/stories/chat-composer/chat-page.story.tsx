import type { SessionInfo } from "@ren/client"
import { fail, offline, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { chats, type ChatName } from "../chat-transcript/chat.js"
import { holdToast } from "../tasks/task-shape.js"
import { typeInComposer } from "./composer-shape.js"

const missing = "ses_01M8ZZZZZZZZZZZZZZZZZZZZZZ"
const subagent = "ses_01M8BEJ0SUBAGENT0000000001"

const chatOf = (ctx: Ctx) => (ctx.is("data", "notFound") ? missing : chats[ctx.get<ChatName>("chat")].id)

const routeOf = (ctx: Ctx) => `/sessions/${chatOf(ctx)}${ctx.is("view", "subagent") ? `?child=${subagent}` : ""}`

const access = (ctx: Ctx) => {
  if (ctx.is("data", "connecting")) return pending
  if (ctx.is("data", "offline")) return offline
  if (ctx.is("data", "failed")) return { status: "failed", reason: ctx.text("reason") }
  return { status: "stopped" }
}

export default story({
  title: "Chat page",
  section: "Chat",
  description:
    "A chat at /sessions/:sessionId: the header bar (space › title, ⋯ actions, context usage, panel toggle), the transcript, the composer, and the workspace panel on the right. The title and space come from GET /sessions/:id, the saved history from GET /sessions/:id/messages, and whether the brain runs from POST /sessions/:id/chat; in the workbench the brain never answers ready, so the chat shows its saved history with the composer's Retry.",
  source: [
    "packages/app/src/routes/_authed/_shell/sessions/$sessionId/index.tsx",
    "packages/app/src/features/session/chat-page.tsx",
  ],
  dropped:
    "A ready brain (live streaming, the dock's activity pill, to-dos, requests, the Undone alert and a running custom agent's badge): the brain's Chat API is fetched outside the mock platform, so it cannot be mocked here; those parts have their own stories (Chat transcript, Background activity pill, To-dos, Chat requests). “Ren couldn’t open this chat”: the session atom swallows load errors, so no request can reach it. Account: the page reads no role; renaming follows the chat's capabilities, which come from the live brain. SessionThread (the same thread without the header) is in the Task chat thread story.",
  controls: {
    chat: control.select(
      "Chat",
      [
        { value: "slugify", label: "Slugify with tests (Software Factory)" },
        { value: "export", label: "Customer reply (Support)" },
        { value: "status", label: "401 vs 403 (Support)" },
        { value: "growth", label: "Weekly growth (Growth)" },
        { value: "terminal", label: "Terminal (General)" },
      ],
      "slugify",
      { group: "Content" },
    ),
    data: control.data(
      [
        { value: "stopped", label: "Saved history (brain stopped)" },
        { value: "failed", label: "Brain failed to start (Details, Retry)" },
        { value: "connecting", label: "Connecting to the brain (history waits)" },
        { value: "opening", label: "History loading" },
        {
          value: "historyFailed",
          label: "History fails to load",
          note: "No error state: the transcript spinner stays forever.",
        },
        {
          value: "offline",
          label: "Offline",
          note: "No offline state: the transcript spinner and the send spinner stay forever.",
        },
        {
          value: "notFound",
          label: "Chat not found",
          note: "No not-found state: the header says Chat › New chat and the transcript spinner stays forever.",
        },
      ],
      "stopped",
    ),
    view: control.select(
      "View",
      [
        { value: "chat", label: "The chat" },
        {
          value: "subagent",
          label: "A subagent (?child=): breadcrumb, no composer",
          note: "A subagent's messages come only from the live brain, so here its transcript stays on the spinner.",
        },
      ],
      "chat",
    ),
    panel: control.select(
      "Workspace panel",
      [
        { value: "closed", label: "Closed" },
        { value: "open", label: "Open" },
        { value: "maximized", label: "Maximized" },
      ],
      "closed",
      { group: "Preferences" },
    ),
    width: control.select(
      "Panel width",
      [
        { value: "default", label: "Default (40%, at most 640px)" },
        { value: "320", label: "Narrowest (320px)" },
        { value: "900", label: "Wide (900px, chat keeps 512px)" },
      ],
      "default",
      { group: "Preferences", when: { panel: ["open"] } },
    ),
    state: control.state(
      [
        { value: "rest", label: "At rest" },
        { value: "actions", label: "Chat actions menu open" },
        { value: "renaming", label: "Renaming the title" },
        {
          value: "context",
          label: "Context usage open",
          note: "The ring shows once the saved history has loaded and reported its tokens; under a busy sweep it can come late.",
        },
        { value: "typed", label: "Typed a message (status line hides)" },
        { value: "copied", label: "Link copied (toast)" },
      ],
      "rest",
    ),
    title: control.text("Chat title", ""),
    reason: control.text(
      "Startup error",
      "machine: image pull failed: registry.example.com/ren/brain:2026.11.27 not found (manifest unknown)",
      { when: { data: ["failed"] } },
    ),
  },
  presets: [
    { label: "Panel open", values: { panel: "open" } },
    { label: "Panel maximized", values: { panel: "maximized" } },
    { label: "Long title", values: { title: text.sentences } },
    { label: "Unbreakable title, narrow", values: { title: text.unbreakable }, width: 760 },
    { label: "Right-to-left title", values: { title: shape.rtl } },
    { label: "Phone width", values: {}, width: 390 },
  ],
  route: routeOf,
  storage: (ctx) => ({
    "chat.workspace.v1": [
      {
        id: chatOf(ctx),
        state: {
          open: !ctx.is("panel", "closed"),
          maximized: ctx.is("panel", "maximized"),
          panel: { tabs: [], expanded: [] },
        },
      },
    ],
    "chat.panel-width.v1": ctx.is("width", "default") ? null : Number(ctx.get("width")),
  }),
  api: (ctx) => ({
    [`GET /sessions/${missing}/messages`]: () => fail("NotFoundError", "No such chat."),
    [`POST /sessions/${missing}/chat`]: () => fail("NotFoundError", "No such chat."),
    [`GET /sessions/${missing}`]: () => fail("NotFoundError", "No such chat."),
    [`GET /sessions/${subagent}/messages`]: { items: [], cursor: {} },
    [`GET /sessions/${subagent}`]: () => fail("NotFoundError", "No such chat."),
    "POST /sessions/:id/chat": access(ctx),
    "GET /sessions/:id/usage": { total: 1_842_300, models: 1_610_000, tools: 232_300, currency: "usd", source: "billed" },
    "GET /sessions/:id/messages": ctx.is("data", "opening")
      ? pending
      : ctx.is("data", "historyFailed")
        ? () => fail(500, "Messages are unavailable right now.")
        : (request: MockRequest) => recorded(`GET /sessions/${request.params["id"]}/messages?limit=200`),
    "GET /sessions/:id": async (request: MockRequest) => {
      const body = await recorded<SessionInfo>(`GET /sessions/${request.params["id"]}`)
      return ctx.text("title") ? { ...body, title: ctx.text("title") } : body
    },
  }),
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "rest") return
    if (state === "context") {
      const ring = await play.find("[data-chat-part=context]", 20_000).catch(() => undefined)
      if (ring) await play.click(ring)
      return
    }
    if (state === "typed") {
      if (ctx.is("view", "subagent")) return
      await typeInComposer(play, "Retry with the staging image")
      return
    }
    await play.click(await play.find('[aria-label="Chat actions"]', 20_000))
    if (state === "actions") return
    await play.find("[role=menu]")
    await play.wait(300)
    if (state === "renaming") {
      if (ctx.is("view", "subagent")) return
      await play.click("text=Rename chat")
      return
    }
    await play.click("text=Copy link")
    await holdToast(play)
  },
})
