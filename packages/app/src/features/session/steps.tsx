import { createContext, use, type ComponentType, type ContextType, type ReactNode } from "react"
import {
  Family,
  TimelineDetail,
  TimelineOpen,
  TimelineText,
  ToolDisplay,
  ToolState,
  TranscriptBlocks,
  type ChatAtoms,
} from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import { cn } from "cn"
import type { Session } from "@ren/schema/session"
import type { SessionMessage } from "@ren/schema/session/message"
import type { Shell } from "@ren/schema/shell"
import {
  IconBrain,
  IconChevronRight,
  IconClock,
  IconFolder,
  IconInfoCircle,
  IconPencil,
  IconTool,
} from "@tabler/icons-react"
import { Iterable } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Button } from "@ren/ui/button"
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
  useHighlightedCode,
} from "@ren/ui/code-block"
import { Spinner } from "@ren/ui/spinner"
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@ren/ui/trace"
import { Markdown } from "../../components/markdown.js"
import { plural } from "../../lib/format.js"
import { toolIcons } from "./tool-icons.js"
import { agentView, isShellNotice, toolResult } from "./chat-view.js"
import { ImageThumbnail } from "../../components/image-set.js"
import type { CatalogApp } from "../../lib/apps.js"
import { useSmoothText } from "../../lib/use-smooth-text.js"
import { WorkspaceImage } from "./workspace-image.js"
import { InlineFile } from "./file-chip.js"
import { DiffFile } from "./diff-file.js"
import { OpenPanel, useOpenActivity } from "./open-panel.js"
import { changeSummary, toolChanges, workspacePath } from "./workspace-edits.js"

type Step = TranscriptBlocks.Step

export interface Timeline {
  readonly view: ChatAtoms.View
  readonly detail: TimelineDetail.Detail
  readonly files?: boolean | undefined
  readonly onOpenChild: (sessionID: Session.ID) => void
}

const TimelineContext = createContext<Timeline | null>(null)

export function StepsProvider({ children, ...timeline }: Timeline & { children: ReactNode }) {
  return <TimelineContext value={timeline}>{children}</TimelineContext>
}

function useTimeline() {
  const value = use(TimelineContext)
  if (value === null) throw new Error("Steps must be used inside StepsProvider")
  return value
}

type Result = Partial<ReturnType<typeof toolResult>> & { status?: ToolDisplay.Status }

type TraceProps = Result & {
  icon: ComponentType | ToolDisplay.Kind
  title: string
  subject?: string | undefined
  link?: ReturnType<typeof traceLink>
  detail?: ReactNode
  steps?: ReadonlyArray<Step>
  expand?: SessionMessage.Content | "shell" | "edit" | undefined
  children?: ReactNode
}

const traceStatus = { running: "running", failed: "error", completed: undefined } as const
const mono = "min-w-0 shrink truncate font-mono text-xs"
const traceLink = (label: string, onClick?: () => void) => onClick && { "aria-label": label, onClick }

function statusOf(state: { running?: boolean; failed?: boolean }): ToolDisplay.Status {
  if (state.running) return "running"
  return state.failed ? "failed" : "completed"
}

function StepTrace(props: TraceProps) {
  const { icon, command, subject = command, status, link } = props
  const tool = typeof icon === "string"
  const idleIcon = tool ? toolIcons[icon] : icon
  const Icon = tool && status === "running" ? Spinner : idleIcon
  const preferences = use(TimelineContext)?.detail
  const wrap = (line: ReactNode) => {
    if (link)
      return (
        // oxlint-disable-next-line react/forbid-elements -- Trace styles the entire line as a single focusable control
        <button type="button" {...link}>
          {line}
        </button>
      )
    const detail = props.steps ? <StepRuns steps={props.steps} /> : (props.detail ?? (tool && outputOf(props)))
    if (!detail) return line
    const expand = props.expand
    const open =
      typeof expand === "object"
        ? TimelineOpen.defaultOpen(expand, preferences)
        : Boolean(expand && preferences?.[expand].details === "expanded")
    const layout = props.steps ? "flex flex-col gap-3" : tool && "flex flex-col gap-2"
    return (
      <TraceCollapsible key={String(open)} defaultOpen={open}>
        <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
        <TraceCollapsibleContent className={cn(layout, icon === "agent" && "items-start")}>
          {detail}
        </TraceCollapsibleContent>
      </TraceCollapsible>
    )
  }
  return (
    <Trace>
      {wrap(
        <TraceLine status={status && traceStatus[status]}>
          <TraceIcon>
            <Icon />
          </TraceIcon>
          <TraceTitle className={tool ? "shrink-0" : undefined}>{props.title}</TraceTitle>
          {subject ? (
            <TraceDescription className={cn(mono, command && "group-aria-expanded/trace-collapsible-trigger:hidden")}>
              {subject}
            </TraceDescription>
          ) : null}
          {props.children}
        </TraceLine>,
      )}
    </Trace>
  )
}

function CommandLines(props: { command: string; prompt: boolean }) {
  const lines = useHighlightedCode(props.command, "bash")
  if (!props.prompt) return <CodeBlockContent wrap lineNumbers lines={lines} className="max-h-64" />
  const input = (line: ReactNode, index: number) => (
    <>
      {index === 0 ? <span className="text-muted-foreground select-none">$ </span> : null}
      {line}
    </>
  )
  return <CodeBlockContent wrap className="max-h-48 shrink-0" lines={lines.map(input)} />
}

export function ToolBlock(props: Result & { heading?: "Input" | "Output" | "Error"; quotable?: string }) {
  const { heading, command, output } = props
  const failed = props.status === "failed" || heading === "Error"
  const color = failed ? "text-destructive" : "text-muted-foreground"
  return (
    <CodeBlock size="sm" variant={failed && !command ? "destructive" : "default"}>
      {heading ? (
        <CodeBlockHeader>
          <CodeBlockTitle>{heading}</CodeBlockTitle>
          <CodeBlockActions>
            <CodeBlockCopyButton value={command ?? output ?? ""} aria-label={`Copy ${heading.toLowerCase()}`} />
          </CodeBlockActions>
        </CodeBlockHeader>
      ) : null}
      {command !== undefined ? <CommandLines command={command} prompt={!heading} /> : null}
      {output !== undefined ? (
        <CodeBlockContent
          wrap
          className={heading ? "max-h-[50dvh]" : cn("max-h-64", command && ["pt-0", color])}
          data-quotable={props.quotable}
        >
          {output}
        </CodeBlockContent>
      ) : null}
    </CodeBlock>
  )
}

function outputOf(row: TraceProps) {
  const images = (row.content ?? []).flatMap((item) =>
    !row.command && item.type === "file" && item.mime.startsWith("image/") ? [item] : [],
  )
  const show = row.command || (row.output && !(images.length && row.output === "Image read successfully"))
  if (!show && !images.length) return null
  const source = row.subject ?? row.command ?? row.title
  return (
    <>
      {images.map((image) => (
        <ImageThumbnail
          key={image.uri}
          src={image.uri}
          name={image.name?.split("/").at(-1) ?? "Image"}
          className="max-h-64 w-fit max-w-full rounded-md border bg-muted object-contain"
        />
      ))}
      {show ? <ToolBlock {...row} output={row.output || undefined} quotable={`the output of ${source}`} /> : null}
    </>
  )
}

export function ToolDiffs(props: { files: ReturnType<typeof toolChanges>; open?: ContextType<typeof OpenPanel> }) {
  const open = props.open
  return props.files.map((file) => {
    const action = open ? (
      <Button
        variant="ghost"
        size="sm"
        className="-mr-2 text-muted-foreground"
        onClick={() => open({ kind: "changes", path: workspacePath(file.path) })}
      >
        Open in Changes
      </Button>
    ) : null
    return <DiffFile key={file.path} view={file.view} action={action} />
  })
}

function ToolStep({ tool }: { tool: SessionMessage.Tool }) {
  const shellID = ToolState.liveShellID(tool)
  if (shellID) return <LiveShell tool={tool} shellID={shellID} />
  const kind = ToolDisplay.kind(tool)
  if (kind === "agent") return <SubagentStep tool={tool} />
  const row = { expand: tool, icon: kind, title: ToolDisplay.label(tool), status: ToolDisplay.status(tool) }
  const subject = ToolDisplay.subtitle(tool)
  const files = toolChanges(tool)
  if (files.length)
    return (
      <StepTrace key="changes" {...row} detail={<ToolDiffs files={files} open={use(OpenPanel)} />}>
        <TraceDescription className={mono}>{subject}</TraceDescription>
        <TraceDescription>{changeSummary(files)}</TraceDescription>
      </StepTrace>
    )
  const description = [subject, ToolDisplay.matches(tool)].filter(Boolean).join(" · ")
  return <StepTrace {...row} {...toolResult(tool)} subject={description || undefined} />
}

function LiveShell({ tool, shellID }: { tool: SessionMessage.Tool; shellID: Shell.ID }) {
  const view = useTimeline().view
  const status = ChatReact.useShellRunning(view.root, shellID) ? "running" : ToolDisplay.status(tool)
  const running = status === "running"
  const streamed = AsyncResult.getOrElse(ChatReact.useShellOutput({ ...view, shellID, running }), () => "")
  return (
    <StepTrace
      icon="command"
      expand={tool}
      title={ToolDisplay.shellLabel(tool, { running })}
      command={ToolDisplay.command(tool)}
      status={status}
      output={streamed ? TimelineText.shellOutput(streamed) : ToolDisplay.output(tool)}
    />
  )
}

function SubagentStep({ tool }: { tool: SessionMessage.Tool }) {
  const timeline = useTimeline()
  const card = agentView(ChatReact.useSubagentCard(timeline.view, tool))
  const child = card.child
  const open = child ? () => timeline.onOpenChild(child) : undefined
  const status = statusOf({ running: card.running, failed: card.status === "failed" })
  const error = status === "failed" ? toolResult(tool).output : undefined
  const link = traceLink(`Open ${card.title}`, error ? undefined : open)
  const detail = error ? (
    <>
      <ToolBlock output={error} status={status} />
      {open ? (
        <Button variant="link" size="sm" className="px-0" onClick={open}>
          Open subagent
        </Button>
      ) : null}
    </>
  ) : null
  const title = Family.subagentTitle(card)
  return (
    <StepTrace icon="agent" title={title} status={status} expand={tool} link={link} detail={detail}>
      <TraceDescription className="min-w-0 shrink truncate">{card.description}</TraceDescription>
      {card.activity && card.running ? <TraceDescription className={mono}>{card.activity}</TraceDescription> : null}
      {link ? (
        <TraceIcon>
          <IconChevronRight />
        </TraceIcon>
      ) : null}
    </StepTrace>
  )
}

const shellNotice = /^<shell\b[^>]*>\n?([\s\S]*?)\n?<\/shell>\s*$/u

export function ShellNoticeStep({ message }: { message: SessionMessage.Synthetic }) {
  const metadata = message.metadata ?? {}
  const command = message.description?.trim() || undefined
  const end = TimelineText.shellEnd(metadata)
  const output = TimelineText.shellOutput(message.text.match(shellNotice)?.[1] ?? message.text).trim()
  const openPanel = useOpenActivity()
  const id = metadata.shellID
  const shell = id && { id, command: command ?? "", ended: end.text, failed: end.failed, output }
  const open = openPanel && shell ? () => openPanel({ kind: "activity", shell }) : undefined
  return (
    <StepTrace
      icon="command"
      title={`Background command ${end.text.toLowerCase()}`}
      command={command}
      output={output || "No output"}
      status={statusOf(end)}
      link={traceLink(`Open ${command ?? "the command"} in Activity`, open)}
    />
  )
}

const groupIcons = { context: IconTool, read: IconFolder, file: IconPencil }
const stepItem = (step: Step) => <StepItem key={step.key} step={step} />

function StepItem({ step }: { step: Step }): ReactNode {
  if (step.kind === "text") return null
  if (step.kind === "tool") return <ToolStep tool={step.tool} />
  if (step.kind === "group") {
    const items = TranscriptBlocks.groupItems(step)
    if (ToolDisplay.standsAlone(items)) return step.steps.map(stepItem)
    return (
      <StepTrace
        icon={groupIcons[step.type]}
        title={TranscriptBlocks.groupTitle(step, items)}
        expand={step.type === "file" ? "edit" : undefined}
        status={statusOf({ running: TranscriptBlocks.leaves(step.steps).some(TranscriptBlocks.running) })}
        steps={step.steps}
      />
    )
  }
  if (step.kind === "reasoning") {
    const text = step.content.text.trim()
    return (
      <StepTrace
        icon={IconBrain}
        title={step.running ? "Thinking" : "Thought"}
        status={statusOf(step)}
        expand={step.content}
        detail={text ? <Markdown className="text-sm/relaxed">{text}</Markdown> : null}
      />
    )
  }
  return messageStep(step)
}

function messageStep(step: Extract<Step, { kind: "shell" | "notice" }>) {
  if (step.kind === "shell") {
    const message = step.message
    const error = TimelineText.shellError(message)
    const running = TranscriptBlocks.running(step)
    return (
      <StepTrace
        icon="command"
        expand="shell"
        title={running ? "Running" : "Ran"}
        command={message.command}
        status={statusOf({ running, failed: Boolean(error) })}
        output={message.output?.output ? TimelineText.shellOutput(message.output.output) : (error ?? "No output")}
      />
    )
  }
  if (isShellNotice(step.message)) return <ShellNoticeStep message={step.message} />
  const notice = TimelineText.notice(step.message)
  if (!notice) return null
  return (
    <StepTrace icon={IconInfoCircle} title={notice.title}>
      {notice.detail ? <TraceDescription className="min-w-0 shrink truncate">{notice.detail}</TraceDescription> : null}
    </StepTrace>
  )
}

export function StepRuns(props: { steps: ReadonlyArray<Step> }) {
  const runs = Iterable.groupWith(props.steps, (a, b) => a.kind !== "text" && b.kind !== "text")
  return Array.from(runs, (run) => {
    const first = run[0]
    if (first.kind !== "text") return <Trace key={first.key}>{run.map(stepItem)}</Trace>
    const { key, text, streaming } = first
    return <SmoothMarkdown key={key} text={text} streaming={streaming} className="text-sm/relaxed text-foreground" />
  })
}

export function Steps(props: {
  steps: ReadonlyArray<Step>
  workedFor: string | undefined
  onOpen?: (() => void) | undefined
}) {
  if (!props.steps.length) return <Trace />
  return (
    <StepTrace
      icon={IconClock}
      title={props.workedFor ? `Worked for ${props.workedFor}` : "Worked"}
      link={traceLink("Open this turn in Activity", props.onOpen)}
      steps={props.steps}
    >
      <TraceDescription>{plural(TranscriptBlocks.count(props.steps), "step")}</TraceDescription>
    </StepTrace>
  )
}

export function SmoothMarkdown(props: {
  text: string
  streaming: boolean
  className: string
  apps?: ReadonlyArray<CatalogApp> | undefined
  root?: Session.ID | undefined
  files?: boolean | undefined
  images?: ReadonlyMap<string, string> | undefined
}) {
  const text = useSmoothText(props.text, { streaming: props.streaming })
  const timeline = use(TimelineContext)
  const root = props.root ?? timeline?.view.root
  const files = props.files ?? timeline?.files
  return (
    <Markdown
      streaming={props.streaming}
      apps={props.apps}
      className={props.className}
      workspaceImage={
        root
          ? (path, alt, options) => (
              <WorkspaceImage root={root} path={path} alt={alt} src={props.images?.get(path)} inline={options.inline} />
            )
          : undefined
      }
      fileReference={
        root && files && !props.streaming
          ? (text, code) => <InlineFile root={root} text={text} code={code} />
          : undefined
      }
    >
      {text}
    </Markdown>
  )
}
