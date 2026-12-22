import type { Tasks } from "@ren/client/react"
// oxlint-disable-next-line no-restricted-imports -- the compiler can't memoize the rows a list maps, and each one mounts five menus
import { memo, type ReactNode } from "react"
import { IconAlertTriangle, IconHandStop, IconLink, IconSubtask } from "@tabler/icons-react"
import { IconAgent } from "@ren/ui/heroicons"
import { RowCheck } from "../../components/row-selection.js"
import { PersonAvatar } from "../../components/person-avatar.js"
import { LabelBadge, PriorityIcon, SpaceBadge, StatusGlyph, TaskBadge } from "../../components/task-meta.js"
import type { TaskView } from "./task-view.js"
import { formatShortDate } from "@ren/ui/time"
import { cn } from "cn"
import { Struct } from "effect"
import { useSeen } from "../../lib/use-seen.js"
import { useNow } from "../../lib/use-now.js"
import type { TaskInfo as Task } from "@ren/client"
import { noAgent, noOwner, taskControl, taskPickers } from "../../components/task-pickers.js"
import { TaskLink } from "./task-scope.js"
import { TaskActions } from "./task-actions.js"
import { RowContextMenu, RowMenu } from "../../components/row-menu.js"

const dateColumn =
  "flex w-[max(56px,5.5em)] shrink-0 items-center justify-end gap-1 text-xs font-normal whitespace-nowrap text-muted-foreground tabular-nums @max-2xl/tasks:hidden"

function DueDate({ task, date }: { task: Task; date: string }) {
  const now = useNow()
  const overdue = TaskActions.overdue(task, now)
  return (
    <span data-overdue={overdue || undefined} className={cn(dateColumn, overdue && "text-destructive")}>
      {overdue ? <IconAlertTriangle className="size-3.5 shrink-0" /> : null}
      <span className="sr-only">{overdue ? "Overdue, due" : "Due"}</span>
      {formatShortDate(date)}
    </span>
  )
}

export function SubtaskProgress(props: { done: number; total: number; className?: string }) {
  const ring = { cx: 7, cy: 7, r: 5, fill: "none", strokeWidth: 2 }
  const length = Math.PI * 2 * ring.r
  return (
    <TaskBadge data-chip="progress" className={cn("tabular-nums @max-md/tasks:hidden", props.className)}>
      <svg aria-hidden viewBox="0 0 14 14" className="-rotate-90">
        <circle {...ring} className="stroke-muted-foreground/30" />
        <circle
          {...ring}
          strokeLinecap="round"
          strokeDasharray={`${(props.done / props.total) * length} ${length}`}
          className={props.done === props.total ? "stroke-chart-6" : "stroke-muted-foreground"}
        />
      </svg>
      {props.done}/{props.total}
      <span className="sr-only">sub-tasks done</span>
    </TaskBadge>
  )
}

export function TaskLabels(props: {
  labels: Task["labels"]
  limit?: number
  className?: string
  reveal?: string
  overflow?: string
}) {
  const limit = props.limit ?? props.labels.length
  const extra = props.labels.slice(limit)
  const labels = props.reveal ? props.labels : props.labels.slice(0, limit)
  return (
    <>
      {labels.map((label, index) => (
        <LabelBadge key={label.id} {...label} className={cn(props.className, index >= limit && props.reveal)} />
      ))}
      {extra.length ? (
        <TaskBadge title={extra.map((label) => label.name).join(", ")} className={cn("tabular-nums", props.overflow)}>
          +{extra.length}
        </TaskBadge>
      ) : null}
    </>
  )
}

function TaskMeta(props: { task: Task; spaceName: string; show: (property: string) => boolean }) {
  const task = props.task
  const show = props.show
  return (
    <span
      data-slot="task-meta"
      className="me-(--ui-space-sm) ml-auto flex items-center justify-end gap-(--ui-space-xs)"
    >
      {task.subtasks?.total ? <SubtaskProgress {...task.subtasks} /> : null}
      {task.humanReview ? (
        <TaskBadge>
          <IconHandStop className="text-chart-3" />
          <span className="@max-3xl/tasks:sr-only">Needs review</span>
        </TaskBadge>
      ) : null}
      {show("labels") && task.labels.length > 0 ? (
        <span className="flex h-6 min-w-0 flex-wrap justify-end gap-1 overflow-hidden @max-3xl/tasks:hidden">
          <span aria-hidden className="-mr-1 h-6 w-0" />
          <TaskLabels labels={task.labels} limit={2} className="max-w-32" />
        </span>
      ) : null}
      {show("space") ? <SpaceBadge name={props.spaceName} className="@max-3xl/tasks:hidden" /> : null}
      {show("links") && task.links.length > 0 ? (
        <span className="flex items-center gap-1 px-1 text-xs text-muted-foreground">
          <IconLink className="size-3.5" />
          {task.links.length}
        </span>
      ) : null}
    </span>
  )
}

const control = (label: string, children: ReactNode) =>
  taskControl(label, children, { size: "icon-sm", className: "relative z-10 data-popup-open:bg-muted" })

type RowProps = TaskView.NamedTask & {
  idWidth: number
  show: readonly string[]
  parent?: Pick<NonNullable<Task["parent"]>, "identifier" | "title"> | null
  branch?: Tasks.Branch | undefined
}

const hitArea =
  "font-medium outline-none after:absolute after:inset-0 after:rounded-(--ui-r) focus-visible:after:ui-focus-inset"

export function TaskTitle({ task, className, ...link }: { task: Task; className: string; draggable?: boolean }) {
  return (
    <TaskLink taskId={task.id} title={task.title} {...link} className={cn(className, hitArea)}>
      {task.title}
    </TaskLink>
  )
}

export function TaskAssignees(props: TaskView.NamedTask & { pick?: ReturnType<typeof taskPickers> }) {
  const { task, pick } = props
  const owner = props.owner ? <PersonAvatar {...props.owner} /> : null
  const agent = task.agentId ? <IconAgent className="size-4" aria-label={props.agentName ?? "Agent"} /> : null
  if (!pick) {
    if (!agent && !owner) return <noOwner.icon />
    return (
      <span className="flex items-center gap-1">
        {agent}
        {owner}
      </span>
    )
  }
  const agentLabel = `Agent for ${task.title}: ${props.agentName ?? noAgent.label}`
  const ownerLabel = `Assignee for ${task.title}: ${props.owner?.name ?? noOwner.label}`
  return (
    <span className="flex shrink-0 items-center gap-(--ui-space-2xs)">
      {pick.agent(control(agentLabel, agent ?? <noAgent.icon />))}
      {pick.owner(control(ownerLabel, owner ?? <noOwner.icon />))}
    </span>
  )
}

type Batches<T> = {
  items: readonly T[]
  size: number
  first: boolean
  className?: string
  preview: (item: T) => ReactNode
  children: (item: T) => ReactNode
}

// oxlint-disable-next-line ren/no-comments -- Keep titles searchable. Mount menus in batches as they scroll into view and keep them mounted so an open picker never loses focus.
function Batch<T>(props: Batches<T>) {
  const { seen, observe } = useSeen("440px")
  if (props.first || seen) return props.items.map(props.children)
  return (
    <div ref={observe} className={props.className}>
      {props.items.map(props.preview)}
    </div>
  )
}

export function TaskBatches<T>(props: Batches<T>) {
  return Array.from(
    Map.groupBy(props.items, (_, index) => Math.floor(index / props.size)),
    ([batch, items]) => <Batch {...props} key={batch} items={items} first={props.first && batch === 0} />,
  )
}

export function TaskRows(props: {
  rows: ReadonlyArray<{ task: Task; branch: Tasks.Branch | undefined }>
  row: ReturnType<typeof TaskView.rows>
  first: boolean
}) {
  return (
    <TaskBatches
      items={props.rows}
      size={12}
      first={props.first}
      preview={({ task }) => (
        <div key={task.id} className="h-(--ui-header) truncate px-(--ui-gutter) text-sm leading-(--ui-header)">
          {task.identifier} {task.title}
        </div>
      )}
    >
      {({ task, branch }) => <TaskRow key={task.id} {...props.row(task, branch)} />}
    </TaskBatches>
  )
}

// oxlint-disable-next-line ren/no-comments -- A list renders again on every edit and every poll; a row whose task did not change skips it. The list hands every row a new `show` with the same names so compare its values.
const sameRow = (a: RowProps, b: RowProps) =>
  Struct.keys(b).every((key) => (key === "show" ? a.show.join() === b.show.join() : a[key] === b[key]))

export const TaskRow = memo((props: RowProps) => {
  const task = props.task
  const show = (property: string) => props.show.includes(property)
  const due = task.dueAt ? <DueDate task={task} date={task.dueAt} /> : <span aria-hidden className={dateColumn} />
  const edit = TaskActions.useEdit(task.id)
  const pick = taskPickers(task, edit.set)
  const actions = TaskActions.useMenu(task, edit.set("status"))
  return (
    <RowContextMenu
      items={actions}
      render={
        <div
          data-slot="task-row"
          className="group/row relative flex h-(--ui-header) items-center rounded-(--ui-r) ps-(--ui-gutter) pe-(--ui-space-xl) text-sm [contain-intrinsic-size:auto_var(--ui-header)] [content-visibility:auto] hover:bg-(--ui-hover)"
        />
      }
    >
      <RowCheck id={task.id} name={task.title} />
      {props.branch ? (
        <span aria-hidden data-branch={props.branch} className="relative w-(--ui-space-4xl) shrink-0 self-stretch">
          <svg viewBox="0 0 24 44" preserveAspectRatio="none" className="absolute inset-0 size-full">
            <path
              d={props.branch === "middle" ? "M14 0V44M14 13Q14 22 23 22" : "M14 0V13Q14 22 23 22"}
              fill="none"
              strokeWidth="1"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              className="stroke-(--ui-line-menu)"
            />
          </svg>
        </span>
      ) : null}
      {show("priority")
        ? pick.priority(control(`Priority for ${task.title}`, <PriorityIcon priority={task.priority} />))
        : null}
      <span
        className="ms-(--ui-space-sm) me-(--ui-space-xs) min-w-14 shrink-0 text-sm/[1] font-normal tracking-(--ui-id-tracking) whitespace-nowrap text-muted-foreground @max-lg/tasks:hidden"
        // oxlint-disable-next-line react/forbid-dom-props -- the ID column fits the longest identifier in the list
        style={{ width: `${props.idWidth}ch` }}
      >
        {task.identifier}
      </span>
      {show("status") ? pick.status(control(`Status for ${task.title}`, <StatusGlyph status={task.status} />)) : null}
      <TaskTitle task={task} className="ms-(--ui-space-sm) min-w-24 truncate ui-leading-tight @max-sm/tasks:min-w-0" />
      {props.parent ? (
        <span className="ms-(--ui-gutter) flex max-w-60 min-w-0 items-center gap-1 text-xs text-muted-foreground @max-sm/tasks:hidden">
          <IconSubtask className="size-3.5 shrink-0" />
          <span className="sr-only">Sub-task of</span>
          <span className="truncate">
            {props.parent.identifier} {props.parent.title}
          </span>
        </span>
      ) : null}
      <TaskMeta task={task} spaceName={props.spaceName} show={show} />
      {show("assignee") ? <TaskAssignees {...props} pick={pick} /> : null}
      {show("due") ? due : null}
      {(["created", "updated"] as const).filter(show).map((date) => (
        <span key={date} className={dateColumn}>
          {formatShortDate(task[`${date}At`])}
        </span>
      ))}
      <RowMenu
        label={`Actions for ${task.title}`}
        items={actions}
        className="relative z-10 ms-(--ui-space-xs) flex text-muted-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 @max-sm/tasks:hidden pointer-coarse:opacity-100"
      />
    </RowContextMenu>
  )
}, sameRow)
