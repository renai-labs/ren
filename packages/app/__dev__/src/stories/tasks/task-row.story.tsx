import type { TaskInfo } from "@ren/client"
import { SubtaskProgress, TaskRow } from "../../../../src/features/tasks/task-row.js"
import { useAgents } from "../../../../src/lib/use-agents.js"
import { useMembers } from "../../../../src/lib/use-members.js"
import { useSpaces } from "../../../../src/lib/use-spaces.js"
import { useRecorded } from "../../kit/data.js"
import { fail, recorded } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import { text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { holdToast, keys, shapeTask, taskControls, type LabelPage } from "./task-shape.js"

const propertySets = {
  default: ["status", "priority", "assignee", "space", "labels", "due"],
  all: ["status", "priority", "assignee", "space", "labels", "due", "created", "updated", "links"],
  none: [],
  inSpace: ["status", "priority", "assignee", "labels", "due"],
} as const

const identifiers = { short: "EXAMPLE-16", long: "SOFTWAREFACTORY-12840" } as const

function Row(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const base = useRecorded<TaskInfo>(keys.task)
  const labels = useRecorded<LabelPage>(keys.labels).items
  const agents = useAgents()
  const members = useMembers()
  const spaces = useSpaces()
  const task = {
    ...shapeTask(base, ctx, labels),
    identifier: identifiers[ctx.get<keyof typeof identifiers>("identifier")],
  }
  const tree = ctx.get("tree")
  return (
    <div data-slot="task-list" className="@container/tasks flex flex-col">
      <TaskRow
        task={task}
        show={propertySets[ctx.get<keyof typeof propertySets>("properties")]}
        selected={ctx.on("selected")}
        idWidth={task.identifier.length + 1}
        branch={tree === "middle" || tree === "last" ? tree : undefined}
        parent={tree === "parent" ? { identifier: "EXAMPLE-72", title: ctx.text("parentTitle") } : null}
        agentName={agents.agent(task.agentId)?.name ?? null}
        spaceName={ctx.text("space") || spaces.spaceName(task.spaceId)}
        owner={members.member(task.ownerId)}
        onSelect={ctx.on("selectable") ? () => undefined : undefined}
      />
    </div>
  )
}

const contextMenu = async (play: Play) => {
  const row = await play.find("[data-slot=task-row]")
  const box = row.getBoundingClientRect()
  row.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
    }),
  )
  await play.wait(200)
}

export default story({
  title: "Task row",
  section: "Tasks",
  description:
    "One task in the tasks list and in a task's sub-task list: priority, ID, status, title, badges, assignees, dates and a row menu, each a control of its own. The task comes from the list request; agent, member and space names from their own lists.",
  source: ["packages/app/src/features/tasks/task-row.tsx"],
  dropped:
    "Account: the row never reads canUpdate, so a task the viewer cannot change still shows live menus. Saving: the row keeps the old value until the list refetches, so a pending change draws nothing. Loading and failed data belong to the list (Tasks page story).",
  width: 1100,
  controls: {
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "priority", label: "Priority menu open" },
      { value: "status", label: "Status menu open" },
      { value: "agent", label: "Agent picker open" },
      { value: "person", label: "Assignee picker open" },
      { value: "menu", label: "Row menu open" },
      { value: "context", label: "Right-click menu open" },
      { value: "archive", label: "Archive confirmation" },
      { value: "failed", label: "Status change failed (toast)" },
    ]),
    properties: control.select(
      "Display properties",
      [
        { value: "default", label: "Default set" },
        { value: "all", label: "Every property" },
        { value: "inSpace", label: "In a space (no space badge)" },
        { value: "none", label: "None" },
      ],
      "default",
    ),
    selectable: control.boolean("Selectable (checkbox)", true, {
      help: "On in the tasks list; off in a task's sub-task list.",
    }),
    selected: control.boolean("Selected", false),
    tree: control.select(
      "Tree",
      [
        { value: "top", label: "Top-level task" },
        { value: "middle", label: "Sub-task, more below" },
        { value: "last", label: "Last sub-task" },
        { value: "parent", label: "Sub-task in a search (parent shown)" },
      ],
      "top",
    ),
    identifier: control.select("ID length", ["short", "long"], "short"),
    feature: control.feature("Clipboard", [
      { value: "available", label: "Host can copy (Copy ID shown)" },
      { value: "missing", label: "Host cannot copy" },
    ]),
    ...taskControls,
    space: control.text("Space name", "Engineering"),
    parentTitle: control.text("Parent title", "Plan the January team offsite in Lisbon", {
      when: { tree: ["parent"] },
    }),
  },
  presets: [
    {
      label: "Long title, many labels, narrow",
      values: { title: text.sentences, labels: 6, review: true, subtasks: "many" },
      width: 560,
      note: "Below 768px the labels, space and review text hide; below 512px the ID hides. The title truncates.",
    },
    {
      label: "Unbreakable title, every property",
      values: { title: text.unbreakable, properties: "all", links: 5, identifier: "long" },
    },
    {
      label: "Sub-task in a search, long parent",
      values: { tree: "parent", parentTitle: text.sentences, title: text.typical },
      width: 900,
    },
    { label: "Done, overdue date (not red)", values: { status: "done", due: "overdue" } },
    { label: "Phone width", values: {}, width: 360 },
  ],
  at: "/tasks",
  platform: (ctx) => (ctx.is("feature", "missing") ? { writeClipboardText: undefined } : {}),
  api: (ctx) => ({
    "PATCH /tasks/:id": ctx.is("state", "failed")
      ? () => fail("ConflictError", "The task changed since you opened it.")
      : () => recorded(keys.task),
    "POST /tasks/:id/assign": () => recorded(keys.task),
    "DELETE /tasks/:id": () => recorded(keys.task),
  }),
  render: (ctx) => <Row ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle") return
    await play.find("[data-slot=task-row]")
    if (state === "priority") return play.click('[aria-label^="Priority for"]')
    if (state === "status" || state === "failed") {
      await play.click('[aria-label^="Status for"]')
      if (state === "status") return
      await play.wait(400)
      await play.click(ctx.is("status", "done") ? "text=Todo" : "text=Done")
      await play.press("Escape")
      await holdToast(play)
      return
    }
    if (state === "agent") return play.click('[aria-label^="Agent for"]')
    if (state === "person") return play.click('[aria-label^="Assignee for"]')
    if (state === "context") return contextMenu(play)
    await play.click('[aria-label^="Actions for"]')
    if (state === "archive") {
      await play.click("text=Archive")
      await play.find("[data-dialog=confirm]")
    }
  },
})

export const Progress = story({
  title: "Sub-task progress",
  section: "Tasks",
  description:
    "The ring and count of a task's finished sub-tasks: in a task row, in the task page's Sub-tasks header and under a sub-task's title. The counts come from the task.",
  source: ["packages/app/src/features/tasks/task-row.tsx"],
  dropped: "Data and Account: it takes two numbers. SubtaskProgress hides below a 448px tasks container.",
  controls: {
    done: control.number("Done", 2, { min: 0, presets: [0, 1, 2, 4, 37, 1204] }),
    total: control.number("Total", 4, { min: 1, presets: [1, 4, 120, 9999] }),
  },
  presets: [
    { label: "None done", values: { done: 0, total: 3 } },
    { label: "All done (green ring)", values: { done: 4, total: 4 } },
    { label: "Four digits", values: { done: 1204, total: 9999 } },
  ],
  render: (ctx) => <SubtaskProgress done={ctx.number("done")} total={ctx.number("total")} />,
})
