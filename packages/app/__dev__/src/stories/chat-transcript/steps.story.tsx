import type { SessionMessage } from "@ren/schema/session/message"
import { TimelineText } from "@ren/chat"
import { OpenPanel } from "../../../../src/features/session/open-panel.js"
import {
  ShellNoticeStep,
  SmoothMarkdown,
  StepRuns,
  Steps,
  StepsProvider,
} from "../../../../src/features/session/steps.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { assistant, chats, detailOf, idle, recordedAt, useChatMessages, user, viewOf } from "./chat.js"
import {
  kindLabels,
  kinds,
  quietChat,
  shellNotice,
  stepContent,
  stepsOf,
  systemNotice,
  userShell,
} from "./steps-data.js"

const root = chats.slugify.id

const recordedTurns = {
  slugify: { chat: "slugify", turn: 1 },
  export: { chat: "export", turn: 0 },
  machine: { chat: "machine", turn: 0 },
} as const

function turnOf(messages: ReadonlyArray<SessionMessage.Info>, index: number) {
  const starts = messages.flatMap((message, at) => (message.type === "user" ? [at] : []))
  return messages.slice(starts[index] ?? 0, starts[index + 1])
}

function built(ctx: Ctx): ReadonlyArray<SessionMessage.Info> {
  const running = ctx.on("running")
  if (ctx.is("scenario", "user-shell")) return [userShell("msg_steps_shell", recordedAt - 60000, running)]
  const count = ctx.number("count")
  const chosen = kinds.find((kind) => ctx.is("kind", kind)) ?? "shell"
  const list = ctx.is("scenario", "every") ? kinds.filter((kind) => kind !== chosen).concat(chosen) : []
  const repeated = Array.from({ length: count }, () => chosen)
  const steps = ctx.is("scenario", "every") ? list : repeated
  const content = steps.map((kind, index) =>
    stepContent(kind, index, {
      running: running && index === steps.length - 1,
      command: ctx.text("command") || undefined,
      output: ctx.text("output") || undefined,
    }),
  )
  const start = recordedAt - 180000
  const notices: ReadonlyArray<SessionMessage.Info> = ctx.is("notice", "finished")
    ? [shellNotice("msg_steps_notice", start + 60000, false)]
    : ctx.is("notice", "failed")
      ? [shellNotice("msg_steps_notice", start + 60000, true)]
      : ctx.is("notice", "system")
        ? [systemNotice("msg_steps_notice", start + 60000)]
        : []
  return [
    user("msg_steps_user", "Add the task identifier to slugify and run the tests again.", start),
    assistant("msg_steps_a1", content, start + 2000, { streaming: running }),
    ...notices,
    ...(running
      ? []
      : [
          assistant("msg_steps_a2", [{ type: "text", text: "All 7 tests pass." }], start + 70000),
          idle("msg_steps_idle", start + 80000),
        ]),
  ]
}

function Turn(props: { ctx: Ctx; messages: ReadonlyArray<SessionMessage.Info> }) {
  const ctx = props.ctx
  const detail = detailOf(ctx.get("detail"))
  const block = stepsOf(props.messages, { busy: ctx.on("running"), detail })
  const userMessage = props.messages.find((message) => message.type === "user")
  const assistants = props.messages.filter((message) => message.type === "assistant")
  const millis = TimelineText.turnDuration(userMessage?.type === "user" ? userMessage : undefined, assistants)
  const workedFor = millis === undefined ? undefined : TimelineText.duration(millis)
  const opens = ctx.is("mode", "opens")
  if (!block) return <p className="text-sm text-muted-foreground">This detail level hides every step of the turn.</p>
  return (
    <OpenPanel value={opens || ctx.on("panel") ? () => undefined : undefined}>
      <StepsProvider view={viewOf(root)} detail={detail} files={false} onOpenChild={() => undefined}>
        {ctx.is("mode", "expanded") ? (
          <div className="flex flex-col gap-3">
            <StepRuns steps={block.steps} />
          </div>
        ) : (
          <Steps steps={block.steps} workedFor={workedFor} onOpen={opens ? () => undefined : undefined} />
        )}
      </StepsProvider>
    </OpenPanel>
  )
}

function Built(props: { ctx: Ctx }) {
  return <Turn ctx={props.ctx} messages={built(props.ctx)} />
}

function Recorded(props: { ctx: Ctx; name: keyof typeof recordedTurns }) {
  const chosen = recordedTurns[props.name]
  return <Turn ctx={props.ctx} messages={turnOf(useChatMessages(chosen.chat), chosen.turn)} />
}

export default story({
  title: "Steps",
  section: "Chat",
  description:
    "What Ren did in a turn, between the person's message and Ren's answer: folded into one 'Worked for' line that opens to every step, or listed in full when the Steps preference is 'All'. Each step is a trace line (a command, a file read, an edit with its diff, a subagent, a search) that opens to its output. The transcript groups the turn's rows from the chat's messages (TranscriptBlocks).",
  source: ["packages/app/src/features/session/steps.tsx"],
  dropped:
    "Account: steps look the same to everyone. Data: steps come from the turn's messages, never from a request of their own; a live background command streams its output from the chat's brain, which the workbench has no brain for (its row shows the saved output).",
  width: 760,
  controls: {
    mode: control.select(
      "Steps preference",
      [
        { value: "folded", label: "Chat: folded into Worked for" },
        { value: "opens", label: "Panel: Worked for opens Activity" },
        { value: "expanded", label: "All: every step in the chat" },
      ],
      "folded",
    ),
    scenario: control.data(
      [
        { value: "every", label: "Every kind of step" },
        { value: "one", label: "One kind, repeated" },
        { value: "user-shell", label: "A command the person ran (!git status)" },
        { value: "slugify", label: "Recorded: write, edit and test" },
        { value: "export", label: "Recorded: question and failed search" },
        { value: "machine", label: "Recorded: three commands with text between" },
      ],
      "every",
      { label: "Turn" },
    ),
    kind: control.select(
      "Step kind",
      kinds.map((kind) => ({ value: kind, label: kindLabels[kind] })),
      "shell",
      {
        when: { scenario: ["every", "one"] },
        help: "With every kind, this one goes last (and runs when Running is on).",
      },
    ),
    running: control.boolean("Last step still running", false, { when: { scenario: ["every", "one", "user-shell"] } }),
    notice: control.select(
      "Notice in the turn",
      [
        { value: "none", label: "None" },
        { value: "finished", label: "Background command finished" },
        { value: "failed", label: "Background command failed" },
        { value: "system", label: "System notice" },
      ],
      "none",
      { when: { scenario: ["every", "one"] } },
    ),
    detail: control.select(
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
    panel: control.boolean("Activity panel open-able", true, {
      help: "Off: no workspace panel (a task's chat sheet). Edits lose Open in Changes; background commands show inline.",
    }),
    state: control.state(
      [
        { value: "closed", label: "Closed" },
        { value: "open", label: "Worked for opened" },
        { value: "step", label: "Worked for and the last step opened" },
      ],
      "closed",
    ),
    count: control.quantity("Steps of that kind", 3, [1, 3, 12, 60], { when: { scenario: ["one"] } }),
    command: control.text("Command", "bun test 2>&1", { when: { kind: ["shell"] } }),
    output: control.text("Command output", "", {
      multiline: true,
      when: { kind: ["shell"] },
      help: "Empty: the recorded test run.",
    }),
  },
  presets: [
    { label: "Everything, all open", values: { mode: "expanded", detail: "everything" } },
    { label: "Running command", values: { scenario: "one", kind: "shell", count: 1, running: true, state: "open" } },
    { label: "Failed command opened", values: { scenario: "one", kind: "shell-failed", count: 1, state: "step" } },
    { label: "Edit diff opened", values: { scenario: "one", kind: "edit", count: 1, state: "step" } },
    {
      label: "Long command, narrow",
      values: { scenario: "one", kind: "shell", count: 1, command: text.url, output: text.paragraph, state: "step" },
      width: 380,
    },
    {
      label: "Unbreakable output",
      values: { scenario: "one", kind: "shell", count: 1, output: text.unbreakable.repeat(4), state: "step" },
      width: 380,
    },
    {
      label: "Right-to-left output",
      values: { scenario: "one", kind: "shell", count: 1, output: shape.rtl, state: "step" },
    },
    { label: "60 commands", values: { scenario: "one", kind: "shell", count: 60, state: "open" } },
  ],
  api: () => quietChat,
  render: (ctx) => {
    if (ctx.is("scenario", "slugify", "export", "machine"))
      return <Recorded ctx={ctx} name={ctx.get<keyof typeof recordedTurns>("scenario")} />
    return <Built ctx={ctx} />
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    if (!ctx.is("mode", "expanded") && !ctx.is("mode", "opens"))
      await play.click("[data-slot=trace-collapsible-trigger]")
    if (!ctx.is("state", "step")) return
    await play.wait(150)
    const triggers = [
      ...document.querySelectorAll<HTMLElement>("[data-slot=trace-collapsible-trigger][aria-expanded=false]"),
    ]
    const last = triggers.at(-1)
    if (last) await play.click(last)
  },
})

export const Notice = story({
  title: "Background command notice",
  section: "Chat",
  description:
    "The line Ren adds when a background command it started ends: which command, how it ended, and its last output. With the Activity panel it is a link that opens the command there; without, it opens in place. The transcript draws it from a synthetic message whose source is shell.",
  source: ["packages/app/src/features/session/steps.tsx"],
  dropped: "Data and Account: it renders the message it is given.",
  width: 720,
  controls: {
    ended: control.select(
      "Ended",
      [
        { value: "ok", label: "Exited 0" },
        { value: "failed", label: "Exited 1" },
      ],
      "ok",
    ),
    panel: control.boolean("Opens in Activity (Panel preference)", true),
    state: control.state(
      [
        { value: "closed", label: "Closed" },
        { value: "open", label: "Output open (no panel)" },
      ],
      "closed",
      { when: { panel: [false] } },
    ),
    command: control.text("Command", "bun run dev --port 4321"),
  },
  presets: [{ label: "Long command, narrow", values: { command: text.url, panel: false, state: "open" }, width: 360 }],
  render: (ctx) => {
    const message = shellNotice("msg_notice_shell", recordedAt - 30000, ctx.is("ended", "failed"))
    return (
      <OpenPanel value={ctx.on("panel") ? () => undefined : undefined}>
        <ShellNoticeStep message={{ ...message, description: ctx.text("command") }} />
      </OpenPanel>
    )
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "open") && !ctx.on("panel")) await play.click("[data-slot=trace-collapsible-trigger]")
  },
})

const fallback = "All 7 tests pass: the 5 from before and 2 new ones."

export const Answer = story({
  title: "Streaming answer text",
  section: "Chat",
  description:
    "Ren's answer as it streams in: the markdown renderer fed through a smoothing hook so words arrive at an even pace, with workspace images and file paths turned into chips once the turn ends (SmoothMarkdown, used by the answer and by the text between steps).",
  source: ["packages/app/src/features/session/steps.tsx"],
  dropped:
    "Account: the same for everyone. File chips need a live workspace (the chat's brain), which the workbench does not have: paths stay code.",
  width: 760,
  controls: {
    streaming: control.boolean("Streaming", false),
    body: control.text(
      "Answer",
      'All 7 tests pass: the 5 from before and 2 new ones.\n\n```\n 7 pass\n 0 fail\n```\n\n**Changes**\n- **Signature:** it is now `slugify(title, taskId?, maxLength = 40)`.\n- **Task id:** `slugify("Fix login", "ENG-12")` returns `"eng-12-fix-login"`.\n\n| Case | Result |\n|---|---|\n| No id | same as before |\n| Long title | id kept, title cut |',
      {
        multiline: true,
        help: "Empty: the first line. An empty answer never reaches this part; the transcript says Ren sent an empty response.",
      },
    ),
  },
  presets: [
    { label: "Unbreakable", values: { body: text.unbreakable }, width: 360 },
    { label: "URL", values: { body: text.url }, width: 360 },
    { label: "Right-to-left", values: { body: shape.rtl } },
  ],
  api: () => quietChat,
  render: (ctx) => (
    <SmoothMarkdown
      text={ctx.text("body") || fallback}
      streaming={ctx.on("streaming")}
      root={viewOf(root).root}
      files={false}
      className="text-base leading-[1.7]"
    />
  ),
})
