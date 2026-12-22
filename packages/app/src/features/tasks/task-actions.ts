export * as TaskActions from "./task-actions.js"

import type { TaskAssignInput, TaskInfo, TaskUpdateInput } from "@ren/client"
import type { Tasks } from "@ren/client/react"
import type { SetTaskField } from "../../lib/tasks.js"
import { useId, useState } from "react"
import { Task } from "@ren/schema/task"
import { IconArchive, IconCircleCheck, IconCircleX, IconCopy, IconExternalLink } from "@tabler/icons-react"
import type { RowMenuItem } from "../../components/row-menu.js"
import { feedback, reportFailure } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import { useCopy } from "../../lib/use-copy.js"
import { TaskScopeContext } from "./task-scope-context.js"

export function field<T>(
  id: string,
  change: (input: TaskUpdateInput) => T,
  assign: (input: TaskAssignInput) => T,
): SetTaskField<T> {
  return (key) => (value) =>
    key === "agentId" || key === "ownerId" || key === "spaceId"
      ? assign({ id, start: "none", [key]: value })
      : change({ id, [key]: value })
}

export function usePrompt() {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState("")
  const [error, setError] = useState<string>()
  const onValueChange = (next: string) => {
    setValue(next)
    setError(undefined)
  }
  const remote = { value, onValueChange }
  return {
    overlay: { open, onOpenChange: setOpen },
    input: { id: useId(), error, ...remote },
    remote,
    text: value.trim(),
    setError,
    reset: () => {
      onValueChange("")
      setOpen(false)
    },
  }
}

// oxlint-disable-next-line ren/no-comments -- A row shows its own edit at once (Optimistic, in lib/runtime.ts), so it writes without subscribing to the mutation: a list mounts one of these per row.
export function useEdit(id: string) {
  const api = RouterContext.useRouterContext().api
  const write = RouterContext.useWrite()
  const change = (input: TaskUpdateInput) =>
    void write(api.task.update, input).catch(reportFailure("Couldn’t save the task"))
  const set = field(
    id,
    change,
    (input) => void write(api.task.assign, input).catch(reportFailure("Couldn’t reassign the task")),
  )
  return { change: (patch: Tasks.Patch) => change({ id, ...patch }), set }
}

export function useStart(id: string, open: (session: string | undefined) => void) {
  const start = RouterContext.useAction((api) => api.task.start, { onError: reportFailure("Couldn’t start the task") })
  return {
    pending: start.isPending,
    run: (mode: "new" | "continue") =>
      start.mutate({ id, mode }, { onSuccess: (started) => open(started.session?.id) }),
  }
}

export const overdue = (task: Pick<TaskInfo, "status" | "dueAt">, now: number) =>
  task.dueAt !== null &&
  Task.actionable.includes(task.status) &&
  Date.parse(task.dueAt) < new Date(now).setHours(0, 0, 0, 0)

export function useMenu(task: TaskInfo, action: ((status: TaskInfo["status"]) => void) | RowMenuItem) {
  const scope = TaskScopeContext.useOpen()
  const archive = RouterContext.useAction((api) => api.task.archive)
  const copy = useCopy()
  const detail = typeof action !== "function"
  const items: RowMenuItem[] = []
  if (!detail) items.push({ label: "Open", icon: IconExternalLink, onSelect: () => scope.task(task.id) })
  if (copy)
    items.push({ label: "Copy ID", icon: IconCopy, onSelect: () => copy(task.identifier, `${task.identifier} copied`) })
  if (detail) {
    if (!task.canUpdate) return items
    items.push(action)
  } else {
    if (task.status !== "done")
      items.push({ label: "Mark done", icon: IconCircleCheck, onSelect: () => action("done") })
    if (task.status !== "dismissed")
      items.push({ label: "Dismiss", icon: IconCircleX, onSelect: () => action("dismissed") })
  }
  items.push({
    label: detail ? "Archive task" : "Archive",
    icon: IconArchive,
    onSelect: () =>
      archive.mutateAsync(
        { id: task.id },
        feedback(`${task.identifier} archived`, "Couldn’t archive the task", detail ? scope.tasks : undefined),
      ),
    confirm: {
      title: `Archive ${detail ? "this task" : task.identifier}?`,
      description: "It leaves the task list. Its chats stay.",
      action: "Archive",
    },
  })
  return items
}
