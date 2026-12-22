import { useRef, useState, type ComponentProps, type ReactNode } from "react"
import { Activity, Projection, TimelineDetail, TimelineText, ToolDisplay, ToolState, TranscriptBlocks } from "@ren/chat"
import type { Session } from "@ren/schema/session"
import type { SessionMessage } from "@ren/schema/session/message"
import {
  IconAlertCircle,
  IconChevronDown,
  IconChevronRight,
  IconMessage,
  IconPlayerStopFilled,
  IconTimeline,
} from "@tabler/icons-react"
import { DateTime, Struct } from "effect"
import { Button } from "@ren/ui/button"
import { CodeBlock, CodeBlockContent } from "@ren/ui/code-block"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@ren/ui/collapsible"
import { Link } from "@ren/ui/link"
import { scroller } from "@ren/ui/message-scroller"
import { Spinner } from "@ren/ui/spinner"
import { formatClock } from "@ren/ui/time"
import { cn } from "cn"
import { ActivityClock, Elapsed } from "../../components/activity-row.js"
import { ConfirmButton } from "../../components/confirm-dialog.js"
import { Markdown } from "../../components/markdown.js"
import { LinkIcon } from "../../components/markdown-link.js"
import { Workspace, WorkspaceEmpty } from "../../components/workspace-pending.js"
import { ChatPreferences } from "../../lib/chat-preferences.js"
import { ChatWorkspace } from "../../lib/chat-workspace.js"
import { Preference } from "../../lib/preference.js"
import { usePinToEnd } from "../../lib/use-pin-to-end.js"
import { childSession, customAgent, toolResult, useStopWork, useWork, type Run } from "./chat-view.js"
import { LineIcon } from "./live-activity.js"
import { useDisclosure } from "./message-actions.js"
import { ToolBlock, ToolDiffs } from "./steps.js"
import { SubagentThread } from "./subagent-thread.js"
import { useTerminalShells } from "./terminal-shells.js"
import { workGroups, workKinds } from "./tool-icons.js"
import { useShellRun } from "./use-shell-run.js"
import { changeSummary, toolChanges } from "./workspace-edits.js"
import type { WorkspaceProject } from "./workspace-project.js"

type Item = Extract<TranscriptBlocks.Step, { kind: "reasoning" | "tool" | "shell" | "text" }>
type Step = Extract<Item, { kind: "tool" | "shell" }>
type Turn = { id: string; prompt: string; at: number; items: Item[] }
type Go = (view: View) => void
const ownWork = "Ren’s own work"
const scrollPane = "min-h-0 flex-1 scrollbar-thin overflow-y-auto overscroll-contain px-4 py-3"

const isWork = (item: Item) => item.kind === "shell" || item.kind === "tool"

function useTimeline(props: WorkspaceProject.Chat, view: View) {
  const terminal = useTerminalShells(props.root)
  const detail = Preference.usePreference(ChatPreferences.timelineDetail)
  const commentary = Projection.commentary(props.messages)
  const itemsOf = (message: SessionMessage.Info): Item[] => {
    if (message.type === "shell" && detail.shell.placement !== "hidden")
      return [{ kind: "shell", key: message.id, message }]
    if (message.type !== "assistant") return []
    const streaming = !message.time.completed
    return message.content.flatMap((content, index): Item[] => {
      const category = TimelineDetail.category(content)
      if (category && detail[category].placement === "hidden") return []
      const key = `${message.id}:${index}`
      if (content.type === "reasoning")
        return [{ kind: "reasoning", key, content, running: streaming && !content.time?.completed }]
      if (content.type === "tool") return Activity.listed(content) ? [{ kind: "tool", key, tool: content }] : []
      const text = content.text.trim()
      return text && commentary.has(content) ? [{ kind: "text", key, text, streaming }] : []
    })
  }
  const turns: Turn[] = []
  for (const message of props.messages) {
    if (terminal.message(message)) continue
    const items = itemsOf(message)
    const last = message.type !== "user" && turns.at(-1)
    if (last) last.items.push(...items)
    else if (message.type === "user" || items.length) {
      const prompt = (message.type === "user" && message.text) || ownWork
      turns.push({ id: message.id, prompt, at: DateTime.toEpochMillis(message.time.created), items })
    }
  }
  const turn = turns.find((each) =>
    view.turn ? each.id === view.turn : view.step && each.items.some((item) => item.key === view.step),
  )
  const step = turn?.items.find((item): item is Step => item.key === view.step && isWork(item))
  return { turns, turn, step }
}

const lineOf = (item: Step): Activity.Line =>
  item.kind === "shell"
    ? { text: `Ran ${item.message.command}`, kind: "command" }
    : { ...Activity.of(item.tool), kind: ToolDisplay.kind(item.tool) }

type Trigger = Pick<ComponentProps<"button">, "onClick" | "aria-label" | "aria-expanded" | "children">

function ActivityLine({ icon, children, className, ...trigger }: Trigger & { icon: ReactNode; className: string }) {
  const body = (
    <>
      <span aria-hidden className="grid size-6 shrink-0 place-items-center text-muted-foreground">
        {icon}
      </span>
      {children}
    </>
  )
  const row = cn(
    "flex min-w-0 items-center gap-1.5",
    className,
    trigger.onClick &&
      "cursor-pointer rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
  )
  if (!trigger.onClick) return <div className={row}>{body}</div>
  return (
    // oxlint-disable-next-line react/forbid-elements -- a clickable activity line needs the same spacing as a static line
    <button type="button" {...trigger} className={row}>
      {body}
    </button>
  )
}

function StepTitle(props: Omit<Trigger, "children"> & { line: Activity.Line; running: boolean; url?: unknown }) {
  const { line, running, url, ...trigger } = props
  return (
    <ActivityLine
      {...trigger}
      icon={
        <LineIcon {...line} className="size-3.5">
          {typeof url === "string" && URL.canParse(url) ? (
            <LinkIcon href={url} streaming={false} className="size-4 shrink-0" />
          ) : null}
        </LineIcon>
      }
      className="text-sm text-muted-foreground aria-[expanded=false]:before:absolute aria-[expanded=false]:before:inset-0"
    >
      <span
        className={cn(
          "min-w-0 truncate ui-weight-normal ui-ink-secondary [text-decoration-color:var(--ui-line-3)]",
          trigger.onClick && "underline decoration-1 underline-offset-3 transition-colors",
          running && "shimmer motion-reduce:shimmer-none",
        )}
      >
        {line.text}
      </span>
    </ActivityLine>
  )
}

function ThinkingStep(props: { item: Extract<Item, { kind: "reasoning" }> }) {
  const { open, trigger } = useDisclosure()
  const { content, running } = props.item
  const text = content.text.trim()
  const time = content.time
  const duration = time?.completed
    ? TimelineText.duration(DateTime.toEpochMillis(time.completed) - DateTime.toEpochMillis(time.created))
    : undefined
  const thought = duration && duration !== "0s" ? `Thought for ${duration}` : "Thought"
  const line = { kind: "thinking" as const, text: running ? "Thinking" : thought }
  return (
    <>
      <StepTitle line={line} running={running} {...(text ? trigger : undefined)} />
      {text ? (
        <Markdown
          className={
            open
              ? "pl-7.5 text-sm/5 text-muted-foreground"
              : "max-h-15 overflow-hidden mask-b-from-40% pl-7.5 text-sm/5 text-muted-foreground/90 italic"
          }
        >
          {text}
        </Markdown>
      ) : null}
    </>
  )
}

function ToolStep({ item, turn, go }: { item: Step; turn: string; go: Go }) {
  const tool = item.kind === "tool" ? item.tool : undefined
  const line = lineOf(item)
  const url = tool?.name === "webfetch" ? ToolState.input(tool).url : undefined
  const files = tool ? toolChanges(tool) : []
  const open = () => {
    const meta = tool && line.kind === "agent" ? ToolState.metadata(tool) : undefined
    const child = childSession(meta?.sessionID ?? meta?.sessionId)
    go(child ? { turn, agent: { id: child, title: line.text } } : { step: item.key })
  }
  return (
    <>
      <div className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
        <StepTitle line={line} url={url} running={TranscriptBlocks.running(item)} onClick={open} />
        {files.length ? (
          <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{changeSummary(files)}</span>
        ) : null}
      </div>
      {tool ? <ToolReferences tool={tool} /> : null}
    </>
  )
}

function ToolReferences({ tool }: { tool: SessionMessage.Tool }) {
  const links = ToolDisplay.links(tool)
    .filter((link) => URL.canParse(link))
    .slice(0, 8)
  if (links.length)
    return (
      <div className="flex flex-wrap items-center gap-1 pt-1 pl-7.5">
        {links.map((link) => (
          <Link
            key={link}
            href={link}
            external
            appearance="plain"
            title={link}
            className="inline-flex max-w-56 items-center gap-1.5 rounded-md bg-muted py-0.5 pr-2 pl-1.5 text-xs text-foreground outline-none hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <LinkIcon href={link} streaming={false} className="size-3.5 shrink-0" />
            <span className="truncate">{new URL(link).hostname.replace(/^www\./u, "")}</span>
          </Link>
        ))}
      </div>
    )
  const answers = ToolDisplay.answers(tool)
  if (!answers.length) return null
  return (
    <div className="flex flex-col gap-1 pt-0.5 pl-7.5 text-sm text-muted-foreground">
      {answers.map((each) => (
        <span key={each.question} className="line-clamp-1">
          {each.question}: {each.answer}
        </span>
      ))}
    </div>
  )
}

function Steps({ turn, closed, listed, go }: { turn: Turn; closed: boolean; listed: ReadonlySet<string>; go: Go }) {
  const items = turn.items.filter((item) => item.kind !== "tool" || !listed.has(item.tool.id))
  return items.map((item, index) => (
    <div key={item.key} data-slot="activity-step" className="relative pb-(--ui-space-xs) ui-text-small">
      {!closed || index < items.length - 1 ? (
        <div aria-hidden className="absolute top-6 bottom-0 left-3 w-px -translate-x-1/2 bg-(--ui-line-2)" />
      ) : null}
      {item.kind === "reasoning" ? <ThinkingStep item={item} /> : null}
      {item.kind === "text" ? (
        <Markdown className="pl-7.5 text-sm/relaxed text-muted-foreground">{item.text}</Markdown>
      ) : null}
      {isWork(item) ? <ToolStep item={item} turn={turn.id} go={go} /> : null}
    </div>
  ))
}

const inputText = (tool: SessionMessage.Tool) => {
  const input = Struct.omit(ToolState.input(tool), ["activity"])
  const code = input.code
  return typeof code === "string" ? code : JSON.stringify(input, null, 2)
}

function StepDetail({ item }: { item: Step }) {
  const { command, error, output } =
    item.kind === "shell"
      ? { command: item.message.command, error: undefined, output: item.message.output?.output || "No output" }
      : toolResult(item.tool)
  const input = item.kind === "tool" && !command ? { output: inputText(item.tool) } : { command }
  return (
    <div className="flex flex-col gap-3">
      <ToolBlock heading="Input" {...input} />
      {item.kind === "tool" ? <ToolDiffs files={toolChanges(item.tool)} /> : null}
      {output ? <ToolBlock heading={error ? "Error" : "Output"} output={output} /> : null}
      {!output && TranscriptBlocks.running(item) ? (
        <p className="shimmer text-sm text-muted-foreground motion-reduce:shimmer-none">Running…</p>
      ) : null}
    </div>
  )
}

type SubagentRun = Extract<Run, { type: "subagent" }>
type Work = ReturnType<typeof useStopWork> & { open: (run: Run) => void }

const confirmations = {
  subagent: {
    title: "Stop all subagents?",
    description: "Every running subagent stops where it is. Ren gets what each one finished so far.",
    action: "Stop subagents",
  },
  shell: {
    title: "Stop all background commands?",
    description: "Every background command is killed. Its output so far stays readable.",
    action: "Stop commands",
  },
} as const

const stoppable = (run: Run) => run.running && Boolean(run.id)

function WorkSections(props: {
  root: Session.ID
  work: readonly Run[]
  tools: ReadonlySet<string> | undefined
  onOpen: (run: Run) => void
}) {
  const controls = useStopWork(props.root, {
    shell: "Could not stop the background command",
    subagent: "Could not stop the subagent",
  })
  const terminal = useTerminalShells(props.root)
  const detail = Preference.usePreference(ChatPreferences.timelineDetail)
  const groups = workGroups(
    props.work.filter((run) => {
      if (props.tools && (run.tool === undefined || !props.tools.has(run.tool))) return false
      if (run.type === "subagent") return detail.subagents.placement !== "hidden"
      return detail.shell.placement !== "hidden" && !terminal.has(run)
    }),
  )
  if (!groups.length) return null
  return (
    <ActivityClock>
      <div className="flex flex-col gap-3 pt-5">
        {groups.map((group) => (
          <Section key={group.kind} {...group} work={{ ...controls, open: props.onOpen }} />
        ))}
      </div>
    </ActivityClock>
  )
}

function Section({ kind, work, runs }: { kind: Run["type"]; work: Work; runs: readonly Run[] }) {
  const title = workKinds[kind].title
  const running = runs.filter(stoppable).length
  return (
    <Collapsible defaultOpen>
      <section aria-label={title} className="flex flex-col">
        <div className="flex h-7 items-center gap-2">
          <CollapsibleTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                className="group/trigger -ml-2 text-sm font-normal text-muted-foreground aria-expanded:bg-transparent aria-expanded:text-muted-foreground"
              />
            }
          >
            <span className="font-medium text-foreground/90">{title}</span>
            <span className="tabular-nums">{running ? `${running} running` : runs.length}</span>
            <IconChevronDown
              data-icon="inline-end"
              className="-rotate-90 transition-transform duration-150 ease-out group-aria-expanded/trigger:rotate-0 motion-reduce:transition-none"
            />
          </CollapsibleTrigger>
          {running ? (
            <ConfirmButton
              variant="ghost"
              size="sm"
              className="ml-auto text-muted-foreground"
              confirmation={confirmations[kind]}
              onConfirm={() => Promise.all(runs.filter(stoppable).map(work.stop))}
            >
              Stop all
            </ConfirmButton>
          ) : null}
        </div>
        <CollapsibleContent>
          <ul className="flex flex-col pt-1">
            {runs.map((run) => (
              <Row key={run.key} run={run} work={work} />
            ))}
          </ul>
        </CollapsibleContent>
      </section>
    </Collapsible>
  )
}

function agentStatus(run: SubagentRun) {
  if (run.needsInput) return "Needs your input"
  if (run.running) return run.activity ?? "Running"
  if (run.status === "failed") return "Failed"
  return run.status === "denied" ? "Not allowed" : "Done"
}

function ShellStatus(props: { end: ReturnType<typeof TimelineText.shellEnd> | undefined }) {
  return <span className={cn(props.end?.failed && "text-destructive")}>{props.end?.text ?? "Running"}</span>
}

function summary(run: Run, options: { stopping: boolean }) {
  if (run.type === "subagent") {
    const agent = customAgent(run.agent)
    const status = agentStatus(run)
    return {
      label: run.description,
      title: run.description,
      failed: run.status === "failed" || run.status === "denied",
      detail: agent ? `${agent} · ${status}` : status,
    }
  }
  const report = options.stopping ? { state: "cancelled" } : (run.report ?? {})
  const end = run.running ? undefined : TimelineText.shellEnd(report)
  const title = (
    <span dir="ltr" className="font-mono text-xs">
      {run.command}
    </span>
  )
  return { label: run.command, title, failed: end?.failed, detail: <ShellStatus end={end} /> }
}

function Row({ run, work }: { run: Run; work: Work }) {
  const stopping = work.stopping.has(run.key)
  const { label, title, detail, failed } = summary(run, { stopping })
  const Status = run.running ? Spinner : workKinds[run.type].icon
  const icon =
    run.type === "subagent" && run.needsInput ? (
      <IconAlertCircle className="size-3.5 text-chart-3" />
    ) : (
      <Status className={cn("size-3.5", !run.running && failed && "text-destructive")} />
    )
  return (
    <li className="group/row -mx-2 flex min-h-9 items-center gap-1 rounded-md px-2 transition-colors hover:bg-muted/60">
      <ActivityLine
        aria-label={`Open ${label}`}
        className="flex-1 py-1"
        icon={icon}
        onClick={run.id ? () => work.open(run) : undefined}
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="min-w-0 truncate text-sm text-foreground/90 group-hover/row:text-foreground">{title}</span>
          {detail ? <span className="min-w-0 truncate text-xs text-muted-foreground">{detail}</span> : null}
        </span>
      </ActivityLine>
      {run.running ? (
        <Elapsed className="shrink-0" started={run.started} />
      ) : (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {run.ended && TimelineText.duration(run.ended - run.started)}
        </span>
      )}
      {stoppable(run) ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Stop ${label}`}
          disabled={stopping}
          className="size-6 shrink-0 text-muted-foreground hover:text-destructive [&_svg:not([class*='size-'])]:size-3"
          onClick={() => void work.stop(run)}
        >
          {stopping ? <Spinner className="size-3.5" /> : <IconPlayerStopFilled />}
        </Button>
      ) : null}
    </li>
  )
}

export interface ShellReport {
  readonly id: string
  readonly command: string
  readonly ended: string
  readonly failed: boolean
  readonly output: string
}

type ShellTarget = { readonly id: string; readonly sessionID?: string | undefined; readonly command: string }

function ShellDetail(props: { root: Session.ID; shell: ShellTarget; report: ShellReport | undefined }) {
  const live = useShellRun(props.root, { sessionID: props.shell.sessionID, id: props.shell.id })
  const report = props.report
  const end = report ? { text: report.ended, failed: report.failed } : live.end
  return (
    <div className="flex flex-col gap-3">
      <CodeBlock size="sm">
        <CodeBlockContent wrap>{props.shell.command}</CodeBlockContent>
      </CodeBlock>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {end ? null : <Spinner className="size-3.5" />}
        <ShellStatus end={end} />
      </div>
      <CodeBlock size="sm">
        <CodeBlockContent wrap className="min-h-24">
          {live.output || report?.output || (
            <span className="text-muted-foreground">{end ? "No output" : "No output yet"}</span>
          )}
        </CodeBlockContent>
      </CodeBlock>
    </div>
  )
}

const preview = (text: string) => {
  const line = text.replaceAll(/\s+/gu, " ").trim()
  return line.length > 48 ? `${line.slice(0, 47)}…` : line
}

type View = {
  readonly turn?: string | undefined
  readonly step?: string
  readonly agent?: { id: Session.ID; title: string }
  readonly shell?: ShellReport | ShellTarget | undefined
}

type Request = { readonly id: string; readonly turn?: string | undefined; readonly shell?: ShellReport | undefined }

export function ActivityTab(props: WorkspaceProject.Chat & { request?: Request | undefined; running: boolean }) {
  const [view, setView] = ChatWorkspace.useView<View>(props.request, props.request ?? {})
  const { agent, shell } = view
  const timeline = useTimeline(props, view)
  const { turns, turn, step } = timeline
  const detail = shell ? preview(shell.command) : (agent?.title ?? (step && lineOf(step).text))
  const trail = [
    { key: "all", label: "All activity", target: {} },
    !shell && turn ? { key: "turn", label: preview(turn.prompt) || ownWork, target: { turn: turn.id } } : undefined,
    detail === undefined ? undefined : { key: "detail", label: detail, target: {} },
  ].filter((crumb) => crumb !== undefined)
  const body = () => {
    if (shell)
      return (
        <div className={scrollPane}>
          <ShellDetail root={props.root} shell={shell} report={"output" in shell ? shell : undefined} />
        </div>
      )
    if (agent)
      return (
        <SubagentThread
          root={props.root}
          child={agent.id}
          onOpenChild={(id) => setView({ turn: view.turn, agent: { id, title: "Subagent" } })}
        />
      )
    if (!turns.length)
      return (
        <WorkspaceEmpty title="Nothing yet" icon={<IconTimeline />}>
          Every step Ren takes in this chat shows up here.
        </WorkspaceEmpty>
      )
    return <ActivityBody root={props.root} {...timeline} running={props.running} go={setView} />
  }
  return (
    <div className={Workspace.pane}>
      <div {...Workspace.subbar()}>
        <nav aria-label="Activity location" className="flex min-w-0 items-center gap-1 text-sm">
          {trail.map((crumb, index) => (
            <span key={crumb.key} className="flex min-w-0 items-center gap-1">
              {index > 0 ? <IconChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /> : null}
              {index < trail.length - 1 ? (
                // oxlint-disable-next-line react/forbid-elements -- a breadcrumb link inside the panel
                <button
                  type="button"
                  className="min-w-0 cursor-pointer truncate rounded-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                  onClick={() => setView(crumb.target)}
                >
                  {crumb.label}
                </button>
              ) : (
                <span className="min-w-0 truncate text-foreground" aria-current="page">
                  {crumb.label}
                </span>
              )}
            </span>
          ))}
        </nav>
      </div>
      {body()}
    </div>
  )
}

function ActivityBody(props: ReturnType<typeof useTimeline> & { root: Session.ID; running: boolean; go: Go }) {
  const { turns, turn, step, running, go } = props
  const [pinned, setPinned] = useState(true)
  const list = useRef<HTMLDivElement>(null)
  usePinToEnd(list, { pinned: pinned && !step, count: turns.reduce((total, each) => total + each.items.length, 0) })
  const work = useWork(props.root)
  const listed = new Set(work.flatMap((run) => run.tool ?? []))
  const tools = turn?.items.flatMap((item) => (item.kind === "tool" ? [item.tool.id] : []))
  const open = (run: Run) => {
    if (run.type === "shell") return go({ shell: run })
    if (!run.child) return
    const owner = turns.find((each) => each.items.some((item) => item.kind === "tool" && item.tool.id === run.tool))
    go({ turn: owner?.id, agent: { id: run.child, title: run.description } })
  }
  const timeline = () => {
    if (turn?.items.length === 0)
      return (
        <p className="py-2 text-sm text-muted-foreground">
          {running && turns.at(-1)?.id === turn.id ? "No steps yet." : "No steps to show in this turn."}
        </p>
      )
    if (turn)
      return <Steps listed={listed} turn={turn} closed={!running} go={(view) => go({ turn: turn.id, ...view })} />
    return turns.map((each, index) => (
      <section key={each.id} aria-label={each.prompt}>
        {/* oxlint-disable-next-line react/forbid-elements -- the header reads as a caption; a Button would add padding and a fill */}
        <button
          type="button"
          data-slot="activity-turn"
          className="mt-(--ui-space-xl) mb-(--ui-space-2xs) flex min-h-(--ui-ctl) w-full min-w-0 cursor-pointer items-center gap-2 rounded-sm text-left text-sm ui-weight-normal ui-ink-muted outline-none focus-visible:ui-focus-ring"
          onClick={() => go({ turn: each.id })}
        >
          <IconMessage aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate ui-ink-secondary">{each.prompt}</span>
          <span className="ml-auto shrink-0 ui-caption tabular-nums">{formatClock(each.at)}</span>
        </button>
        <Steps listed={listed} go={go} turn={each} closed={!running || index < turns.length - 1} />
      </section>
    ))
  }
  return (
    <div ref={list} className={scrollPane} onScroll={(event) => setPinned(scroller.gap(event.currentTarget) < 24)}>
      {step ? (
        <StepDetail item={step} />
      ) : (
        <>
          <div role="log" aria-label="Activity" className="flex flex-col">
            {timeline()}
          </div>
          <WorkSections root={props.root} work={work} tools={tools && new Set(tools)} onOpen={open} />
        </>
      )}
    </div>
  )
}
