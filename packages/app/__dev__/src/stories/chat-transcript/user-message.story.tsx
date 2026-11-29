import { useState } from "react"
import type { ChatState } from "@ren/chat"
import type { SessionMessage } from "@ren/schema/session/message"
import { CopyButton, UserMessage } from "../../../../src/features/session/user-message.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { driveLink, me, recordedAt, screenshot, screenshotUrl, spaces, teammates, user } from "./chat.js"

const typed =
  'Nice. Now make the branch name start with the task identifier when one is given (e.g. slugify("Fix login", "ENG-12") -> "eng-12-fix-login"), add two tests for it, and run them again.'

const pasted = Array.from(
  { length: 48 },
  (_unused, index) =>
    `2026-11-27T14:${String(10 + Math.floor(index / 4)).padStart(2, "0")}:0${index % 10}Z export_job tasks=6120 chunk=${index + 1} elapsed=${(index * 0.62).toFixed(2)}s ${index === 47 ? "ERROR timeout after 30000ms" : "ok"}`,
).join("\n")

const brief = `Customers on the Business plan see the CSV export of all tasks time out after 30 seconds once a workspace has more than about 5,000 tasks.

Acceptance:
- Export of 10,000 tasks finishes and downloads.
- The export streams rows instead of building the file in memory.
- A test covers 6,000 tasks.

Handoff note from Priya: Globex is waiting on this; reply on Intercom when it ships.`

const webhookRequest = `<webhook_request>
POST /webhooks/whk_01M8BCGXBEN4H78FNWFEYN3N45/github
content-type: application/json
x-github-event: issues

{"action":"opened","issue":{"number":412,"title":"CSV export times out above 5,000 tasks","user":{"login":"globex-admin"}}}
</webhook_request>`

const statuses = ["sent", "queued", "steering", "starting", "stranded", "unreachable", "unsent"] as const

const statusOf = (ctx: Ctx): ChatState.PendingStatus | undefined => {
  if (ctx.is("state", "tooltip")) return "steering"
  const found = statuses.find((each) => ctx.is("status", each))
  return found === "sent" ? undefined : found
}

const long = Array.from({ length: 7 }, () => text.sentences).join("\n\n")

const originOf = (ctx: Ctx) => {
  if (ctx.is("state", "request")) return "webhook-request"
  if (ctx.is("state", "brief")) return "task"
  return ctx.get("origin")
}

const bodyOf = (ctx: Ctx) => {
  const body = ctx.text("text")
  return ctx.is("state", "read-more", "found") ? long : body
}

function message(ctx: Ctx): SessionMessage.User {
  const body = bodyOf(ctx)
  const origin = originOf(ctx)
  const sender = ctx.is("sender", "me")
    ? { userId: me.id }
    : ctx.is("sender", "teammate")
      ? { userId: teammates[0].id }
      : { userId: "usr_01M8ZZZZZZZZZZZZZZZZZZZZZZ" }
  const attachments = ctx.get("attachments")
  const extra: Partial<SessionMessage.User> = {
    sender,
    ...(attachments === "images"
      ? {
          files: [
            { data: screenshot, mime: "image/jpeg", source: { type: "inline" as const }, name: "todos-dark.jpg" },
            { data: screenshot, mime: "image/jpeg", source: { type: "inline" as const }, name: "todos-collapsed.jpg" },
          ],
        }
      : {}),
    ...(attachments === "files"
      ? {
          files: [
            {
              data: "",
              mime: "text/csv",
              source: { type: "uri" as const, uri: "file:///export.csv" },
              name: "globex-export-sample.csv",
            },
            {
              data: "",
              mime: "application/pdf",
              source: { type: "uri" as const, uri: "file:///contract.pdf" },
              name: "Globex MSA 2026.pdf",
            },
            { data: "", mime: "application/zip", source: { type: "uri" as const, uri: "file:///logs.zip" } },
          ],
        }
      : {}),
    ...(attachments === "drive"
      ? {
          uploads: [
            { path: "planning/q1-roadmap.md", name: "q1-roadmap.md", mime: "text/markdown", size: 959 },
            { path: "metrics/weekly-growth.csv", name: "weekly-growth.csv", mime: "text/csv", size: 18342 },
            { path: "brand/launch-hero.jpg", name: "launch-hero.jpg", mime: "image/jpeg", size: 2936 },
          ],
        }
      : {}),
    ...(attachments === "quotes"
      ? {
          presentation: {
            displayText: body,
            comments: [
              {
                type: "quote" as const,
                text: "The 40-character limit covers the whole name, id included. A long title is cut short so the id always stays.",
                source: "Ren's reply",
                comment: "Make the limit apply to the title only.",
              },
            ],
          },
        }
      : {}),
    ...(origin === "schedule"
      ? {
          schedule: {
            scheduleId: "sch_01M8BCGFWD2R41CKNM08Z4ZFEW",
            name: ctx.text("source"),
            scheduledAt: "2026-11-28T09:00:00.000Z",
          },
        }
      : {}),
    ...(origin === "webhook" || origin === "webhook-request"
      ? {
          webhook: {
            webhookId: "whk_01M8BCGXBEN4H78FNWFEYN3N45",
            name: ctx.text("source"),
            requestId: "whr_01M8BCH2AJ3S5Q8Z0X1V7W4N6R",
            receivedAt: "2026-11-28T09:12:04.000Z",
          },
        }
      : {}),
    ...(origin === "channel"
      ? {
          channel: {
            provider: "slack" as const,
            place: "#support-escalations",
            sender: teammates[0].name,
            handle: "priya",
            threadUrl: "https://example.slack.com/archives/C08EXPORT/p1795680414435",
          },
        }
      : {}),
    ...(origin === "task"
      ? {
          task: {
            taskId: "tsk_01M8BCE9P8B2MGYB8YW39R1WY6",
            identifier: "ENG-412",
            title: ctx.text("source"),
            brief: ctx.on("brief") || ctx.is("state", "brief") ? brief : "",
          },
        }
      : {}),
  }
  const withPaste = attachments === "pasted" ? `${body}\n\n${pasted}` : body
  const withRequest = origin === "webhook-request" ? `${withPaste}\n\n${webhookRequest}` : withPaste
  return user("msg_216ea077e001rKXXyagVq2R2Mc", withRequest, recordedAt - 3 * 60000, extra)
}

function Shown(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const [editing, setEditing] = useState(ctx.is("state", "editing", "edited"))
  const person = ctx.is("sender", "me")
    ? me
    : ctx.is("sender", "teammate")
      ? { name: teammates[0].name, image: undefined }
      : { name: "Member", image: undefined }
  const status = statusOf(ctx)
  return (
    <div className="@container mx-auto w-full max-w-(--container-chat) p-6">
      <UserMessage
        message={message(ctx)}
        spaceId={spaces.factory}
        fold={ctx.on("fold")}
        reveal={ctx.is("state", "found")}
        person={person}
        self={ctx.is("sender", "me")}
        status={status}
        editing={editing}
        onEdit={
          ctx.on("editable") && (status === undefined || status === "queued") ? () => setEditing(true) : undefined
        }
        onRetry={() => undefined}
        onRemove={() => undefined}
        onCancel={() => setEditing(false)}
        onSave={() => setEditing(false)}
      />
    </div>
  )
}

export default story({
  title: "User message",
  section: "Chat",
  description:
    "A message a person sent, on the right of the transcript: the sender, where it came from (a schedule, a webhook, Slack, a task), its attachments and quotes, the bubble, and the time with Edit and Copy on hover. The transcript passes the message from the chat's state and its pending status from the outbox.",
  source: ["packages/app/src/features/session/user-message.tsx"],
  dropped:
    "Data: it renders the message it is given; the agent and repository mentions it reads only change how @mentions are drawn. Account: anyone in the chat sees the same message; Edit is offered by the chat (not in a subagent, not while a revert runs).",
  width: 860,
  controls: {
    origin: control.select(
      "Sent from",
      [
        { value: "typed", label: "Typed in Ren" },
        { value: "schedule", label: "A schedule" },
        { value: "webhook", label: "A webhook" },
        { value: "webhook-request", label: "A webhook, with its request" },
        { value: "channel", label: "Slack" },
        { value: "task", label: "A task assignment" },
      ],
      "typed",
    ),
    attachments: control.select(
      "Attachments",
      [
        { value: "none", label: "None" },
        { value: "images", label: "Two images" },
        { value: "files", label: "Three files" },
        { value: "drive", label: "Drive files" },
        { value: "quotes", label: "A quote with a comment" },
        { value: "pasted", label: "A pasted block (48 lines)" },
      ],
      "none",
      { group: "Content" },
    ),
    sender: control.account(
      [
        { value: "me", label: "Me" },
        { value: "teammate", label: "A teammate" },
        { value: "unknown", label: "A member who left (Member)" },
      ],
      "me",
      { label: "Sender" },
    ),
    status: control.state(
      [
        { value: "sent", label: "Sent" },
        { value: "queued", label: "Queued (waits for the turn)" },
        { value: "steering", label: "Steering (clock, tooltip)" },
        { value: "starting", label: "Starting" },
        { value: "stranded", label: "Stranded" },
        { value: "unreachable", label: "Can't reach Ren" },
        { value: "unsent", label: "Not sent: Retry and Remove" },
      ],
      "sent",
      { label: "Delivery" },
    ),
    state: control.state(
      [
        { value: "rest", label: "At rest" },
        { value: "copied", label: "Copied (a check for 2 seconds)" },
        { value: "editing", label: "Editing" },
        { value: "edited", label: "Editing, text changed" },
        { value: "read-more", label: "Long message opened (Read more)" },
        { value: "found", label: "Revealed by Find" },
        { value: "request", label: "Webhook request opened" },
        { value: "brief", label: "Task brief opened" },
        { value: "tooltip", label: "Queued tooltip" },
      ],
      "rest",
    ),
    fold: control.boolean("Fold long messages (preference)", true),
    editable: control.boolean("Chat allows Edit", true),
    brief: control.boolean("Task has a brief", true, { when: { origin: ["task"] } }),
    text: control.text("Message", typed, { multiline: true }),
    source: control.text("Schedule, webhook or task name", "Weekly growth review", {
      when: { origin: ["schedule", "webhook", "webhook-request", "task"] },
    }),
  },
  presets: [
    { label: "Tall message folds (Read more)", values: { text: long } },
    { label: "Tall message, fold off", values: { text: long, fold: false } },
    {
      label: "20 lines or more: a pasted chip",
      values: { text: Array.from({ length: 24 }, () => text.typical).join("\n") },
    },
    {
      label: "Task handoff",
      values: { origin: "task", source: "CSV export times out above 5,000 tasks", state: "brief" },
    },
    {
      label: "Webhook with request open",
      values: { origin: "webhook-request", source: "GitHub issues", state: "request" },
    },
    { label: "Unsent, teammate", values: { status: "unsent", sender: "teammate" } },
    { label: "Unbreakable, narrow", values: { text: text.unbreakable, attachments: "files" }, width: 420 },
    { label: "URL in the bubble", values: { text: text.url } },
    { label: "Long task title, narrow", values: { origin: "task", source: text.sentences }, width: 420 },
    { label: "Right-to-left", values: { text: shape.rtl, origin: "channel" } },
    { label: "Emoji only", values: { text: shape.emojiOnly } },
  ],
  api: () => ({
    "GET /drive/file": driveLink({
      "planning/q1-roadmap.md": { mime: "text/markdown", body: "# Q1 roadmap\n\n- Software Factory GA\n- Export v2" },
      "metrics/weekly-growth.csv": { mime: "text/csv", body: "week,signups,activated\n2026-11-24,412,88" },
      "brand/launch-hero.jpg": { mime: "image/jpeg", body: screenshotUrl },
    }),
  }),
  render: (ctx) => <Shown ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "copied")) {
      await play.hover("[data-turn]")
      await play.click('[data-turn] button[aria-label="Copy"]')
    }
    if (ctx.is("state", "edited"))
      await play.type(`${ctx.text("text")} Also keep the 40-character limit.`, '[aria-label="Edit message"]')
    if (ctx.is("state", "read-more")) await play.click("text=Read more")
    if (ctx.is("state", "request")) await play.click("[data-turn] button[aria-expanded=false]")
    if (ctx.is("state", "brief")) await play.click('[aria-label="Show the brief"]')
    if (ctx.is("state", "tooltip")) await play.hover("[data-turn] [data-slot=message-header] [tabindex]")
  },
})

export const Copy = story({
  title: "Copy button",
  section: "Chat",
  description:
    "The copy button under a message and under Ren's answer: it writes the text through the host's clipboard and shows a check for two seconds. A host without a clipboard gets no button.",
  source: ["packages/app/src/features/session/user-message.tsx"],
  dropped: "Data, Account, Content: it copies text it is given and shows only an icon.",
  controls: {
    state: control.state([
      { value: "idle", label: "Copy" },
      { value: "copied", label: "Copied (a check for 2 seconds)" },
    ]),
  },
  render: () => <CopyButton text={typed} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "copied")) await play.click('button[aria-label="Copy"]')
  },
})
