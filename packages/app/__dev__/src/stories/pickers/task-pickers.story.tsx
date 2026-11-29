import type { TaskInfo } from "@ren/client"
import { Button } from "@ren/ui/button"
import { useState } from "react"
import { PriorityMenu, StatusMenu } from "../../../../src/components/task-pickers.js"
import { PriorityIcon, StatusGlyph, priorities, statuses } from "../../../../src/components/task-meta.js"
import { control, story } from "../../kit/story.js"

type Status = TaskInfo["status"]
type Priority = TaskInfo["priority"]

const statusOptions = Object.entries(statuses).map((entry) => ({ value: entry[0], label: entry[1].label }))
const priorityOptions = [
  { value: "none", label: "No priority" },
  ...Object.entries(priorities).map((entry) => ({ value: entry[0], label: entry[1] })),
]

const isStatus = (value: string): value is Status => Object.keys(statuses).includes(value)
const isPriority = (value: string): value is NonNullable<Priority> => Object.keys(priorities).includes(value)

function Status(props: { status: Status; row: boolean }) {
  const [status, setStatus] = useState<Status>(props.status)
  const label = statuses[status].label
  return (
    <StatusMenu
      status={status}
      onChange={setStatus}
      trigger={
        props.row ? (
          <Button variant="ghost" size="icon-sm" aria-label={`Status for Retry webhook deliveries`} />
        ) : (
          <Button variant="ghost" aria-label={`Status: ${label}`} />
        )
      }
    >
      <StatusGlyph status={status} />
      {props.row ? null : label}
    </StatusMenu>
  )
}

function PriorityPicker(props: { priority: Priority; row: boolean }) {
  const [priority, setPriority] = useState<Priority>(props.priority)
  const label = priority ? priorities[priority] : "No priority"
  return (
    <PriorityMenu
      priority={priority}
      onChange={setPriority}
      trigger={
        props.row ? (
          <Button variant="ghost" size="icon-sm" aria-label="Priority for Retry webhook deliveries" />
        ) : (
          <Button variant="ghost" aria-label={`Priority: ${label}`} />
        )
      }
    >
      <PriorityIcon priority={priority} />
      {props.row ? null : label}
    </PriorityMenu>
  )
}

export default story({
  title: "Status and priority menus",
  section: "Pickers",
  description:
    "The menus that change a task's status and priority, opened from the status and priority icons of a task row, the task page's properties and the new task dialog. The choices are fixed; the caller saves the pick.",
  source: ["packages/app/src/components/task-pickers.tsx"],
  dropped:
    "Data and Account (the choices are constants; whether a task can be changed is the caller's rule, which then renders no menu). Content and Quantity (every label is the product's own).",
  controls: {
    menu: control.select(
      "Menu",
      [
        { value: "status", label: "Status (StatusMenu)" },
        { value: "priority", label: "Priority (PriorityMenu)" },
      ],
      "status",
    ),
    trigger: control.select(
      "Trigger",
      [
        { value: "property", label: "Task page property (icon and label)" },
        { value: "row", label: "Task row (icon only)" },
      ],
      "property",
    ),
    status: control.select("Current status", statusOptions, "in_progress", { when: { menu: ["status"] } }),
    priority: control.select("Current priority", priorityOptions, "high", { when: { menu: ["priority"] } }),
    state: control.state([
      { value: "open", label: "Open" },
      { value: "closed", label: "Closed" },
    ]),
  },
  render: (ctx) => {
    const row = ctx.is("trigger", "row")
    const status = ctx.get("status")
    const priority = ctx.get("priority")
    return ctx.is("menu", "priority") ? (
      <PriorityPicker key={`${priority}-${String(row)}`} priority={isPriority(priority) ? priority : null} row={row} />
    ) : (
      <Status key={`${status}-${String(row)}`} status={isStatus(status) ? status : "todo"} row={row} />
    )
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.click("[data-slot=dropdown-menu-trigger]")
    await play.find("[data-slot=dropdown-menu-content]")
  },
})
