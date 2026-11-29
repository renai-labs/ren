import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { Schema } from "effect"
import { ShellDetail, WorkProvider, WorkSections } from "../../../../src/features/session/activity-work.js"
import { pending } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { assistant, at, detailOf, recordedAt, tool, user } from "./chat.js"

const root = "ses_01M8BEHYK7K898QET03YXT23GB"

const encodePage = Schema.encodeSync(SessionMessage.Page)

const subagentTasks = [
  { description: "Review the slugify change", agent: "reviewer" },
  { description: "Plan the export fix", agent: "planner" },
  { description: "Find every caller of slugify", agent: "general" },
  { description: "Draft the reply to Globex", agent: "writer" },
]

const commands = [
  { command: "bun run dev --port 4321", exit: 0, state: "completed", timeout: false },
  { command: "bun test --watch", exit: 1, state: "error", timeout: false },
  { command: "tail -f logs/export-job.log", exit: undefined, state: "cancelled", timeout: false },
  { command: "docker compose up worker", exit: undefined, state: undefined, timeout: true },
]

const agentStatus = ["running", "completed", "failed", "denied"] as const

function messagesOf(ctx: Ctx): ReadonlyArray<SessionMessage.Info> {
  const start = recordedAt - 15 * 60000
  const agents = Array.from({ length: ctx.number("subagents") }, (_unused, index) => {
    const task = subagentTasks[index % subagentTasks.length]!
    const status = agentStatus[index % agentStatus.length]!
    const input = {
      description: index === 0 && ctx.text("task") ? ctx.text("task") : task.description,
      subagent_type: task.agent,
    }
    const metadata = { sessionID: `ses_01M8BEHZ000000000000AGENT${index}` }
    const time = start + 60000 + index * 45000
    if (status === "running") return tool(`call_agent_${index}`, "task", { status: "running", input, metadata }, time)
    if (status === "completed")
      return tool(
        `call_agent_${index}`,
        "task",
        { status: "completed", input, output: "No blocking issues.", metadata },
        time,
      )
    return tool(
      `call_agent_${index}`,
      "task",
      {
        status: "error",
        input,
        error:
          status === "denied"
            ? "Permission denied: the person did not allow reviewer to run."
            : "The subagent stopped: the model returned an empty response.",
        metadata,
      },
      time,
    )
  })
  const shells = Array.from({ length: ctx.number("shells") }, (_unused, index) => {
    const run = commands[index % commands.length]!
    const command = index === 0 && ctx.text("command") ? ctx.text("command") : run.command
    return {
      tool: tool(
        `call_shell_${index}`,
        "shell",
        {
          status: "completed",
          input: { command },
          output: "Started in the background.",
          metadata: { status: "running", shellID: `sh_01M8BEJ0DEVSERVER0000000${index}` },
        },
        start + 120000 + index * 30000,
      ),
      notice: {
        id: SessionMessage.ID.make(`msg_work_notice_${index}`),
        type: "synthetic" as const,
        time: { created: at(start + 300000 + index * 61000) },
        description: command,
        text: `<shell id="sh_${index}">\n${run.exit === 1 ? "error: 1 test failed" : "done"}\n</shell>`,
        metadata: {
          source: "shell",
          shellID: `sh_01M8BEJ0DEVSERVER0000000${index}`,
          ...(run.exit === undefined ? {} : { exit: run.exit }),
          ...(run.state ? { state: run.state } : {}),
          ...(run.timeout ? { timeout: true } : {}),
        },
      },
    }
  })
  return [
    user("msg_work_user", "Fix the CSV export and get a review before you open the pull request.", start),
    assistant("msg_work_a1", [...agents, ...shells.map((shell) => shell.tool)], start + 30000, {
      streaming: agents.length > 0,
    }),
    ...shells.map((shell) => shell.notice),
  ]
}

export default story({
  title: "Background work",
  section: "Chat",
  description:
    "The Subagents and Background commands sections at the end of the Activity panel: every subagent and background command of the chat, running first, each with its time, a stop button while it runs, and Stop all behind a confirmation. Runs come from the chat's live state (useWork): subagents from their task steps, finished commands from the notice each one leaves.",
  source: ["packages/app/src/features/session/activity-work.tsx"],
  dropped:
    "A command still running in the background and a subagent that needs input both come from the chat's live brain, which the workbench does not have; the rows show the finished frames. Account: anyone in the chat may stop a run.",
  width: 420,
  height: 640,
  controls: {
    subagents: control.quantity("Subagents (running, done, failed, denied in turn)", 4, [0, 1, 4, 12]),
    shells: control.quantity("Background commands (exit 0, exit 1, stopped, timed out)", 4, [0, 1, 4, 12]),
    detail: control.select(
      "Detail (preference)",
      [
        { value: "compact", label: "Compact: both sections" },
        { value: "quiet", label: "Quiet: commands hidden" },
        { value: "text-only", label: "Messages only: both hidden, nothing here" },
      ],
      "compact",
    ),
    state: control.state(
      [
        { value: "rest", label: "Open" },
        { value: "collapsed", label: "Subagents collapsed" },
        { value: "confirm", label: "Stop all subagents? (confirmation)" },
        { value: "stopping", label: "Stopping a subagent" },
        { value: "stop-failed", label: "Stop failed (toast)" },
      ],
      "rest",
    ),
    task: control.text("First subagent's task", subagentTasks[0]?.description ?? ""),
    command: control.text("First command", commands[0]?.command ?? ""),
  },
  presets: [
    { label: "Twelve of each", values: { subagents: 12, shells: 12 } },
    { label: "Long task and command", values: { task: text.sentences, command: text.url } },
    { label: "Unbreakable", values: { task: text.unbreakable, command: text.unbreakable } },
    { label: "Right-to-left", values: { task: shape.rtl } },
  ],
  storage: (ctx) => ({ "chat.timeline-detail.v1": detailOf(ctx.get("detail")) }),
  api: (ctx) => {
    const asked = { count: 0 }
    return {
      "POST /sessions/:id/chat": () => {
        asked.count += 1
        if (!ctx.is("state", "stopping")) return { status: "stopped" }
        return asked.count === 1 ? { status: "starting", phase: "Starting the brain" } : pending
      },
      "GET /sessions/:id/messages": encodePage({ items: messagesOf(ctx).toReversed(), cursor: {} }),
    }
  },
  render: () => (
    <WorkProvider
      root={Session.ID.make(root)}
      tools={undefined}
      onOpenAgent={() => undefined}
      onOpenShell={() => undefined}
    >
      {() => <WorkSections />}
    </WorkProvider>
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "rest")) return
    await play.find('section[aria-label="Subagents"]')
    if (ctx.is("state", "collapsed"))
      await play.click('section[aria-label="Subagents"] [data-slot=collapsible-trigger]')
    if (ctx.is("state", "confirm")) await play.click("text=Stop all")
    if (ctx.is("state", "stopping", "stop-failed"))
      await play.click('section[aria-label="Subagents"] button[aria-label^="Stop "]')
  },
})

const reports = {
  ok: {
    ended: "Exited",
    failed: false,
    output: "  VITE v7.1.2  ready in 412 ms\n  ➜  Local:   http://localhost:4321/",
  },
  failed: { ended: "Exited with code 1", failed: true, output: "error: Port 4321 is already in use" },
  empty: { ended: "Exited", failed: false, output: "" },
} as const

export const Detail = story({
  title: "Background command detail",
  section: "Chat",
  description:
    "One background command opened in the Activity panel: the command, how it ended (or that it runs), and its output. A notice in the chat passes its saved report; a live command reads its state and output from the chat's brain.",
  source: ["packages/app/src/features/session/activity-work.tsx"],
  dropped:
    "Live output streams from the chat's brain, which the workbench does not have: the live option shows a command that is still starting.",
  width: 420,
  controls: {
    source: control.select(
      "From",
      [
        { value: "ok", label: "A notice: exited 0" },
        { value: "failed", label: "A notice: exited 1" },
        { value: "empty", label: "A notice: no output" },
        { value: "live", label: "Live: still running" },
        { value: "gone", label: "Live: the brain lost it (Stopped)" },
      ],
      "ok",
    ),
    command: control.text("Command", "bun run dev --port 4321"),
    output: control.text("Output", "", { multiline: true, help: "Empty: the recorded output." }),
  },
  presets: [
    {
      label: "Long output",
      values: {
        output: Array.from({ length: 80 }, (_unused, index) => `line ${index + 1}: ${text.typical}`).join("\n"),
      },
    },
    { label: "Unbreakable", values: { command: text.url, output: text.unbreakable }, width: 320 },
  ],
  api: (ctx) => ({
    "POST /sessions/:id/chat": ctx.is("source", "live") ? pending : { status: "stopped" },
    "GET /sessions/:id/messages": { items: [], cursor: {} },
  }),
  render: (ctx) => {
    const report = ctx.is("source", "live", "gone") ? undefined : reports[ctx.get<keyof typeof reports>("source")]
    return (
      <ShellDetail
        root={Session.ID.make(root)}
        shell={{ id: "sh_01M8BEJ0DEVSERVER00000000", sessionID: root, command: ctx.text("command") }}
        report={
          report && {
            id: "sh_01M8BEJ0DEVSERVER00000000",
            command: ctx.text("command"),
            ended: report.ended,
            failed: report.failed,
            output: ctx.text("output") || report.output,
          }
        }
      />
    )
  },
})
