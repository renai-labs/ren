// oxlint-disable-next-line no-restricted-imports -- a drag moves across columns without changing most cards
import { memo, useState, type ComponentProps } from "react"
import { useScrollEdges } from "../../lib/use-scroll-edges.js"
import type { TaskInfo } from "@ren/client"
import { IconCalendarDue, IconHandStop, IconPlayerPlay, IconPlus } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { cn } from "cn"
import { NewTaskDialog } from "../../components/new-task-dialog.js"
import type { GroupHeader } from "../../components/group-header.js"
import { PriorityIcon, SpaceBadge, StatusGlyph } from "../../components/task-meta.js"
import { formatShortDate } from "@ren/ui/time"
import { TaskBatches, TaskAssignees, TaskLabels, TaskTitle } from "./task-row.js"
import { TaskView } from "./task-view.js"
import { LinkChip } from "./task-links.js"
import { ActionButton } from "../../components/action-form.js"
import { TaskActions } from "./task-actions.js"
import { RowCheck } from "../../components/row-selection.js"
import { RowContextMenu, RowMenu, type RowMenuItem } from "../../components/row-menu.js"
import { TaskScopeContext } from "./task-scope-context.js"

export type BoardGroup = Pick<ComponentProps<typeof GroupHeader>, "label" | "icon"> & {
  readonly id: string
  readonly spaceId: string | undefined
  readonly tasks: ReadonlyArray<TaskInfo>
}

const dragType = "application/x-ren-task"
export type Move = { taskId: string; groupId: string }

export function GroupAction({ group, className }: { group: BoardGroup; className?: string }) {
  const label = `New task in ${group.label}`
  const classes = cn("text-muted-foreground", className)
  return (
    <NewTaskDialog
      spaceId={group.spaceId}
      trigger={<Button variant="ghost" size="icon-sm" className={classes} aria-label={label} />}
    >
      <IconPlus className="size-3.5" />
    </NewTaskDialog>
  )
}

function TaskCardActions(props: { task: TaskInfo; actions: ReadonlyArray<RowMenuItem> }) {
  const scope = TaskScopeContext.useOpen()
  const task = props.task
  const start = TaskActions.useStart(task.id, (session) => scope.task(task.id, session))
  return (
    <span className="absolute right-2.5 bottom-2.5 z-10 flex items-center gap-1 rounded-md bg-card opacity-0 transition-opacity duration-150 ease-out group-hover/card:opacity-100 focus-within:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100">
      <RowMenu label={`Actions for ${task.title}`} className="flex text-muted-foreground" items={props.actions} />
      {task.agentId ? (
        <ActionButton
          variant="outline"
          size="sm"
          aria-label={`Start ${task.title}`}
          pending={start.pending}
          onClick={() => start.run("new")}
        >
          {start.pending ? null : <IconPlayerPlay data-icon="inline-start" />}
          Start
        </ActionButton>
      ) : null}
    </span>
  )
}

type Card = TaskView.NamedTask & { show: (property: string) => boolean; preview?: boolean }

function CardFooter({ task, show, spaceName, preview }: Card) {
  const labels = show("labels") ? task.labels : []
  const priority = show("priority") ? task.priority : null
  const due = show("due") ? task.dueAt : null
  if (![show("space"), labels.length, priority, due].some(Boolean)) return null
  if (preview && ![labels.length, due].some(Boolean))
    return show("space") ? <span className="h-(--ui-ctl-sm) truncate">{spaceName}</span> : <span className="h-5" />
  return (
    <div
      data-slot="board-card-footer"
      className="flex min-h-5 flex-wrap items-center gap-(--ui-space-xs) pl-6 ui-text-mini"
    >
      {show("space") ? <SpaceBadge name={spaceName} /> : null}
      <TaskLabels
        labels={labels}
        limit={3}
        reveal="hidden group-focus-within/card:inline-flex group-hover/card:inline-flex"
        overflow="group-focus-within/card:hidden group-hover/card:hidden"
      />
      <span className="grow" />
      {due ? (
        <span className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
          <IconCalendarDue className="size-3.5" />
          {formatShortDate(due)}
        </span>
      ) : null}
      {priority ? <PriorityIcon priority={priority} /> : null}
    </div>
  )
}

const cardStyle =
  "group/card relative flex cursor-grab flex-col gap-(--ui-space-lg) rounded-(--ui-r) bg-card px-(--ui-space-xl) pt-(--ui-space-lg) pb-(--ui-space-xl) text-sm ui-contact-shadow transition-[opacity,background-color] duration-100 ease-out ui-understated-edge hover:bg-(--ui-control-hover) active:cursor-grabbing"

function CardBody(props: Card) {
  const { task, show } = props
  const link = task.links.find((each) => each.kind === "github_pr") ?? task.links.at(0)
  const title = "line-clamp-2 min-w-0 grow ui-leading-compact"
  const body = (
    <>
      <div className="flex items-start gap-2">
        <span className="relative flex h-5 w-4 shrink-0 items-center justify-center">
          {props.preview ? null : <RowCheck id={task.id} name={task.title} />}
          {show("status") ? (
            <span data-row-icon="">
              <StatusGlyph status={task.status} />
            </span>
          ) : null}
        </span>
        {props.preview ? (
          <span className={cn(title, "font-medium")}>{task.title}</span>
        ) : (
          <TaskTitle task={task} draggable={false} className={title} />
        )}
        <span className="flex h-5 shrink-0 items-center gap-1.5">
          {task.humanReview ? <IconHandStop aria-label="Needs your review" className="size-4 text-chart-3" /> : null}
          {link ? <LinkChip link={link} /> : null}
          {show("assignee") ? <TaskAssignees {...props} /> : null}
        </span>
      </div>
      <CardFooter {...props} />
    </>
  )
  return props.preview ? <div className={cardStyle}>{body}</div> : body
}

const BoardCard = memo((props: Card & { dragging: boolean; onDrag: (taskId: string) => void }) => {
  const task = props.task
  const actions = TaskActions.useMenu(task, TaskActions.useEdit(task.id).set("status"))
  return (
    <RowContextMenu
      items={actions}
      render={
        <div
          data-slot="board-card"
          draggable
          onDragStart={(event) => {
            event.dataTransfer.setData(dragType, task.id)
            event.dataTransfer.effectAllowed = "move"
            props.onDrag(task.id)
          }}
          className={cn(cardStyle, props.dragging && "opacity-40")}
        />
      }
    >
      <CardBody {...props} />
      <TaskCardActions task={task} actions={actions} />
    </RowContextMenu>
  )
})

export function TaskBoard(props: {
  groups: ReadonlyArray<BoardGroup>
  properties: ReadonlyArray<string>
  onMove: (input: Move) => void
}) {
  const names = TaskView.useNames()
  const [dragging, setDragging] = useState<string>()
  const [over, setOver] = useState<string>()
  const endDrag = () => {
    setDragging(undefined)
    setOver(undefined)
  }
  const card = { show: (property: string) => props.properties.includes(property), onDrag: setDragging }
  const [boardRef, edges] = useScrollEdges()
  return (
    <div className="relative -mx-2 h-[calc(100svh-var(--spacing)*28)] min-h-80">
      <div
        ref={boardRef}
        className={cn(
          "absolute inset-0 scrollbar-none overflow-auto overscroll-contain",
          edges.start && edges.end && "mask-x-from-94%",
          edges.start && !edges.end && "mask-l-from-94%",
          !edges.start && edges.end && "mask-r-from-94%",
        )}
        onDragEnd={endDrag}
      >
        <div className="flex min-h-full w-max gap-3 px-2 pb-16">
          {props.groups.map((group, index) => (
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- a drop target for dragged cards; the selection bar moves tasks by keyboard
            <section
              key={group.id}
              aria-label={group.label}
              data-slot="board-column"
              data-over={over === group.id || undefined}
              onDragEnter={(event) => {
                if (event.dataTransfer.types.includes(dragType)) setOver(group.id)
              }}
              onDragOver={(event) => {
                if (!event.dataTransfer.types.includes(dragType)) return
                event.preventDefault()
                event.dataTransfer.dropEffect = "move"
              }}
              onDrop={(event) => {
                event.preventDefault()
                const taskId = event.dataTransfer.getData(dragType)
                endDrag()
                if (taskId && !group.tasks.some((task) => task.id === taskId))
                  props.onMove({ taskId, groupId: group.id })
              }}
              className="flex w-(--ui-board-column) shrink-0 flex-col gap-(--ui-space-sm) rounded-(--ui-r-card) p-0 transition-colors duration-150 ease-out data-over:bg-(--ui-hover) data-over:outline data-over:outline-ring/60 data-over:outline-dashed"
            >
              <header className="flex h-(--ui-toolbar) items-center gap-(--ui-gutter) ps-(--ui-gutter) pe-(--ui-space-xs) text-sm">
                <group.icon className="size-4 text-muted-foreground" />
                <h2 className="truncate ui-leading-tight font-medium ui-ink-primary">{group.label}</h2>
                <span className="text-sm/[1.4] text-muted-foreground tabular-nums">{group.tasks.length}</span>
                <GroupAction group={group} className="ml-auto" />
              </header>
              <div className="flex min-h-16 flex-1 flex-col gap-2">
                <TaskBatches
                  items={group.tasks}
                  size={8}
                  first={index === 0}
                  className="flex flex-col gap-2"
                  preview={(task) => <CardBody key={task.id} {...names.task(task)} show={card.show} preview />}
                >
                  {(task) => (
                    <BoardCard key={task.id} {...names.task(task)} {...card} dragging={dragging === task.id} />
                  )}
                </TaskBatches>
              </div>
            </section>
          ))}
        </div>
      </div>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-14 bg-linear-to-t from-background to-transparent"
      />
    </div>
  )
}
