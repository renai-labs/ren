import { ActionForm, actionButton, SubmitButton, textInput } from "./action-form.js"
import { Tasks } from "@ren/client/react"
import { Breadcrumb } from "./breadcrumb.js"
import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react"
import { toast } from "@ren/ui/sonner"
import { IconMaximize, IconMinimize, IconX } from "@tabler/icons-react"
import { IconButton } from "@ren/ui/button"
import { cn } from "cn"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@ren/ui/dialog"
import { Switch } from "@ren/ui/switch"
import { useHeldFiles } from "../lib/task-files.js"
import type { SetTaskField } from "../lib/tasks.js"
import { Textarea } from "@ren/ui/textarea"
import { taskControls } from "./task-pickers.js"
import { TaskLayout } from "./task-layout.js"
import { useSpaces } from "../lib/use-spaces.js"
import { reportFailure } from "../lib/errors.js"
import { RouterContext } from "../lib/router-context.js"
import { Keyboard } from "../platform/keyboard.js"

// oxlint-disable-next-line ren/no-comments -- The editor (tiptap) is large and every page mounts this dialog for its shortcut, so it loads when a task form first opens.
const loadEditor = () => import("./markdown-editor.js")
const MarkdownEditor = lazy(() => loadEditor().then((module) => ({ default: module.MarkdownEditor })))
const preloadEditor = () => void loadEditor()

const isBareKey = (event: KeyboardEvent) =>
  !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.repeat && !event.isComposing

export function useNewTaskShortcut(onOpen: () => void) {
  Keyboard.useKeyDown((event) => {
    if (event.defaultPrevented || event.key.toLowerCase() !== "c" || !isBareKey(event) || Keyboard.typing(event.target))
      return
    if (event.target instanceof Element && event.target.closest("[role=dialog], [role=menu]")) return
    event.preventDefault()
    preloadEditor()
    onOpen()
  })
}

const sizes = {
  inline: { fallback: "min-h-6", editor: "[&_.tiptap]:min-h-6" },
  expanded: { fallback: "min-h-80", editor: "[&_.tiptap]:min-h-80" },
  dialog: { fallback: "min-h-20", editor: "[&_.tiptap]:min-h-20" },
}

function useTaskForm(defaultSpace: string, parentId: string | undefined, onCreated: () => void, onFailed?: () => void) {
  const titleRef = useRef<HTMLTextAreaElement>(null)
  const errorId = useId()
  const [created, setCreated] = useState(0)
  const held = useHeldFiles()
  const api = RouterContext.useRouterContext().api
  const write = RouterContext.useWrite()
  const [pending, setPending] = useState(false)
  const [draft, setDraft] = useState(() => Tasks.draft(defaultSpace))
  const spaceId = parentId ? defaultSpace : draft.spaceId || defaultSpace
  const [missing, setMissing] = useState(false)
  const set: SetTaskField = (key) => (value) => {
    if (key === "title") setMissing(false)
    setDraft((current) => ({
      ...current,
      [key]: value ?? Tasks.draft(spaceId)[key],
      ...(key === "spaceId" && { agentId: "none" }),
    }))
  }
  const onSubmit = () => {
    if (pending) return
    if (!draft.title.trim()) {
      setMissing(true)
      titleRef.current?.focus()
      return
    }
    const sent = draft
    const show = (next: Tasks.Draft) => {
      setDraft((current) => (next === sent && (current.title || current.description) ? current : next))
      setCreated((count) => count + 1)
    }
    const clear = () => {
      show(Tasks.draft(spaceId))
      onCreated()
    }
    // oxlint-disable-next-line ren/no-comments -- The dialog closes as the task is sent and comes back with what was typed if the server refuses it. A sub-task's form stays until its row is in the list under it.
    if (onFailed) clear()
    else setPending(true)
    void write(
      api.task.create,
      Tasks.createInput({ ...sent, description: held.without(sent.description) }, spaceId, parentId),
    )
      .then(
        (task) => {
          toast.success(`${task.identifier} created`)
          held.attach(task, sent.description)
          if (!onFailed) clear()
        },
        (error: unknown) => {
          if (onFailed) show(sent)
          onFailed?.()
          reportFailure(`Could not create the ${parentId ? "sub-task" : "task"}`)(error)
        },
      )
      .finally(() => setPending(false))
  }
  const fields = (size: keyof typeof sizes) => (
    <>
      <Textarea
        ref={titleRef}
        {...textInput("Task title", draft.title, set("title"))}
        placeholder="Task title"
        aria-invalid={missing || undefined}
        aria-describedby={missing ? errorId : undefined}
        data-task-title=""
        rows={1}
        className={cn(TaskLayout.title, size === "inline" ? "min-h-6" : "min-h-0")}
      />
      {missing ? (
        <p id={errorId} className="text-xs text-destructive">
          Give the task a title.
        </p>
      ) : null}
      <Suspense fallback={<div className={sizes[size].fallback} />}>
        <MarkdownEditor
          key={created}
          value={draft.description}
          label={size === "inline" ? "Sub-task description" : "Task description"}
          placeholder="Add description…"
          media={held.hold}
          onChange={set("description")}
          className={sizes[size].editor}
        />
      </Suspense>
    </>
  )
  const controls = taskControls({ ...draft, spaceId }, set)
  const chips = (className: string) => (
    <div data-slot="task-chips" className={cn("flex flex-wrap gap-(--ui-space-sm)", className)}>
      {controls.fields}
    </div>
  )
  const submit = { onSubmit, onKeyDownCapture: Keyboard.submitForm }
  return { titleRef, fields, chips, submit, spaceId, space: controls.space, pending }
}

export function NewTaskDialog(props: {
  trigger?: ReactElement | undefined
  children?: ReactNode
  spaceId?: string | undefined
  open?: boolean | undefined
  onOpenChange?: ((open: boolean) => void) | undefined
}) {
  const [own, setOwn] = useState<boolean>()
  const open = props.open ?? own
  const setOpen = props.onOpenChange ?? setOwn
  return (
    <Dialog open={open ?? false} onOpenChange={setOpen}>
      {props.trigger ? (
        <DialogTrigger render={props.trigger} onPointerEnter={preloadEditor} onFocus={preloadEditor}>
          {props.children}
        </DialogTrigger>
      ) : null}
      {open === undefined ? null : <NewTaskForm spaceId={props.spaceId} setOpen={setOpen} />}
    </Dialog>
  )
}

function NewTaskForm(props: { spaceId: string | undefined; setOpen: (open: boolean) => void }) {
  const [expanded, setExpanded] = useState(false)
  const [createMore, setCreateMore] = useState(false)
  const spaces = useSpaces()
  const form = useTaskForm(
    props.spaceId ?? spaces.joined.at(0)?.id ?? "",
    undefined,
    () => {
      if (!createMore) props.setOpen(false)
    },
    () => props.setOpen(true),
  )
  return (
    <DialogContent
      showCloseButton={false}
      initialFocus={form.titleRef}
      data-task-composer=""
      data-expanded={expanded || undefined}
      layout={expanded ? "full" : "wide"}
      flush
    >
      <div data-part="head" className="flex items-center gap-(--ui-space-xs)">
        <Breadcrumb.Root ancestors={[{ key: "space", content: form.space(spaces.spaceName(form.spaceId)) }]}>
          <DialogTitle>New task</DialogTitle>
        </Breadcrumb.Root>
        <DialogDescription className="sr-only">Give the task a title, then set its properties.</DialogDescription>
        <IconButton
          icon={expanded ? IconMinimize : IconMaximize}
          className="-mr-1 ml-auto text-muted-foreground"
          aria-label={expanded ? "Collapse task composer" : "Expand task composer"}
          onClick={() => setExpanded((current) => !current)}
        />
        <DialogClose
          render={<IconButton icon={IconX} className="text-muted-foreground" aria-label="Close task composer" />}
        />
      </div>
      <ActionForm className="flex min-w-0 flex-col" {...form.submit}>
        <div data-part="fields" className="flex flex-col gap-(--ui-space-sm)">
          {form.fields(expanded ? "expanded" : "dialog")}
        </div>
        {form.chips("px-(--ui-space-xl) pt-(--ui-space-4xl) pb-(--ui-space-xl)")}
        <div
          data-part="footer"
          className="flex items-center justify-end gap-(--ui-space-xl) px-(--ui-space-xl) pt-(--ui-space-xs) pb-(--ui-space-xl)"
        >
          {/* oxlint-disable-next-line jsx-a11y/label-has-associated-control -- the label wraps a Base UI Switch, which renders a button */}
          <label
            data-part="more"
            className="flex items-center gap-(--ui-gutter) text-xs font-normal text-muted-foreground"
          >
            <Switch checked={createMore} onCheckedChange={setCreateMore} />
            Create more
          </label>
          <SubmitButton pending={form.pending} disabled={!form.spaceId}>
            Create task
          </SubmitButton>
        </div>
      </ActionForm>
    </DialogContent>
  )
}

export function SubtaskComposer(props: {
  parent: { id: string; identifier: string }
  spaceId: string
  onClose: () => void
}) {
  const { titleRef, fields, chips, submit, pending } = useTaskForm(props.spaceId, props.parent.id, props.onClose)
  useEffect(() => titleRef.current?.focus(), [titleRef])
  return (
    <ActionForm
      aria-label={`New sub-task of ${props.parent.identifier}`}
      data-slot="subtask-composer"
      className="mt-2 flex min-w-0 flex-col gap-(--ui-gutter) ui-surface-card bg-(--ui-raised) p-(--ui-space-xl)"
      {...submit}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
        event.preventDefault()
        props.onClose()
      }}
    >
      {fields("inline")}
      <div className="flex flex-wrap items-center gap-2">
        {chips("pt-(--ui-space-xs)")}
        <div className="ml-auto flex items-center gap-2">
          {actionButton("Cancel", props.onClose, { size: "sm" })}
          <SubmitButton size="sm" pending={pending}>
            Create
          </SubmitButton>
        </div>
      </div>
    </ActionForm>
  )
}
