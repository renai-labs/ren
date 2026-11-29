import type { SessionTasks } from "@ren/chat"
import { Queue } from "../../../../src/features/session/queue.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const plan = [
  "Read the export job and find where it times out",
  "Stream the CSV instead of building it in memory",
  "Add a test with 6,000 tasks",
  "Run the test suite",
  "Draft the reply to Globex",
  "Open a pull request",
]

type Status = SessionTasks.Task["status"]

const progress: Readonly<Record<string, (index: number, done: number) => Status>> = {
  working: (index, done) => (index < done ? "completed" : index === done ? "in_progress" : "pending"),
  planned: () => "pending",
  done: () => "completed",
  cancelled: (index, done) => (index < done ? "completed" : index === done ? "cancelled" : "pending"),
}

export default story({
  title: "To-dos",
  section: "Chat",
  description:
    "The plan Ren keeps while it works, above the composer of a chat. Its tasks come from Ren's todo tool in the chat's live state; the line names the task in progress.",
  source: ["packages/app/src/features/session/queue.tsx"],
  dropped:
    "Data and Account: it takes the tasks as props and the chat page hides it when there are none. The page shows it only while Ren runs or a task is unfinished.",
  width: 720,
  controls: {
    progress: control.state(
      [
        { value: "working", label: "Working: some done, one in progress" },
        { value: "planned", label: "Planned: nothing started" },
        { value: "done", label: "All done" },
        { value: "cancelled", label: "One cancelled" },
      ],
      "working",
      { label: "Progress" },
    ),
    running: control.boolean("Ren is running", true, { help: "Off: the in-progress task stops shimmering." }),
    open: control.state(
      [
        { value: "open", label: "Expanded" },
        { value: "closed", label: "Collapsed" },
      ],
      "open",
    ),
    count: control.quantity("Tasks", 6, [1, 3, 6, 24]),
    current: control.text("Task in progress", plan[2] ?? ""),
  },
  presets: [
    { label: "Long task names", values: { current: text.sentences } },
    { label: "Unbreakable task", values: { current: text.unbreakable }, width: 360 },
    { label: "Right-to-left", values: { current: shape.rtl } },
    { label: "Long list scrolls", values: { count: 24 } },
  ],
  render: (ctx) => {
    const count = ctx.number("count")
    const done = Math.min(2, count - 1)
    const status = progress[ctx.get("progress")] ?? progress.working!
    const tasks = Array.from({ length: count }, (_unused, index) => ({
      id: `todo-${index}`,
      content:
        index === done
          ? ctx.text("current")
          : `${plan[index % plan.length]}${index < plan.length ? "" : ` (${index + 1})`}`,
      status: status(index, done),
    }))
    return <Queue tasks={tasks} running={ctx.on("running")} />
  },
  play: async (ctx, play) => {
    if (!ctx.is("open", "closed")) return
    await play.click("[data-slot=chat-todos] [data-slot=trace-collapsible-trigger]")
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  },
})
