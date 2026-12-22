import { ActionForm, actionButton, TextareaField } from "../../components/action-form.js"
import { Keyboard } from "../../platform/keyboard.js"
import { Tasks } from "@ren/client/react"
import { Task } from "@ren/schema/task"
import { SessionSheet } from "../../components/session-sheet.js"
import { SkeletonRows } from "../../components/page.js"
import { RetryLoad } from "../../components/empty-state.js"
import { Breadcrumb } from "../../components/breadcrumb.js"
import { useRef, useState } from "react"
import type { TaskInfo, TaskReviewInput } from "@ren/client"
import { keepPreviousData, useSuspenseQuery } from "@tanstack/react-query"
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronDown,
  IconHandStop,
  IconHistory,
  IconMessage,
  IconPlayerPlay,
  IconPlus,
  IconSubtask,
} from "@tabler/icons-react"
import { Button, IconButton } from "@ren/ui/button"
import { Spinner } from "@ren/ui/spinner"
import { Dialog, DialogPanel, DialogFooter } from "@ren/ui/dialog"
import { reportFailure } from "../../lib/errors.js"
import { useNow } from "../../lib/use-now.js"
import { RowMenu } from "../../components/row-menu.js"
import { PopoverPanel } from "@ren/ui/popover"
import { Separator } from "@ren/ui/separator"
import { Textarea } from "@ren/ui/textarea"
import { Markdown } from "../../components/markdown.js"
import { StatusGlyph } from "../../components/task-meta.js"
import { pickerPageSize } from "../../lib/pagination.js"
import { RouterContext } from "../../lib/router-context.js"
import { TaskLink, TasksLink } from "./task-scope.js"
import { useAgents } from "../../lib/use-agents.js"
import { DriveSpace } from "../../components/drive-file.js"
import { MarkdownEditor } from "../../components/markdown-editor.js"
import { useTaskUploads } from "../../lib/task-files.js"
import { SubtaskProgress, TaskLabels, TaskRow } from "./task-row.js"
import { useSpaces } from "../../lib/use-spaces.js"
import { TaskView } from "./task-view.js"
import { Preference } from "../../lib/preference.js"
import { Picker } from "../../components/picker.js"
import { TaskActivity } from "./task-activity.js"
import { TaskActions } from "./task-actions.js"
import { PropertySection, TaskLinkSections } from "./task-links.js"
import { taskControls } from "../../components/task-pickers.js"
import { SubtaskComposer } from "../../components/new-task-dialog.js"
import { cn } from "cn"
import { TaskLayout } from "../../components/task-layout.js"

type Sessions = { onOpenSession: (session: string | undefined) => void }
type SessionActions = Sessions & { task: TaskInfo }
type Editable = { task: TaskInfo; edit: ReturnType<typeof TaskActions.useEdit> }

export function TaskPage(props: Sessions & { taskId: string; sessionId: string | undefined }) {
  const detail = RouterContext.useDetail((api) => api.task, props.taskId, Tasks.allKey())
  const task = useSuspenseQuery({ ...detail, refetchInterval: Tasks.refreshEvery }).data
  const edit = TaskActions.useEdit(task.id)
  const detailProps = { task, edit, onOpenSession: props.onOpenSession }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TaskHeader {...detailProps} />
      <div className={TaskLayout.scroller}>
        <div className={TaskLayout.body}>
          <TaskArticle {...detailProps} />
          <TaskProperties {...detailProps} />
        </div>
      </div>
      <SessionSheet
        sessionId={props.sessionId}
        onClose={() => props.onOpenSession(undefined)}
        title="Task session"
        description="Chat with the agent working on this task."
      >
        {props.sessionId && task.humanReview ? <ReviewNotice task={task} /> : null}
      </SessionSheet>
    </div>
  )
}

function TaskDescription(props: { task: TaskInfo; onChange: (description: string | null) => void }) {
  const upload = useTaskUploads()
  const description = props.task.description ?? ""
  if (!description && !props.task.canUpdate) return null
  return (
    <MarkdownEditor
      key={description}
      value={description}
      label="Task description"
      placeholder="Add description…"
      editable={props.task.canUpdate}
      media={props.task.canUpdate && upload ? (files) => upload(props.task, files) : undefined}
      onCommit={(next) => props.onChange(next.trim() || null)}
    />
  )
}

function useReview(task: TaskInfo, decision: "request" | "changes_requested") {
  const review = RouterContext.useAction((api) => api.task.review)
  const request = decision === "request"
  const { overlay, input, text, setError, reset } = TaskActions.usePrompt()
  const send = (payload: TaskReviewInput["payload"], onSuccess?: () => void) => {
    if (review.isPending) return
    const onError = reportFailure(request ? "Couldn’t request a review" : "Couldn’t send the review")
    review.mutate({ id: task.id, payload }, { ...(onSuccess && { onSuccess }), onError })
  }
  const submit = () => {
    if (!text) return setError(`Say what to ${request ? "review" : "change"}.`)
    send(request ? { humanReview: true, reason: text } : { humanReview: false, decision, comment: text }, reset)
  }
  const placement = request ? {} : { size: "sm" as const, className: "self-end" }
  const submitButton = (
    <Button type="submit" disabled={review.isPending} {...placement}>
      {request ? "Request review" : "Send to agent"}
    </Button>
  )
  const form = (
    <ActionForm className={cn("flex flex-col", request ? "gap-4" : "gap-3")} onSubmit={submit}>
      <TextareaField
        {...input}
        label={request ? "What should the reviewer look at?" : "What should change?"}
        className="min-h-24"
        placeholder={request ? "Check the rollback plan before the migration runs." : "Keep the existing index name."}
        onKeyDown={Keyboard.submit(submit)}
      />
      {request ? <DialogFooter>{submitButton}</DialogFooter> : submitButton}
    </ActionForm>
  )
  const approve = () => send({ humanReview: false, decision: "approved" })
  return { overlay, form, pending: review.isPending, approve }
}

function ParentPicker({ task, edit, trigger, children }: Editable & Picker.Trigger) {
  const { overlay, remote, text: search } = TaskActions.usePrompt()
  const input = {
    ...Tasks.listInput(undefined, task.spaceId),
    ...(search && { search }),
    page: 1,
    pageSize: pickerPageSize,
  }
  const roots = RouterContext.useRead((api) => api.task.list, input, {
    enabled: overlay.open,
    placeholderData: keepPreviousData,
  })
  const choices = (roots.data?.items ?? [])
    .filter((each) => each.id !== task.id)
    .map((each) => ({
      id: each.id,
      name: each.title,
      icon: <StatusGlyph status={each.status} />,
      content: (
        <>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{each.identifier}</span>
          <span className="truncate">{each.title}</span>
        </>
      ),
    }))
  const choose = (value: string) => {
    overlay.onOpenChange(false)
    edit.change({ parentId: value === "none" ? null : value })
  }
  return (
    <PopoverPanel root={overlay} trigger={trigger} label={children} align="start" className="w-80 gap-0 p-0">
      <Picker.Options
        label="Parent"
        search="Search tasks…"
        empty="No task matches."
        value={task.parent?.id ?? "none"}
        remote={remote}
        choices={search ? choices : [{ id: "none", name: "No parent" }, ...choices]}
        onChange={choose}
      />
    </PopoverPanel>
  )
}

function SessionState(props: { state: string | undefined }) {
  if (props.state !== "working" && props.state !== "failed") return null
  const failed = props.state === "failed"
  const Icon = failed ? IconAlertTriangle : Spinner
  return (
    <span className={cn("flex items-center gap-1.5 text-sm", failed ? "text-destructive" : "text-muted-foreground")}>
      <Icon className="size-3.5" />
      {failed ? "Last run failed" : "Working"}
    </span>
  )
}

function StartMenu(props: SessionActions) {
  const task = props.task
  const start = TaskActions.useStart(task.id, (session) => {
    if (session) props.onOpenSession(session)
  })
  const state = task.session?.state
  const quiet = state === "working" || !Task.actionable.includes(task.status)
  const open = { icon: IconMessage, label: "Open session", onSelect: () => props.onOpenSession(task.session?.id) }
  if (!task.canUpdate && !task.session) return <span className="ml-auto" />
  const label = `Start a session for ${task.title}`
  return (
    <div className="ml-auto flex items-center gap-3">
      <SessionState state={state} />
      {task.canUpdate ? (
        <RowMenu
          label={label}
          trigger={<Button variant={quiet ? "outline" : "default"} aria-label={label} />}
          menuClassName="w-64"
          items={[
            { icon: IconPlus, label: "Start new session", disabled: start.pending, onSelect: () => start.run("new") },
            {
              icon: IconHistory,
              label: "Continue last session",
              disabled: !task.session || start.pending,
              onSelect: () => start.run("continue"),
            },
            ...(task.session ? [open] : []),
          ]}
        >
          <IconPlayerPlay />
          Start
        </RowMenu>
      ) : (
        <Button variant="outline" onClick={open.onSelect}>
          <open.icon />
          {open.label}
        </Button>
      )}
    </div>
  )
}

function TaskHeader(props: SessionActions) {
  const task = props.task
  const menu = useRef<HTMLButtonElement>(null)
  const review = useReview(task, "request")
  const items = TaskActions.useMenu(task, {
    label: "Request review",
    icon: IconHandStop,
    disabled: task.humanReview,
    onSelect: () => review.overlay.onOpenChange(true),
  })
  const label = `Actions for ${task.title}`
  const parent = task.parent
  const ancestors = [{ key: "tasks", content: <TasksLink>Tasks</TasksLink>, className: "" }]
  if (parent)
    ancestors.push({
      key: parent.id,
      className: "max-sm:hidden",
      content: (
        <TaskLink taskId={parent.id} title={parent.title}>
          <span className="max-w-32 truncate sm:max-w-60">{parent.title}</span>
        </TaskLink>
      ),
    })
  return (
    <Breadcrumb.Header className={TaskLayout.header}>
      <Breadcrumb.Root ancestors={ancestors}>
        <IconSubtask aria-label={task.identifier} className="size-4 shrink-0" />
        <span className="truncate">{task.title}</span>
      </Breadcrumb.Root>
      <StartMenu {...props} />
      <RowMenu
        label={label}
        menuClassName="w-44"
        items={items}
        finalFocus={menu}
        trigger={
          <Button ref={menu} variant="ghost" size="icon-sm" aria-label={label} className="text-muted-foreground" />
        }
      />
      <Dialog {...review.overlay}>
        <DialogPanel
          title={`Request a review of ${task.identifier}`}
          description="The task shows Needs review until a person approves it or asks for changes."
        >
          {review.form}
        </DialogPanel>
      </Dialog>
    </Breadcrumb.Header>
  )
}

function ParentLine(props: { parent: NonNullable<TaskInfo["parent"]> }) {
  const parent = RouterContext.useRead((api) => api.task.get, { idOrSlug: props.parent.id }).data
  const progress = parent?.subtasks
  return (
    <p className="-mt-(--ui-space-xl) flex min-w-0 items-center gap-2 ui-caption ui-leading-normal">
      <span className="shrink-0">Sub-task of</span>
      <TaskLink
        taskId={props.parent.id}
        title={`Open ${props.parent.identifier}`}
        className="flex min-w-0 items-center gap-1.5 rounded-md ui-text-small text-foreground transition-colors duration-150 ease-out hover:text-foreground/80"
      >
        {parent ? <StatusGlyph status={parent.status} /> : null}
        <span className="shrink-0 text-muted-foreground tabular-nums">{props.parent.identifier}</span>
        <span className="truncate font-medium">{props.parent.title}</span>
      </TaskLink>
      {progress?.total ? <SubtaskProgress {...progress} /> : null}
    </p>
  )
}

function TaskArticle(props: SessionActions & Editable) {
  const task = props.task
  return (
    <DriveSpace value={task.spaceId}>
      <article data-slot="task-article" className={TaskLayout.article}>
        <h1 className="sr-only">{task.title}</h1>
        <Textarea
          key={`title-${task.title}`}
          defaultValue={task.title}
          readOnly={!task.canUpdate}
          onKeyDown={(event) => {
            if (event.key === "Escape") event.currentTarget.value = task.title
            else if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault()
            else return
            event.currentTarget.blur()
          }}
          onBlur={(event) => {
            const title = event.currentTarget.value.trim()
            if (!title) event.currentTarget.value = task.title
            else if (title !== task.title) props.edit.set("title")(title)
          }}
          aria-label="Task title"
          data-task-title=""
          className={cn(TaskLayout.title, "min-h-0 shrink-0")}
        />
        {task.parent ? <ParentLine parent={task.parent} /> : null}
        {task.humanReview ? <ReviewNotice task={task} onOpenSession={props.onOpenSession} /> : null}
        <TaskDescription task={task} onChange={props.edit.set("description")} />
        {!task.parentId && (task.canUpdate || task.subtasks?.total) ? <SubtaskList task={task} /> : null}
        <Separator className="bg-(--ui-line-2)" />
        <TaskActivity {...props} />
      </article>
    </DriveSpace>
  )
}

function ReviewNotice(props: { task: TaskInfo; onOpenSession?: Sessions["onOpenSession"] }) {
  const task = props.task
  const review = useReview(task, "changes_requested")
  const agent = useAgents().agent(task.agentId)?.name
  const who = task.canUpdate ? "your go-ahead" : "a review"
  const session = task.session?.id
  const open = props.onOpenSession
  return (
    <div
      data-slot="review-banner"
      className="flex flex-col gap-1.5 ui-surface-card bg-card py-2.5 pr-2.5 pl-4 ui-text-small"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <IconHandStop className="size-4 shrink-0 text-chart-3" />
        <span className="min-w-0 grow basis-56 text-sm font-medium [overflow-wrap:anywhere]">
          {agent ? `${agent} is waiting for ${who}` : `Waiting for ${who}`}
        </span>
        <div className="ml-7 flex gap-2">
          {session && open ? actionButton("See details", () => open(session), { size: "sm" }) : null}
          {task.canUpdate ? (
            <PopoverPanel
              root={review.overlay}
              trigger={<Button size="sm" variant="outline" disabled={review.pending} />}
              label="Request changes"
              align="end"
              className="w-80 p-3"
            >
              {review.form}
            </PopoverPanel>
          ) : null}
          {task.canUpdate ? (
            <Button size="sm" disabled={review.pending} onClick={review.approve}>
              <IconCheck />
              Approve
            </Button>
          ) : null}
        </div>
      </div>
      {task.humanReviewReason ? (
        <Markdown source="user" className="pr-2 pl-7 text-sm text-muted-foreground">
          {task.humanReviewReason}
        </Markdown>
      ) : null}
    </div>
  )
}

function SubtaskList(props: { task: TaskInfo }) {
  const task = props.task
  const listed = RouterContext.useRead((api) => api.task.list, Tasks.subtasksInput(task.id), {
    refetchInterval: Tasks.refreshEvery,
  })
  const subtasks = listed.data?.items ?? []
  const progress = task.subtasks ?? { done: 0, total: 0 }
  const display = Preference.usePreference(TaskView.display)
  const row = TaskView.rows(TaskView.useNames(), subtasks, TaskView.scoped(display, task.spaceId).properties)
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState(true)
  const add = () => {
    setOpen(true)
    setAdding(true)
  }
  return (
    <section data-slot="subtasks" className="flex flex-col gap-(--ui-space-xs)">
      <div data-slot="subtasks-header" className="flex h-(--ui-ctl) items-center justify-between">
        <h2 className="flex">
          <Button
            variant="ghost"
            size="sm"
            data-toggle="subtasks"
            className="-ms-(--ui-gutter)"
            aria-expanded={open}
            onClick={() => setOpen((current) => !current)}
          >
            <IconChevronDown data-icon="inline-start" className="transition-[rotate] duration-100 ease-out" />
            Sub-tasks
            {progress.total ? <SubtaskProgress {...progress} className="ms-(--ui-space-sm)" /> : null}
          </Button>
        </h2>
        {task.canUpdate ? (
          <IconButton icon={IconPlus} aria-label="Add sub-task" aria-expanded={adding} onClick={add} />
        ) : null}
      </div>
      {open && listed.isPending && progress.total > 0 ? (
        <SkeletonRows count={Math.min(progress.total, 3)} label="Loading sub-tasks" />
      ) : null}
      {listed.isError ? <RetryLoad resource="sub-tasks" query={listed} className="items-start" /> : null}
      {open ? (
        <div data-slot="task-list" className="@container/tasks -mx-(--ui-gutter) flex flex-col gap-0">
          {subtasks.map((subtask) => (
            <TaskRow key={subtask.id} {...row(subtask)} />
          ))}
        </div>
      ) : null}
      {adding ? <SubtaskComposer parent={task} spaceId={task.spaceId} onClose={() => setAdding(false)} /> : null}
    </section>
  )
}

function TaskProperties(props: Editable & SessionActions) {
  const { task, edit } = props
  const space = useSpaces().spaceName(task.spaceId)
  const overdue = TaskActions.overdue(task, useNow())
  const enabled = task.links.some((link) => link.kind === "github_pr")
  const pulls = RouterContext.useRead((api) => api.link.task.pullRequests, { id: task.id }, { enabled })
  const links = task.canUpdate
    ? {
        onAdd: (url: string) => edit.change({ addLinks: [url] }),
        onRemove: (link: TaskInfo["links"][number]) => edit.change({ removeLinks: [link.id] }),
      }
    : undefined
  const labelled = task.labels.length > 0
  const controls = taskControls(task, edit.set, { overdue })
  const parent = (control: Picker.Trigger) => <ParentPicker {...control} {...props} />
  return (
    <aside aria-label="Task properties" data-slot="task-aside" className={TaskLayout.aside}>
      <PropertySection title="Properties">{controls.fields}</PropertySection>
      <TaskLinkSections links={task.links} pullRequests={pulls.data} edit={links} />
      <PropertySection title="Labels">
        <div className={cn("flex flex-wrap items-center", labelled ? "gap-(--ui-space-sm)" : "gap-1.5")}>
          <TaskLabels labels={task.labels} />
          {controls.labels}
        </div>
      </PropertySection>
      <PropertySection title="Space">{controls.space(space)}</PropertySection>
      <PropertySection title="Parent">
        {task.canUpdate && task.subtasks?.total ? (
          <p className="py-(--ui-space-xs) text-sm text-muted-foreground">
            A task with sub-tasks stays at the top level.
          </p>
        ) : (
          controls.render("Parent", task.parent?.title, <IconSubtask />, parent, {
            prompt: "Set parent",
            truncate: true,
          })
        )}
      </PropertySection>
      {task.createdBy.sessionId ? (
        <PropertySection title="Created in chat">
          <CreatedInProperty sessionId={task.createdBy.sessionId} onOpenSession={props.onOpenSession} />
        </PropertySection>
      ) : null}
    </aside>
  )
}

function CreatedInProperty(props: Sessions & { sessionId: string }) {
  const session = RouterContext.useRead((api) => api.session.get, { idOrSlug: props.sessionId }, { retry: false })
  return (
    <Button
      variant="ghost"
      className={TaskLayout.property}
      aria-label="Open the chat that created this task"
      onClick={() => props.onOpenSession(props.sessionId)}
    >
      <IconMessage />
      <span className={cn("truncate", !session.data && "text-muted-foreground")}>
        {session.data?.title ?? (session.isError ? "Chat unavailable" : "Loading chat…")}
      </span>
    </Button>
  )
}
