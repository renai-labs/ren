import { useState, type RefObject } from "react"
import { Family } from "@ren/chat"
import { Session } from "@ren/schema/session"
import { IconArrowLeft, IconPlayerStopFilled } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Dropdown, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel } from "@ren/ui/dropdown-menu"
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@ren/ui/message-scroller"
import { Spinner } from "@ren/ui/spinner"
import { cn } from "cn"
import { ActivityClock, Elapsed } from "../../components/activity-row.js"
import { useWhen } from "../../lib/use-when.js"
import { customAgent, useStopWork } from "./chat-view.js"
import { workGroups, workKinds } from "./tool-icons.js"
import { useShellRun } from "./use-shell-run.js"

export type ActivityAlign = keyof typeof placement

const placement = {
  left: { align: "start", className: "justify-start" },
  center: { align: "center", className: "justify-center" },
  right: { align: "end", className: "justify-end" },
} as const

type WorkItem = { item: Family.Activity; work: ReturnType<typeof useStopWork> }

const commandLabel = { dir: "ltr", className: "min-w-0 flex-1 truncate font-mono text-xs/5" }
const agentLabel = { className: "min-w-0 flex-1 truncate" }

function Row({ item, work, onSelect }: WorkItem & { onSelect: () => void }) {
  const stop = Family.stoppable(item) ? () => void work.stop(item) : undefined
  const stopping = work.stopping.has(item.key)
  const subagent = item.type === "subagent"
  const kind = workKinds[item.type]
  const agent = subagent ? customAgent(item.agent) : undefined
  return (
    // ast-grep-ignore: require-item-group -- ActivityPill puts each row inside its group
    <DropdownMenuItem
      closeOnClick={subagent && item.id !== undefined}
      onClick={onSelect}
      onKeyDown={(event) => {
        if ((event.key !== "Delete" && event.key !== "Backspace") || !stop) return
        event.preventDefault()
        stop()
      }}
    >
      <kind.icon className="text-muted-foreground" />
      <span {...(subagent ? agentLabel : commandLabel)}>{item.label || kind.label}</span>
      {agent ? <span className="shrink-0 text-xs text-muted-foreground">{agent}</span> : null}
      <span className="relative flex h-5 w-14 shrink-0 items-center justify-end">
        {stopping ? (
          <Spinner className="size-3.5" aria-label="Stopping" />
        ) : (
          <Elapsed
            started={item.started}
            className={stop && "group-hover/dropdown-menu-item:invisible group-focus/dropdown-menu-item:invisible"}
          />
        )}
        {stop && !stopping ? (
          <Button
            variant="ghost"
            size="icon-sm"
            tabIndex={-1}
            aria-label={kind.stop}
            className="absolute inset-y-0 right-0 hidden size-5 group-hover/dropdown-menu-item:flex group-focus/dropdown-menu-item:flex [&_svg:not([class*='size-'])]:size-3.5"
            onPointerDown={(event) => {
              event.preventDefault()
              event.stopPropagation()
            }}
            onClick={(event) => {
              event.stopPropagation()
              stop()
            }}
          >
            <IconPlayerStopFilled />
          </Button>
        ) : null}
      </span>
    </DropdownMenuItem>
  )
}

function ShellView(props: WorkItem & { root: Session.ID; onBack: () => void }) {
  const { item, work } = props
  const stopping = work.stopping.has(item.key)
  const run = useShellRun(props.root, item)
  const end = run.end
  return (
    <>
      <DropdownMenuGroup className="flex items-center gap-2 border-b px-1 pb-1">
        <DropdownMenuItem
          aria-label="Back to background work"
          closeOnClick={false}
          className="size-6 shrink-0 justify-center p-0"
          onClick={props.onBack}
        >
          <IconArrowLeft />
        </DropdownMenuItem>
        <span {...commandLabel}>{item.label}</span>
        <Elapsed started={item.started} completed={end && run.completed} />
        {end ? (
          <output className={cn("px-2 text-xs", end.failed ? "text-destructive" : "text-muted-foreground")}>
            {end.text}
          </output>
        ) : (
          <DropdownMenuItem
            closeOnClick={false}
            disabled={stopping}
            className="h-6 shrink-0 gap-1.5 px-2 text-xs text-destructive data-highlighted:text-destructive [&_svg:not([class*='size-'])]:size-3"
            onClick={() => void work.stop(item)}
          >
            <IconPlayerStopFilled />
            {stopping ? "Stopping…" : "Stop"}
          </DropdownMenuItem>
        )}
      </DropdownMenuGroup>
      <MessageScrollerProvider autoScroll>
        <MessageScroller className="h-60">
          <MessageScrollerViewport>
            <MessageScrollerContent>
              <MessageScrollerItem messageId="output">
                {run.tail ? (
                  <div className="font-mono text-xs/5 wrap-break-word whitespace-pre-wrap">{run.tail}</div>
                ) : (
                  <span className="text-xs text-muted-foreground">{end ? "No output" : "No output yet"}</span>
                )}
              </MessageScrollerItem>
            </MessageScrollerContent>
          </MessageScrollerViewport>
        </MessageScroller>
      </MessageScrollerProvider>
    </>
  )
}

export function ActivityPill(props: {
  root: Session.ID
  items: ReadonlyArray<Family.Activity>
  align: ActivityAlign
  composer: RefObject<HTMLElement | null>
  onOpenChild: (id: Session.ID) => void
}) {
  const [view, setView] = useState<"list" | Family.Activity>()
  const shell = view === "list" ? undefined : view
  const [interrupted, setInterrupted] = useState<ReadonlySet<string>>(() => new Set())
  const work = useStopWork(
    props.root,
    { shell: "Could not kill the shell command", subagent: "Could not interrupt the subagent" },
    (id) => setInterrupted((current) => new Set([...current, id])),
  )
  const items = props.items.filter((item) => item.sessionID === undefined || !interrupted.has(item.sessionID))
  const [resting, setResting] = useState(items.length > 0)
  const visible = items.length > 0 || shell !== undefined
  if (!visible && resting) setResting(false)
  useWhen({
    condition: view === "list" && !visible,
    run: () => {
      setView(undefined)
      props.composer.current?.querySelector<HTMLElement>("textarea")?.focus()
    },
  })
  if (!visible) return null
  const select = (item: Family.Activity) => {
    if (item.id === undefined) return
    if (item.type === "subagent") props.onOpenChild(Session.ID.make(item.id))
    else setView(item)
  }
  const panel = () =>
    workGroups(items).map(({ kind, runs }) => (
      <DropdownMenuGroup key={kind}>
        <DropdownMenuLabel className="flex gap-1.5">
          {workKinds[kind].label}s<span className="tabular-nums">{runs.length}</span>
        </DropdownMenuLabel>
        {runs.map((item) => (
          <Row key={item.key} item={item} work={work} onSelect={() => select(item)} />
        ))}
      </DropdownMenuGroup>
    ))
  const summary = Family.summary(items)
  const { align, className } = placement[props.align]
  return (
    <div className={cn("flex min-w-0", className)}>
      <Dropdown
        root={{ open: view !== undefined, onOpenChange: (next) => setView(next ? (view ?? "list") : undefined) }}
        trigger={
          <Button
            data-chat-part="activity-pill"
            variant="outline"
            size="sm"
            aria-label={summary}
            className={cn(
              "max-w-full rounded-full text-muted-foreground tabular-nums duration-150 ease-out motion-reduce:animate-none",
              !resting && "animate-in fade-in-0",
            )}
          >
            <Spinner className="size-3.5" aria-hidden />
            <span className="truncate">{summary}</span>
          </Button>
        }
        side="top"
        align={align}
        aria-label={summary}
        className="w-96 max-w-(--available-width)"
      >
        <ActivityClock>
          {shell ? <ShellView item={shell} work={work} root={props.root} onBack={() => setView("list")} /> : panel()}
        </ActivityClock>
      </Dropdown>
    </div>
  )
}
