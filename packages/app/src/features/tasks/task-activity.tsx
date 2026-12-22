import { Loading } from "@ren/ui/loading"
import { RelativeTime } from "@ren/util/relative-time"
import { cn } from "cn"
import { useRef, useState } from "react"
import { Iterable } from "effect"
import type { TaskCommentInfo, TaskEventInfo, TaskInfo } from "@ren/client"
import {
  IconArchive,
  IconArrowRight,
  IconArrowUp,
  IconCheck,
  IconChevronRight,
  IconCirclePlus,
  IconFlagCheck,
  IconHandStop,
  IconLink,
  IconMessage,
  IconPencil,
  IconPlayerStopFilled,
  IconSubtask,
  IconTag,
  IconArrowBackUp,
} from "@tabler/icons-react"
import { IconAgent, IconPaperclip } from "@ren/ui/heroicons"
import { useMutation, useQuery } from "@tanstack/react-query"
import { ChatReact } from "@ren/chat/react"
import { Tasks } from "@ren/client/react"
import { Session } from "@ren/schema/session"
import { TaskEvent } from "@ren/schema/task-event"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@ren/ui/input-group"
import { FileDrop } from "../../platform/file-drop.js"
import { Keyboard } from "../../platform/keyboard.js"
import { formatDateTime } from "@ren/ui/time"
import { PersonAvatar } from "../../components/person-avatar.js"
import { ActionButton } from "../../components/action-form.js"
import { Item, ItemHeader } from "@ren/ui/item"
import { Button } from "@ren/ui/button"
import { Spinner } from "@ren/ui/spinner"
import { Trace, TraceIcon, TraceLine, TraceTitle } from "@ren/ui/trace"
import { StatusGlyph } from "../../components/task-meta.js"
import { driveFile } from "../../components/drive-file.js"
import { Markdown } from "../../components/markdown.js"
import { MarkdownEditor } from "../../components/markdown-editor.js"
import { reportFailure } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import { useMe } from "../../lib/use-me.js"
import { useNow } from "../../lib/use-now.js"
import { useTaskUploads } from "../../lib/task-files.js"
import { TaskView } from "./task-view.js"
import { RetryLoad } from "../../components/empty-state.js"

type OpenSession = { onOpenSession: (sessionId: string) => void }

const when = (at: string) => (
  <time dateTime={at} title={formatDateTime(at)}>
    {RelativeTime.format(at)}
  </time>
)

const marks = {
  created: <IconCirclePlus />,
  assigned: <IconArrowRight />,
  review_requested: <IconHandStop />,
  finished: <IconFlagCheck />,
  field: <IconPencil />,
  label: <IconTag />,
  link: <IconLink />,
  parent: <IconSubtask />,
  archived: <IconArchive />,
  approved: <IconCheck />,
  changes_requested: <IconArrowBackUp />,
}

function mark(data: Exclude<TaskEventInfo["data"], { _tag: "started" }>) {
  if (data._tag === "status") return <StatusGlyph status={data.to} />
  return marks[data._tag === "reviewed" ? data.decision : data._tag]
}

const caption = "ui-caption ui-leading-compact font-normal"

function StopSession(props: { sessionId: string; agent: string }) {
  const sessionId = Session.ID.make(props.sessionId)
  const stop = ChatReact.useAction(sessionId, (opened) => opened.stop(sessionId))
  const action = useMutation({
    mutationFn: () => stop(),
    networkMode: "always",
    onError: reportFailure("Couldn’t stop the session"),
  })
  return (
    <ActionButton
      variant="outline"
      size="sm"
      aria-label={`Stop ${props.agent}’s session`}
      pending={action.isPending}
      className="absolute top-(--ui-space-sm) right-(--ui-gutter)"
      onClick={() => action.mutate()}
    >
      {action.isPending ? null : <IconPlayerStopFilled data-icon="inline-start" />}
      Stop
    </ActionButton>
  )
}

function SessionCard(
  props: OpenSession & { event: TaskEventInfo; sessionId: string; agentId: string; names: TaskView.Names },
) {
  const session = RouterContext.useRead(
    (api) => api.session.get,
    { idOrSlug: props.sessionId },
    {
      retry: false,
      refetchInterval: (query) => (query.state.data?.status === "busy" ? Tasks.refreshEvery : false),
    },
  )
  const busy = session.data?.status === "busy"
  const agent = props.names.agent(props.agentId) ?? "Agent"
  return (
    <div data-slot="session-card" className="relative flex">
      <Button
        variant="outline"
        aria-label={`Open ${agent}’s session`}
        onClick={() => props.onOpenSession(props.sessionId)}
        className="h-auto flex-1 flex-col items-stretch gap-0 overflow-hidden p-0 text-left whitespace-normal"
      >
        <span className="flex items-center gap-2 border-b border-(--ui-line-2) px-(--ui-space-xl) py-(--ui-gutter) text-sm">
          <IconMessage className="text-muted-foreground" />
          <span className="font-medium">{agent}</span>
          <span className="ui-caption">
            started by {props.names.actor(props.event.actor)} · {when(props.event.createdAt)}
          </span>
        </span>
        <span className="flex items-center gap-2 px-(--ui-space-xl) py-(--ui-gutter) text-sm">
          {busy ? (
            <Spinner className="size-3.5 text-chart-2" />
          ) : (
            <span aria-hidden className="mx-0.75 size-2 shrink-0 rounded-full bg-muted-foreground/60" />
          )}
          <span className={busy ? "text-foreground" : "text-muted-foreground"}>
            {session.data ? { busy: "Working", idle: "Finished" }[session.data.status] : "Session"}
          </span>
          <span className="min-w-0 flex-1 truncate">{session.data?.title}</span>
          <IconChevronRight className="shrink-0 text-muted-foreground" />
        </span>
      </Button>
      {busy ? <StopSession sessionId={props.sessionId} agent={agent} /> : null}
    </div>
  )
}

function CommentCard(props: { comment: TaskCommentInfo; names: TaskView.Names; now: number }) {
  const author = props.comment.author
  const name = props.names.actor(author)
  return (
    <Item
      variant="outline"
      data-comment=""
      className={cn(
        "items-start gap-(--ui-space-sm) bg-(--ui-raised) px-(--ui-space-2xl) py-(--ui-space-xl)",
        props.now - Date.parse(props.comment.createdAt) < 10_000 &&
          "animate-in duration-200 ease-out fade-in-0 slide-in-from-bottom-1 motion-reduce:slide-in-from-bottom-0",
      )}
    >
      <ItemHeader className="justify-start gap-2">
        {author.agentId ? (
          <IconAgent />
        ) : (
          <PersonAvatar name={name} image={props.names.member(author.userId)?.image} size={4} />
        )}
        <span className="min-w-0 font-medium [overflow-wrap:anywhere] ui-ink-primary">{name}</span>
        <span className="shrink-0 ui-caption">{when(props.comment.createdAt)}</span>
      </ItemHeader>
      <Markdown
        driveFile={driveFile}
        videos
        className="w-full text-md/6 [&_h1]:text-base [&_h2]:text-base [&_h3]:text-md"
      >
        {props.comment.body}
      </Markdown>
    </Item>
  )
}

function CommentComposer(props: { task: TaskInfo }) {
  const user = useMe().user
  const create = RouterContext.useAction((api) => api["task-comment"].create)
  const upload = useTaskUploads()
  const picker = useRef<HTMLInputElement>(null)
  const [body, setBody] = useState("")
  const [sent, setSent] = useState(0)
  const text = body.trim()
  const disabled = create.isPending || !text
  const send = () => {
    if (disabled) return
    const onSuccess = () => {
      setBody("")
      setSent((count) => count + 1)
    }
    const onError = reportFailure("Couldn’t post the comment")
    create.mutate({ taskId: props.task.id, body: text }, { onSuccess, onError })
  }
  return (
    <InputGroup
      data-composer="comment"
      className="relative h-auto rounded-xl focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50"
      onKeyDownCapture={Keyboard.submit(send)}
    >
      <span className="pointer-events-none absolute start-(--ui-space-xl) top-3.5">
        <PersonAvatar name={user.name} image={user.image} size={5} />
      </span>
      <MarkdownEditor
        key={sent}
        value=""
        label="Comment"
        placeholder="Leave a comment…"
        media={upload && ((files) => upload(props.task, files))}
        onChange={setBody}
        className="w-full"
        footer={(attach) => (
          <InputGroupAddon
            align="block-end"
            className="absolute right-0 bottom-0 w-auto gap-(--ui-space-sm) p-0 pr-(--ui-space-lg) pb-(--ui-space-lg)"
          >
            {upload ? (
              <>
                <InputGroupButton
                  size="icon-xs"
                  aria-label="Attach files"
                  data-composer-attach=""
                  onClick={() => picker.current?.click()}
                >
                  <IconPaperclip />
                </InputGroupButton>
                <InputGroupInput ref={picker} {...FileDrop.input(attach)} />
              </>
            ) : null}
            <InputGroupButton
              variant={text ? "default" : "ghost"}
              size="icon-xs"
              aria-label="Post comment"
              data-composer-send=""
              disabled={disabled}
              onClick={send}
            >
              <IconArrowUp />
            </InputGroupButton>
          </InputGroupAddon>
        )}
      />
    </InputGroup>
  )
}

export function TaskActivity({ task, onOpenSession }: OpenSession & { task: TaskInfo }) {
  const { client } = RouterContext.useRouterContext()
  const names = TaskView.useNames()
  const now = useNow()
  const activity = useQuery(Tasks.activity(client, task.id))
  const runs = Iterable.groupWith(activity.data ?? [], (a, b) => a.type === "event" && b.type === "event")
  const blocks = Array.from(runs, (run) => {
    const first = run[0]
    if (first.type === "comment") return <CommentCard key={first.id} comment={first.comment} names={names} now={now} />
    return (
      <Trace key={first.id} className="relative before:absolute before:w-px before:bg-(--ui-line-2)">
        {run.map((item) => {
          if (item.type !== "event") return null
          const event = item.event
          const data = event.data
          if (data._tag === "started")
            return <SessionCard key={event.id} event={event} {...data} names={names} onOpenSession={onOpenSession} />
          const note = TaskEvent.note(data)
          return (
            <div key={event.id} className="flex flex-col gap-1.5">
              <TraceLine className="items-start">
                <TraceIcon className="relative">{mark(data)}</TraceIcon>
                <TraceTitle className={cn(caption, "[overflow-wrap:anywhere] whitespace-normal")}>
                  {names.actor(event.actor)} {TaskEvent.describe(data, names)}{" "}
                  <span className="text-muted-foreground">· {when(event.createdAt)}</span>
                </TraceTitle>
              </TraceLine>
              {note ? (
                <Markdown source="user" className="-mt-(--ui-space-xs) mb-(--ui-space-sm)">
                  {note}
                </Markdown>
              ) : null}
            </div>
          )
        })}
      </Trace>
    )
  })
  return (
    <section data-slot="task-activity" className="flex flex-col gap-(--ui-space-xl)">
      <h2 className="text-md font-semibold ui-ink-primary">Activity</h2>
      {activity.isPending ? (
        <Loading label="Loading task activity">
          <Trace>
            <TraceLine className="items-start">
              <TraceIcon>
                <IconAgent />
              </TraceIcon>
              <TraceTitle className={caption}>Task activity</TraceTitle>
            </TraceLine>
          </Trace>
        </Loading>
      ) : null}
      {activity.isError ? <RetryLoad resource="task activity" query={activity} className="items-start" /> : null}
      <div className="flex flex-col gap-(--ui-gutter)">
        {blocks}
        {task.canUpdate ? (
          <div className="pt-4">
            <CommentComposer task={task} />
          </div>
        ) : null}
      </div>
    </section>
  )
}
