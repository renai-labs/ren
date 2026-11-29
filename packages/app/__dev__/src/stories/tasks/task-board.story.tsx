import type { TaskInfo, TaskPage } from "@ren/client"
import { IconCube } from "@tabler/icons-react"
import { StatusGlyph, statuses } from "../../../../src/components/task-meta.js"
import { TaskBoard } from "../../../../src/features/tasks/task-board.js"
import { TaskCardActions } from "../../../../src/features/tasks/task-card-actions.js"
import { TaskActions } from "../../../../src/features/tasks/task-actions.js"
import { useSpaces } from "../../../../src/lib/use-spaces.js"
import { useRecorded } from "../../kit/data.js"
import { fail, pending, recorded } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import { many, shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { holdToast, keys, labelsOf, taskControls, type LabelPage } from "./task-shape.js"

const propertySets = {
  default: ["status", "priority", "assignee", "space", "labels", "due"],
  minimal: ["status"],
  none: [],
} as const

const titles = {
  recorded: undefined,
  long: [text.sentences, text.unbreakable, text.url, text.typical],
  scripts: [shape.rtl, shape.cjk, shape.emoji, shape.mixed, shape.diacritics],
} as const

const dragType = "application/x-ren-task"

function Board(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const listed = useRecorded<TaskPage>(keys.tasks).items.filter((task) => !task.parentId)
  const labels = useRecorded<LabelPage>(keys.labels).items
  const spaces = useSpaces().spaces
  const replaced = titles[ctx.get<keyof typeof titles>("titles")]
  const tasks = many(listed, ctx.number("count")).map((task, index) => ({
    ...task,
    title: replaced ? replaced[index % replaced.length]! : task.title,
    labels: ctx.is("labelNames", "recorded")
      ? task.labels
      : labelsOf(labels, task.labels.length, ctx.get("labelNames")),
  }))
  const groups = ctx.is("groupBy", "space")
    ? spaces.map((space) => ({
        id: space.id,
        label: space.name,
        icon: IconCube,
        spaceId: space.id,
        tasks: tasks.filter((task) => task.spaceId === space.id),
      }))
    : Object.entries(statuses).map(([value, status]) => ({
        id: value,
        label: status.label,
        icon: (glyph: { className?: string }) => <StatusGlyph status={value} className={glyph.className} />,
        spaceId: undefined,
        tasks: tasks.filter((task) => task.status === value),
      }))
  return (
    <TaskBoard
      groups={ctx.on("showEmpty") ? groups : groups.filter((group) => group.tasks.length > 0)}
      properties={propertySets[ctx.get<keyof typeof propertySets>("properties")]}
      stale={ctx.on("stale")}
      onMove={() => (ctx.is("state", "moving") ? new Promise(() => undefined) : Promise.resolve())}
    />
  )
}

const drag = async (play: Play, drop: boolean) => {
  const card = await play.find("[data-slot=board-card]")
  const columns = [...document.querySelectorAll<HTMLElement>("[data-slot=board-column]")]
  const target = columns.find((column) => !column.contains(card))
  if (!target) throw new Error("play: no second column to drag to")
  const transfer = new DataTransfer()
  card.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: transfer }))
  await play.wait(60)
  target.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: transfer }))
  target.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer }))
  await play.wait(120)
  if (drop) target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }))
  await play.wait(120)
}

export default story({
  title: "Task board",
  section: "Tasks",
  description:
    "The tasks page's board layout: one column per group (status, space, agent or label), cards that drag between columns, and a New task button per column. The tasks come from the list request; the page decides the groups and what a move does.",
  source: ["packages/app/src/features/tasks/task-board.tsx"],
  dropped:
    "Data: the page renders the list instead of the board while loading, empty or failed (Tasks page story). Account: cards never read canUpdate. Group by agent and label only change the column titles and icons, shown on the page.",
  width: 1200,
  height: 760,
  controls: {
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "dragging", label: "Dragging a card over another column" },
      { value: "moving", label: "Dropped, move still saving" },
      { value: "context", label: "Right-click menu on a card" },
      { value: "new", label: "New task in a column" },
    ]),
    groupBy: control.select("Group by", ["status", "space"], "status"),
    properties: control.select(
      "Display properties",
      [
        { value: "default", label: "Default set" },
        { value: "minimal", label: "Status only (no footer)" },
        { value: "none", label: "None" },
      ],
      "default",
    ),
    showEmpty: control.boolean("Show empty groups", false),
    stale: control.boolean("Refetching after a filter change (dimmed)", false),
    count: control.quantity("Tasks", 61, [1, 6, 61, 400]),
    titles: control.select("Titles", ["recorded", "long", "scripts"], "recorded", { group: "Content" }),
    labelNames: control.select("Label names", ["recorded", "long", "scripts"], "recorded", { group: "Content" }),
  },
  presets: [
    { label: "One task", values: { count: 1, showEmpty: true } },
    { label: "Long titles and labels", values: { titles: "long", labelNames: "long" } },
    { label: "By space, narrow", values: { groupBy: "space" }, width: 720 },
  ],
  at: "/tasks",
  api: () => ({
    "GET /tasks/:id": () => recorded(keys.task),
  }),
  render: (ctx) => <Board ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle") return
    if (state === "dragging" || state === "moving") return drag(play, state === "moving")
    if (state === "new") return play.click('[aria-label^="New task in"]')
    const card = await play.find("[data-slot=board-card]")
    const box = card.getBoundingClientRect()
    card.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: box.left + 40,
        clientY: box.top + 20,
      }),
    )
    await play.wait(200)
  },
})

function Card(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const base = useRecorded<TaskInfo>(keys.task)
  const task = {
    ...base,
    title: ctx.text("title"),
    status: ctx.get<TaskInfo["status"]>("status"),
    agentId: ctx.is("agent", "none") ? null : base.agentId,
  }
  const actions = TaskActions.useItems(task)
  return (
    <div className="group/card relative flex h-32 w-80 flex-col rounded-xl border bg-card p-3.5 text-sm">
      <span className="font-medium">{task.title}</span>
      <TaskCardActions task={task} actions={actions} />
    </div>
  )
}

export const CardActions = story({
  title: "Task card actions",
  section: "Tasks",
  description:
    "The row menu and Start button that appear in a board card's corner on hover or focus (always on touch). Start opens a new session for the task's agent and navigates to the task with it open.",
  source: ["packages/app/src/features/tasks/task-card-actions.tsx", "packages/app/src/features/tasks/task-actions.ts"],
  dropped:
    "Account: the card never reads canUpdate. The card body around TaskCardActions is a stand-in sized like a board card; the real card is in the Task board story.",
  controls: {
    state: control.state([
      { value: "shown", label: "Shown (keyboard focus in the card)" },
      { value: "hidden", label: "At rest (hidden until hover)" },
      { value: "menu", label: "Menu open" },
      { value: "starting", label: "Start pressed, waiting" },
      { value: "failed", label: "Start failed (toast)" },
    ]),
    agent: control.select(
      "Agent",
      [
        { value: "reviewer", label: "Has an agent (Start shown)" },
        { value: "none", label: "No agent (menu only)" },
      ],
      "reviewer",
      { group: "Task" },
    ),
    status: taskControls.status,
    feature: control.feature("Clipboard", [
      { value: "available", label: "Host can copy (Copy ID shown)" },
      { value: "missing", label: "Host cannot copy" },
    ]),
    title: taskControls.title,
  },
  at: "/tasks",
  platform: (ctx) => (ctx.is("feature", "missing") ? { writeClipboardText: undefined } : {}),
  api: (ctx) => ({
    "POST /tasks/:id/start": ctx.is("state", "starting")
      ? pending
      : () => fail("ConflictError", "The agent is already working on this task."),
  }),
  render: (ctx) => <Card ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "hidden")) return
    await play.focus('[aria-label^="Actions for"]')
    if (ctx.is("state", "menu")) return play.click('[aria-label^="Actions for"]')
    if (ctx.is("state", "starting", "failed") && ctx.is("agent", "reviewer")) {
      await play.click('[aria-label^="Start "]')
      if (ctx.is("state", "failed")) await holdToast(play)
    }
  },
})
