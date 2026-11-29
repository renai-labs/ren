import { useRef } from "react"
import type { Family } from "@ren/chat"
import { Session } from "@ren/schema/session"
import { ActivityPill, type ActivityAlign } from "../../../../src/features/session/activity-pill.js"
import { pending } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { chats } from "./chat.js"

const root = Session.ID.make(chats.slugify.id)

const agents = [
  { label: "Review the slugify change", agent: "reviewer" },
  { label: "Plan the export fix", agent: "planner" },
  { label: "Find every caller of slugify", agent: "general" },
]

const commands = [
  "bun run dev --port 4321",
  "bun test --watch",
  "tail -f logs/export-job.log",
  "docker compose up worker",
]

function itemsOf(ctx: Ctx): ReadonlyArray<Family.Activity> {
  const now = Date.now()
  const subagents = Array.from({ length: ctx.number("subagents") }, (_unused, index): Family.Activity => {
    const agent = agents[index % agents.length]!
    return {
      key: `subagent-${index}`,
      type: "subagent",
      label: index === 0 && ctx.text("agentTask") ? ctx.text("agentTask") : agent.label,
      agent: agent.agent,
      started: now - (95 + index * 41) * 1000,
      sessionID: `ses_01M8BEHZ000000000000AGENT${index}`,
      id: `ses_01M8BEHZ000000000000AGENT${index}`,
      blocking: false,
    }
  })
  const shells = Array.from({ length: ctx.number("shells") }, (_unused, index): Family.Activity => ({
    key: `shell-${index}`,
    type: "shell",
    label: index === 0 && ctx.text("command") ? ctx.text("command") : (commands[index % commands.length] ?? ""),
    started: now - (12 + index * 230) * 1000,
    sessionID: root,
    id: `sh_01M8BEJ0DEVSERVER0000000${index}`,
    blocking: index === 0 && ctx.on("blocking"),
  }))
  return [...subagents, ...shells]
}

function Pill(props: { ctx: Ctx }) {
  const composer = useRef<HTMLDivElement>(null)
  return (
    <div ref={composer} className="flex flex-col gap-2">
      <ActivityPill
        root={root}
        items={itemsOf(props.ctx)}
        align={props.ctx.get<ActivityAlign>("align")}
        composer={composer}
        onOpenChild={() => undefined}
      />
      <div className="h-24 rounded-2xl border bg-card" />
    </div>
  )
}

export default story({
  title: "Background activity pill",
  section: "Chat",
  description:
    "The pill above the composer that counts subagents and background commands still running, and the menu it opens: each run with its time, a stop button on hover, and a command's live output. Its runs come from the chat's live activity (Family.activity); output streams from the chat's brain.",
  source: ["packages/app/src/features/session/activity-pill.tsx"],
  dropped:
    "Data: the pill hides itself when nothing runs. A command's output streams from the chat's brain, which the workbench does not have, so the output view shows its running and ended frames without text. Account: anyone in the chat can stop a run.",
  width: 720,
  controls: {
    subagents: control.quantity("Subagents", 2, [0, 1, 2, 3]),
    shells: control.quantity("Background commands", 1, [0, 1, 3, 12]),
    align: control.select("Position (preference)", ["left", "center", "right"], "left"),
    blocking: control.boolean("First command blocks the turn", false),
    state: control.state(
      [
        { value: "closed", label: "Pill" },
        { value: "menu", label: "Menu open" },
        { value: "output", label: "A command's output, running" },
        { value: "ended", label: "A command's output, ended" },
        { value: "stopping", label: "Stopping a command" },
        { value: "stop-failed", label: "Stop failed (toast)" },
      ],
      "closed",
    ),
    command: control.text("First command", commands[0] ?? ""),
    agentTask: control.text("First subagent's task", agents[0]?.label ?? ""),
  },
  presets: [
    { label: "One command", values: { subagents: 0, shells: 1, state: "menu" } },
    { label: "Twelve commands", values: { subagents: 3, shells: 12, state: "menu" } },
    { label: "Long command, narrow", values: { command: text.url, state: "menu" }, width: 360 },
    { label: "Long task, menu", values: { agentTask: text.sentences, state: "menu" } },
    { label: "Right-to-left", values: { agentTask: shape.rtl, state: "menu" } },
  ],
  api: (ctx) => ({
    "POST /sessions/:id/chat": ctx.is("state", "output", "stopping") ? pending : { status: "stopped" },
    "GET /sessions/:id/messages": { items: [], cursor: {} },
  }),
  render: (ctx) => <Pill ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.click('[data-chat-part="activity-pill"]')
    if (ctx.is("state", "menu")) return
    await play.wait(500)
    const item = document.querySelector("[role=menuitem] .font-mono")?.closest<HTMLElement>("[role=menuitem]")
    if (!item) return
    await play.hover(item)
    await play.wait(100)
    if (ctx.is("state", "output", "ended")) {
      await play.click(item)
      return
    }
    const stop = item.querySelector<HTMLElement>('button[aria-label="Stop command"]')
    if (stop) await play.click(stop)
  },
})
