import type { SessionInfo } from "@ren/client"
import { ChatChip } from "../../../../src/components/chat-chip.js"
import { fail, offline, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const chat = "ses_01M8BEHYK7K898QET03YXT23GB"
const child = "ses_01M8BEGHFMXPNV9WVR2ATM0WBQ"

export default story({
  title: "Chat chip (chat link in a message)",
  section: "Chat kit",
  description:
    "A link to another chat inside a message or a document (ChatChip): the chat's live title, with the subagent's after a chevron, and a tooltip with its status and last update. It loads the chat (and the subagent) by id; a chat that is gone or not shared falls back to the raw link.",
  source: ["packages/app/src/components/chat-chip.tsx"],
  dropped:
    "Account: the server decides what is shared; a chat the viewer cannot read is the not-found state. Quantity: one link (a message with many is the transcript's).",
  width: 560,
  controls: {
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Still loading (the link's own text)" },
      { value: "missing", label: "Not found or not shared (raw link)" },
      { value: "failed", label: "Server error (raw link)" },
      { value: "offline", label: "Offline (raw link)" },
    ]),
    state: control.state([
      { value: "rest", label: "At rest" },
      { value: "tooltip", label: "Hovered: details tooltip" },
    ]),
    status: control.select(
      "Chat status",
      [
        { value: "idle", label: "Idle" },
        { value: "busy", label: "Working" },
      ],
      "idle",
      { when: { data: ["loaded"] } },
    ),
    archived: control.boolean("Archived (muted, “Archived” in the tooltip)", false, { when: { data: ["loaded"] } }),
    subagent: control.select(
      "Subagent",
      [
        { value: "none", label: "None" },
        { value: "loaded", label: "Links to a subagent (title after a chevron)" },
        { value: "untitled", label: "Subagent with no title (“Subagent”)" },
      ],
      "none",
    ),
    link: control.select(
      "Link form",
      [
        { value: "url", label: "Full URL (raw fallback is a link)" },
        { value: "hash", label: "#chat: link (raw fallback is plain code)" },
      ],
      "url",
      { when: { data: ["missing", "failed", "offline"] } },
    ),
    title: control.text("Chat title", "Branch name slugify function with tests"),
    label: control.text("Link text in the message", "the slugify chat"),
  },
  presets: [
    { label: "Working chat, tooltip", values: { status: "busy", state: "tooltip" } },
    { label: "Archived subagent link", values: { archived: true, subagent: "loaded" } },
    { label: "Gone, tooltip", values: { data: "missing", state: "tooltip" } },
    { label: "Long title, narrow", values: { title: text.sentences, subagent: "loaded" }, width: 320 },
    { label: "Unbreakable title", values: { title: text.unbreakable }, width: 320 },
    { label: "Untitled chat", values: { title: text.empty } },
    { label: "Right-to-left title", values: { title: shape.rtl } },
  ],
  api: (ctx) => {
    const loaded = ctx.is("data", "loaded")
    const shape = (session: SessionInfo): SessionInfo =>
      session.id === child
        ? { ...session, title: ctx.is("subagent", "untitled") ? null : "Find every caller of slugify" }
        : {
            ...session,
            title: ctx.text("title") || null,
            status: ctx.get<SessionInfo["status"]>("status"),
            archivedAt: ctx.on("archived") ? session.updatedAt : null,
          }
    return {
      "GET /sessions": async (request: MockRequest) => {
        const body = await recorded<{ items: SessionInfo[] }>(`GET /sessions?${request.query.toString()}`)
        return {
          ...body,
          items: body.items.flatMap((session) =>
            session.id === chat || session.id === child ? (loaded ? [shape(session)] : []) : [session],
          ),
        }
      },
      "GET /sessions/:id": ctx.is("data", "loading")
        ? pending
        : ctx.is("data", "missing")
          ? fail("NotFoundError", "No such chat.")
          : ctx.is("data", "failed")
            ? fail(500, "Chats are unavailable.")
            : ctx.is("data", "offline")
              ? offline
              : async (request: MockRequest) =>
                  shape(await recorded<SessionInfo>(`GET /sessions/${request.params["id"] === child ? child : chat}`)),
    }
  },
  render: (ctx) => (
    <p className="text-sm leading-relaxed">
      I moved the helper out of the router, as we agreed in{" "}
      <ChatChip
        id={chat}
        child={ctx.is("subagent", "none") ? undefined : child}
        href={ctx.is("link", "hash") ? undefined : `http://localhost:5173/sessions/${chat}`}
        label={ctx.text("label")}
      />
      , and added tests for empty and non-Latin names.
    </p>
  ),
  play: async (ctx, play) => {
    if (!ctx.is("state", "tooltip")) return
    const missing = ctx.is("data", "missing", "failed", "offline")
    const target = missing ? "p .break-all" : "[data-slot=chat-mention]"
    if (missing) await play.wait(400)
    await play.hover(await play.find(target))
    await play.find("[data-slot=tooltip-content]", 3000)
  },
})
