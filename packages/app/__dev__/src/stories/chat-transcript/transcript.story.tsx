import { Projection, TimelineDetail, type ChatState } from "@ren/chat"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { OpenPanel } from "../../../../src/features/session/open-panel.js"
import { SubagentThread } from "../../../../src/features/session/subagent-thread.js"
import { Transcript } from "../../../../src/features/session/transcript.js"
import { TurnRail } from "../../../../src/features/session/turn-rail.js"
import { useFind } from "../../../../src/features/session/use-find.js"
import { pending, recorded } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import {
  assistant,
  at,
  chats,
  detailOf,
  driveLink,
  idle,
  me,
  modelNames,
  people,
  reasoning,
  recordedAt,
  repeatTurns,
  screenshotUrl,
  teammates,
  tool,
  useChatMessages,
  user,
  viewOf,
  type ChatName,
} from "./chat.js"
import { shellNotice, stepContent, systemNotice, userShell } from "./steps-data.js"

const next = "Now open a draft pull request with the change and ask the reviewer agent to look at it."

const turnStates = [
  { value: "done", label: "Finished" },
  { value: "starting", label: "Sent, computer starting" },
  { value: "waiting", label: "Sent, waiting for Ren" },
  { value: "thinking", label: "Working: thinking" },
  { value: "running", label: "Working: running a command" },
  { value: "streaming", label: "Working: writing the answer" },
  { value: "asking", label: "Working: waiting for the person's answer" },
  {
    value: "blocking",
    label: "Working: a blocking command (Move to background)",
    note: "The Move to background button belongs to the full working line: with the Compact, Quiet or Messages only detail and Steps Panel or Chat, the compact live line replaces it and the button is not offered (see the preset).",
  },
  { value: "retrying", label: "Provider busy, retrying" },
  { value: "failed", label: "Failed: out of credits" },
  { value: "failed-idle", label: "Failed after the reply (run error)" },
  { value: "interrupted", label: "Interrupted" },
  { value: "empty-reply", label: "Ren sent an empty response" },
  { value: "compaction-queued", label: "Compaction queued" },
] as const

const extras = [
  { value: "none", label: "Nothing else" },
  { value: "model", label: "Model switched" },
  { value: "compaction", label: "Chat compacted" },
  { value: "compacting", label: "Chat compacting" },
  {
    value: "agent",
    label: "Agent switched",
    note: "With the Compact, Detailed or Quiet detail this notice joins the turn's folded steps (open Worked for); Everything shows it as its own line.",
  },
  {
    value: "system",
    label: "System notice",
    note: "With the Compact, Detailed or Quiet detail this notice joins the turn's folded steps (open Worked for); Everything shows it as its own line.",
  },
  { value: "shell-notice", label: "Background command finished" },
  { value: "user-shell", label: "A command the person ran" },
  { value: "reply", label: "Reply sent to Slack" },
  { value: "connect", label: "App connect card" },
  { value: "file", label: "A file Ren showed" },
  { value: "files", label: "Several files Ren showed" },
] as const

const live = ["thinking", "running", "streaming", "asking", "blocking", "retrying", "compaction-queued"]

function extraMessages(ctx: Ctx): ReadonlyArray<SessionMessage.Info> {
  const time = recordedAt - 6 * 60000
  const id = (suffix: string) => SessionMessage.ID.make(`msg_extra_${suffix}`)
  const asker = user("msg_extra_user", "Show me the export timing report as a chart and a page.", time - 60000)
  const showFile = (index: number, file: SessionMessage.DriveFile) =>
    tool(
      `call_show_${index}`,
      SessionMessage.showFileTool,
      { status: "completed", input: { path: file.path }, output: `Showed ${file.name}`, metadata: { file } },
      time,
    )
  if (ctx.is("also", "model"))
    return [
      {
        id: id("model"),
        type: "model-switched",
        time: { created: at(time) },
        model: { id: "openai/gpt-6", providerID: "openai", variant: "high" },
        previous: { id: "anthropic/claude-sonnet-5-5", providerID: "ren" },
      },
    ]
  if (ctx.is("also", "compaction", "compacting"))
    return [
      ctx.is("also", "compacting")
        ? {
            id: id("compaction"),
            type: "compaction",
            status: "running",
            reason: "manual",
            summary: "",
            recent: "",
            time: { created: at(time) },
          }
        : {
            id: id("compaction"),
            type: "compaction",
            status: "completed",
            reason: "auto",
            summary: "The slugify work so far.",
            recent: "",
            time: { created: at(time) },
            tokens: { input: 182000, output: 2400, reasoning: 0, cache: { read: 0, write: 0 } },
          },
    ]
  if (ctx.is("also", "agent"))
    return [
      { id: id("agent"), type: "agent-switched", time: { created: at(time) }, agent: "reviewer", previous: "ren" },
    ]
  if (ctx.is("also", "system")) return [systemNotice("msg_extra_system", time)]
  if (ctx.is("also", "shell-notice")) return [shellNotice("msg_extra_shell", time, false)]
  if (ctx.is("also", "user-shell")) return [userShell("msg_extra_ushell", time, false)]
  if (ctx.is("also", "reply"))
    return [
      user("msg_extra_user", "Reply in the thread that the fix ships today.", time - 60000, {
        channel: { provider: "slack", place: "#support-escalations", sender: teammates[0].name, handle: "priya" },
        sender: { userId: teammates[0].id },
      }),
      assistant(
        "msg_extra_a",
        [
          tool(
            "call_reply",
            "slack_reply_to_current_thread",
            {
              status: "completed",
              input: { text: "The CSV export fix ships today. Exports of 10,000 tasks finish in about 10 seconds." },
              output: JSON.stringify({ provider: "slack", place: "#support-escalations" }),
            },
            time,
          ),
        ],
        time,
      ),
    ]
  if (ctx.is("also", "connect"))
    return [
      user("msg_extra_user", "File a Linear issue for the export timeout.", time - 60000),
      assistant(
        "msg_extra_a",
        [
          tool(
            "call_connect",
            "ren_app_request_connect",
            {
              status: "completed",
              input: { app: "linear" },
              output: JSON.stringify({ appId: "app_01M8BC2CM4PV33PYPRFFCD6KHD", spaceId: chats.slugify.space }),
            },
            time,
          ),
          { type: "text", text: "Linear isn't connected in this space yet. Connect it and I'll file the issue." },
        ],
        time,
      ),
    ]
  if (ctx.is("also", "file", "files")) {
    const files: ReadonlyArray<SessionMessage.DriveFile> = [
      { path: "reports/export-timing.jpg", name: "export-timing.jpg", mime: "image/jpeg", size: 2936 },
      { path: "reports/export-timing.csv", name: "export-timing.csv", mime: "text/csv", size: 120 },
      { path: "reports/export-timing.md", name: "export-timing.md", mime: "text/markdown", size: 90 },
    ]
    const shown = ctx.is("also", "file") ? files.slice(0, 1) : files
    return [
      asker,
      assistant(
        "msg_extra_a",
        [
          ...shown.map((file, index) => showFile(index, file)),
          { type: "text", text: "Here is the chart and the data behind it." },
        ],
        time,
      ),
    ]
  }
  return []
}

function liveTurn(ctx: Ctx): ReadonlyArray<SessionMessage.Info> {
  const state = ctx.get("turn")
  const time = recordedAt - 90000
  const prompt = user("msg_live_user", ctx.text("prompt") || next, time)
  const done = (
    id: string,
    content: ReadonlyArray<SessionMessage.Content>,
    extra: Parameters<typeof assistant>[3] = {},
  ) => assistant(id, content, time + 4000, extra)
  if (state === "done") return []
  if (state === "starting" || state === "waiting") return [prompt]
  if (state === "thinking")
    return [
      prompt,
      done("msg_live_a", [reasoning("The reviewer needs the branch pushed first.", false)], { streaming: true }),
    ]
  if (state === "running" || state === "blocking")
    return [
      prompt,
      done(
        "msg_live_a",
        [
          stepContent("reasoning", 0, { running: false }),
          stepContent("shell", 1, {
            running: true,
            command: state === "blocking" ? "bun run dev --port 4321" : "git push -u origin eng-412-slugify-task-id",
          }),
        ],
        { streaming: true },
      ),
    ]
  if (state === "streaming")
    return [
      prompt,
      done(
        "msg_live_a",
        [
          stepContent("shell", 1, { running: false, command: "gh pr create --draft" }),
          {
            type: "text",
            text: ctx.text("answer") || "I opened draft pull request #1284 and asked the reviewer to look at the",
          },
        ],
        { streaming: true },
      ),
    ]
  if (state === "asking")
    return [
      prompt,
      done(
        "msg_live_a",
        [
          tool(
            "call_q",
            "question",
            { status: "running", input: { questions: [{ question: "Push to which remote?" }] } },
            time,
          ),
        ],
        { streaming: true },
      ),
    ]
  if (state === "retrying")
    return [
      prompt,
      done("msg_live_a", [], {
        streaming: true,
        retry: {
          attempt: 2,
          at: at(Date.now() + 24000),
          error: { type: "provider.rate-limit", message: "429 Too Many Requests" },
        },
      }),
    ]
  if (state === "failed")
    return [
      prompt,
      done("msg_live_a", [], {
        error: { type: "provider.billing", message: "insufficient_credits: You are out of Ren credits." },
      }),
    ]
  if (state === "failed-idle")
    return [
      prompt,
      done("msg_live_a", [{ type: "text", text: "I pushed the branch." }]),
      {
        ...idle("msg_live_idle", time + 20000, "failed"),
        error: { type: "provider.transport", message: "fetch failed: ECONNRESET" },
      },
    ]
  if (state === "interrupted")
    return [
      prompt,
      done("msg_live_a", [stepContent("shell", 1, { running: false, command: "git push -u origin eng-412" })], {
        error: { type: "aborted", message: "The person stopped the turn." },
      }),
      done("msg_live_b", [{ type: "text", text: "Stopped. The branch is pushed; the pull request is not open yet." }]),
      idle("msg_live_idle", time + 20000, "interrupted"),
    ]
  if (state === "empty-reply") return [prompt, done("msg_live_a", []), idle("msg_live_idle", time + 20000)]
  return [prompt, done("msg_live_a", [stepContent("shell", 1, { running: true })], { streaming: true })]
}

function scene(ctx: Ctx, recorded: ReadonlyArray<SessionMessage.Info>) {
  if (ctx.is("data", "empty")) return []
  const base = repeatTurns(recorded, ctx.number("turns"))
  const answer = ctx.text("answer")
  const prompt = ctx.text("prompt")
  const extended = [...base, ...extraMessages(ctx), ...liveTurn(ctx)]
  const lastUser = extended.findLast((message) => message.type === "user")?.id
  const lastAnswer = extended.findLast(
    (message) => message.type === "assistant" && message.content.some((part) => part.type === "text"),
  )?.id
  return extended.map((message) => {
    if (message.type === "user" && message.id === lastUser)
      return {
        ...message,
        ...(prompt ? { text: prompt } : {}),
        ...(ctx.is("sender", "teammate") ? { sender: { userId: teammates[1].id } } : {}),
        ...(ctx.is("sender", "gone") ? { sender: { userId: "usr_01M8ZZZZZZZZZZZZZZZZZZZZZZ" } } : {}),
      }
    if (message.type === "assistant" && message.id === lastAnswer && answer && ctx.is("turn", "done"))
      return {
        ...message,
        content: message.content.map((part) => (part.type === "text" ? { ...part, text: answer } : part)),
      }
    return message
  })
}

const statusOf = (ctx: Ctx): ChatState.PendingStatus | undefined => {
  const value = ctx.get("delivery")
  return value === "queued" || value === "steering" || value === "unsent" || value === "unreachable" ? value : undefined
}

function Thread(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const chat = chats[ctx.get<ChatName>("chat")]
  const messages = scene(ctx, useChatMessages(ctx.get<ChatName>("chat")))
  const detail = detailOf(ctx.get("detail"))
  const busy = live.includes(ctx.get("turn"))
  const projected = Projection.project({
    messages,
    busy,
    detail,
    ...(ctx.is("turn", "compaction-queued") ? { queuedCompactionIDs: ["inb_01M8BEK0COMPACT0000000001"] } : {}),
  })
  const fold = !ctx.is("steps", "all")
  const lastUser = messages.findLast((message) => message.type === "user")
  const statuses: ReadonlyMap<string, ChatState.PendingStatus> = new Map(
    lastUser && statusOf(ctx) ? [[lastUser.id, statusOf(ctx) ?? "queued"]] : [],
  )
  const loading = ctx.is("data", "opening")
  const more = ctx.is("data", "more", "history")
  const loadingHistory = ctx.is("data", "history")
  const find = useFind({ messages, rows: projected.rows, more, loadingHistory, onSearchEarlier: () => undefined })
  const noop = () => undefined
  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-background">
      <OpenPanel value={ctx.is("steps", "panel") ? noop : undefined}>
        <Transcript
          view={viewOf(chat.id)}
          files={false}
          spaceId={chat.space}
          messages={messages}
          rows={projected.rows}
          activeMessageID={projected.activeMessageID}
          busy={busy}
          working={busy && !ctx.is("turn", "asking")}
          starting={ctx.is("turn", "starting")}
          asking={ctx.is("turn", "asking")}
          simple={fold && TimelineDetail.live(detail)}
          waiting={ctx.is("turn", "starting", "waiting")}
          statuses={statuses}
          viewer={me}
          people={people}
          more={more}
          loading={loading}
          loadingHistory={loadingHistory}
          onLoadMore={noop}
          find={find}
          onOpenChild={noop}
          onEdit={noop}
          onRetry={noop}
          onRemove={noop}
          fold={fold}
          detail={detail}
          foldMessages={ctx.is("foldMessages", "on")}
          modelNames={modelNames}
          admin={ctx.is("account", "admin")}
          onTryAgain={noop}
          onContinue={noop}
          onConnected={noop}
          onChangeModel={noop}
          onStop={noop}
          background={ctx.is("turn", "blocking") ? { blocking: true, onMove: noop } : undefined}
          quote={{ working: busy, followUp: "queue", onQuote: noop, onSend: () => Promise.resolve() }}
          empty={
            ctx.is("data", "empty")
              ? "This subagent hasn’t posted anything. It may have stopped before it started."
              : undefined
          }
        />
      </OpenPanel>
      <TurnRail messages={messages} />
    </div>
  )
}

export default story({
  title: "Chat transcript",
  section: "Chat",
  description:
    "A chat's conversation: the person's messages, what Ren did (folded into Worked for, or as a live line while it works), its answers, problems, notices and files, with the turn rail on the left, Find, and the jump to the latest message. On the chat page and a task's chat sheet it renders from the chat's live state; here from recorded chats of the seeded instance (GET /sessions/:id/messages).",
  source: ["packages/app/src/features/session/transcript.tsx", "packages/app/src/features/session/turn-rail.tsx"],
  dropped:
    "A chat that fails to open is the chat page's own error (the Chat page story). Inline file chips need the chat's live workspace, so files is off. Account changes only the problem's actions (admin).",
  width: 960,
  height: 780,
  controls: {
    chat: control.select(
      "Chat",
      [
        { value: "slugify", label: "Slugify with tests (edits, commands)" },
        { value: "export", label: "Customer reply (questions, failed search)" },
        { value: "machine", label: "Workspace report (commands, table)" },
        { value: "growth", label: "Weekly growth report (markdown)" },
        { value: "launch", label: "Launch plan (long answer)" },
        { value: "status", label: "401 vs 403 (one short answer)" },
        { value: "hmac", label: "HMAC verification (code)" },
        { value: "terminal", label: "Terminal snapshot" },
      ],
      "slugify",
      { group: "Content" },
    ),
    data: control.data(
      [
        { value: "loaded", label: "Loaded" },
        { value: "opening", label: "Opening (spinner)" },
        { value: "more", label: "Earlier messages to load" },
        { value: "history", label: "Loading earlier messages" },
        { value: "empty", label: "Empty (a subagent that posted nothing)" },
      ],
      "loaded",
    ),
    turn: control.state([...turnStates], "done", { label: "Last turn" }),
    also: control.select("Also in the chat", [...extras], "none", { group: "Content" }),
    account: control.account(
      [
        { value: "admin", label: "Admin" },
        { value: "member", label: "Member" },
      ],
      "admin",
      { help: "Changes the actions under a failed turn (credits, provider access)." },
    ),
    sender: control.select(
      "Last message from",
      [
        { value: "me", label: "Me" },
        { value: "teammate", label: "A teammate" },
        { value: "gone", label: "A member who left" },
      ],
      "me",
    ),
    delivery: control.select("Last message delivery", ["sent", "queued", "steering", "unreachable", "unsent"], "sent"),
    steps: control.feature(
      "Steps (preference)",
      [
        { value: "panel", label: "Panel: Worked for opens Activity" },
        { value: "chat", label: "Chat: Worked for opens in place" },
        { value: "all", label: "All: every step in the chat" },
      ],
      "panel",
    ),
    detail: control.feature(
      "Detail (preference)",
      [
        { value: "compact", label: "Compact" },
        { value: "everything", label: "Everything" },
        { value: "detailed", label: "Detailed" },
        { value: "quiet", label: "Quiet" },
        { value: "text-only", label: "Messages only" },
      ],
      "compact",
    ),
    foldMessages: control.feature(
      "Fold long messages (preference)",
      [
        { value: "on", label: "On" },
        { value: "off", label: "Off" },
      ],
      "on",
    ),
    view: control.state(
      [
        { value: "end", label: "At the end" },
        { value: "scrolled", label: "Scrolled up (jump to latest)" },
        { value: "find", label: "Find open, with matches" },
        { value: "find-none", label: "Find open, no match" },
        { value: "rail", label: "Turn rail preview (hover a tick)" },
      ],
      "end",
      { label: "View" },
    ),
    turns: control.quantity("Times the chat repeats", 1, [1, 3, 12]),
    prompt: control.text("Last message", "", { multiline: true, help: "Empty: the recorded message." }),
    answer: control.text("Last answer", "", { multiline: true, help: "Empty: the recorded answer." }),
  },
  presets: [
    { label: "Working, every step shown", values: { turn: "running", steps: "all", detail: "everything" } },
    { label: "Member out of credits", values: { turn: "failed", account: "member" } },
    { label: "Blocking command, every step", values: { turn: "blocking", steps: "all" } },
    { label: "Notices on their own lines", values: { also: "system", detail: "everything" } },
    { label: "Long chat, scrolled up", values: { turns: 12, view: "scrolled" } },
    { label: "Twelve turns, rail preview", values: { turns: 12, view: "rail" } },
    { label: "Unbreakable message and answer", values: { prompt: text.unbreakable, answer: text.url }, width: 420 },
    { label: "Long answer, narrow", values: { chat: "launch" }, width: 420 },
    { label: "Right-to-left", values: { prompt: shape.rtl, answer: shape.mixed } },
  ],
  storage: (ctx) => ({
    "chat.steps.v1": ctx.get("steps"),
    "chat.timeline-detail.v1": detailOf(ctx.get("detail")),
    "chat.fold-messages.v1": ctx.is("foldMessages", "on"),
  }),
  api: () => ({
    "POST /sessions/:id/chat": { status: "stopped" },
    "GET /sessions/:id/messages": { items: [], cursor: {} },
    "GET /apps/github": () => recorded("GET /apps/app_01M8BC2C8JCC6XMGDGC41MSMGV"),
    "GET /drive/file": driveLink({
      "reports/export-timing.jpg": { mime: "image/jpeg", body: screenshotUrl },
      "reports/export-timing.csv": {
        mime: "text/csv",
        body: "tasks,before,after\n1000,4.1,1.2\n5000,29.8,4.9\n10000,timeout,9.6",
      },
      "reports/export-timing.md": {
        mime: "text/markdown",
        body: "# Export timing\n\nStreaming cut a 10,000-task export from a timeout to 9.6s.",
      },
    }),
  }),
  render: (ctx) => <Thread ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("view", "end") && !ctx.is("data", "more", "history")) return
    const viewport = await play.find("[data-slot=message-scroller-viewport]")
    await play.wait(300)
    if (ctx.is("view", "scrolled") || ctx.is("data", "more", "history")) {
      viewport.scrollTop = 0
      viewport.dispatchEvent(new Event("scroll"))
      await play.wait(300)
      return
    }
    if (ctx.is("view", "rail")) {
      const ticks = [...document.querySelectorAll<HTMLElement>("[data-turn-tick]")]
      const tick = ticks.at(Math.floor(ticks.length / 2))
      if (tick) await play.hover(tick)
      tick?.focus()
      return
    }
    viewport.focus()
    await play.press("Control+f")
    await play.wait(150)
    await play.type(ctx.is("view", "find") ? "slugify" : "no chat says this", "[data-slot=input-group] input")
  },
})

export const Subagent = story({
  title: "Subagent thread",
  section: "Chat",
  description:
    "A subagent's own chat, opened from its step in the Activity panel: the same transcript, read from the subagent's session in the parent chat's live state, with no composer and no Activity links of its own.",
  source: ["packages/app/src/features/session/subagent-thread.tsx"],
  dropped:
    "The subagent's messages come from the chat's live brain, which the workbench does not have: the thread shows its opening spinner, then the empty line a silent subagent leaves.",
  width: 520,
  height: 640,
  controls: {
    data: control.data(
      [
        { value: "empty", label: "Posted nothing" },
        { value: "opening", label: "Opening" },
      ],
      "empty",
    ),
  },
  api: (ctx) => ({
    "POST /sessions/:id/chat": ctx.is("data", "opening") ? pending : { status: "stopped" },
    "GET /sessions/:id/messages": { items: [], cursor: {} },
  }),
  render: () => (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <SubagentThread
        root={Session.ID.make(chats.slugify.id)}
        child={Session.ID.make("ses_01M8BEHZ00000000000REVIEW01")}
        onOpenChild={() => undefined}
      />
    </div>
  ),
})
