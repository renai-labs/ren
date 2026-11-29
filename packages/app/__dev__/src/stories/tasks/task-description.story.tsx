import type { TaskInfo } from "@ren/client"
import { TaskDescription } from "../../../../src/features/tasks/task-description.js"
import { useRecorded } from "../../kit/data.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { keys } from "./task-shape.js"

const contents = {
  recorded: undefined,
  short: "Ping on `visibilitychange` and queue sends until the pong arrives.",
  empty: "",
  paragraph: text.paragraph,
  unbreakable: `${text.unbreakable}\n\n${text.url}`,
  checklist:
    "## Rollout\n\n- [x] Ship the heartbeat behind a flag\n- [ ] Turn it on for the Engineering space\n- [ ] Remove the flag\n\n| Platform | Drops the first message |\n| --- | --- |\n| macOS | yes |\n| Windows | yes |\n| Linux | no |",
  scripts: `${shape.rtl}\n\n${shape.cjk}\n\n${shape.emoji} ${shape.diacritics}`,
} as const

function Description(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const base = useRecorded<TaskInfo>(keys.task)
  const chosen = contents[ctx.get<keyof typeof contents>("content")]
  const task = {
    ...base,
    description: chosen === undefined ? base.description : chosen || null,
    canUpdate: ctx.is("account", "editor"),
  }
  return (
    <div className="flex w-full flex-col">
      <TaskDescription task={task} onChange={() => undefined} />
    </div>
  )
}

export default story({
  title: "Task description",
  section: "Tasks",
  description:
    "The task page's description: a markdown editor that saves when it loses focus, with pasted and dropped files uploaded to the space's drive. Read-only for someone who cannot change the task, and hidden when that person would see an empty one.",
  source: ["packages/app/src/features/tasks/task-description.tsx"],
  dropped:
    "Read-only and empty together render nothing (the page shows no description), so no preset shows it. Saving and failure are the task page's update (Task page story). The editor's own toolbar-less formatting is the Markdown editor story.",
  width: 736,
  controls: {
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "editing", label: "Editing (focused, typed)" },
    ]),
    account: control.account([
      { value: "editor", label: "Can change the task" },
      { value: "reader", label: "Cannot change the task (read-only)" },
    ]),
    feature: control.feature("Uploads", [
      { value: "available", label: "Host can upload (paste or drop files)" },
      { value: "missing", label: "Host cannot upload" },
    ]),
    content: control.select(
      "Description",
      [
        { value: "recorded", label: "Recorded (headings, list, code)" },
        { value: "short", label: "One line" },
        { value: "empty", label: "Empty (placeholder)" },
        { value: "paragraph", label: "One long paragraph" },
        { value: "unbreakable", label: "Unbreakable word and URL" },
        { value: "checklist", label: "Checklist and table" },
        { value: "scripts", label: "RTL, CJK, emoji" },
      ],
      "recorded",
      { group: "Content" },
    ),
  },
  presets: [
    { label: "Empty, editing", values: { content: "empty", state: "editing" } },
    { label: "Narrow, unbreakable", values: { content: "unbreakable" }, width: 360 },
  ],
  at: "/tasks",
  platform: (ctx) => (ctx.is("feature", "missing") ? { upload: undefined } : {}),
  render: (ctx) => <Description ctx={ctx} />,
  play: async (ctx, play) => {
    if (!ctx.is("state", "editing") || ctx.is("account", "reader")) return
    const editor = await play.find('[aria-label="Task description"]')
    await play.focus(editor)
    await play.type(" Also log the reconnect time.")
  },
})
