import { DateTime, Struct } from "effect"
import { ChatReact } from "@ren/chat/react"
import { useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react"
import {
  Activity,
  ChannelReply,
  Projection,
  TimelineRow,
  TimelineText,
  TranscriptBlocks,
  TurnProblems,
  type ChatAtoms,
} from "@ren/chat"
import { cn } from "cn"
import { IconArrowDown } from "@tabler/icons-react"
import { AppConnectCard } from "./app-connect.js"
import { Channel } from "@ren/schema/channel"
import type { SessionMessage } from "@ren/schema/session/message"
import { Bubble, BubbleContent } from "@ren/ui/bubble"
import { Button } from "@ren/ui/button"
import { Kbd, KbdGroup } from "@ren/ui/kbd"
import { FindBar, type FindBarProps } from "@ren/ui/find-bar"
import { Marker, MarkerContent } from "@ren/ui/marker"
import { Note } from "./channel-origin.js"
import { Message, MessageContent, MessageFooter } from "@ren/ui/message"
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from "@ren/ui/message-scroller"
import { Spinner } from "@ren/ui/spinner"
import { completedTools } from "./workspace-edits.js"
import { FileOutputs } from "./file-outputs.js"
import { QuoteSelection } from "./quote.js"
import { Markdown } from "../../components/markdown.js"
import { MarkdownScroll } from "../../components/markdown-link.js"
import { ImageSet } from "../../components/image-set.js"
import { ChannelConnectCard } from "./channel-connect.js"
import { WebhookSetupCard } from "./webhook-setup.js"
import { TurnProblem, TurnRetrying } from "./turn-problem.js"
import { MessagesSpinner } from "../../components/chat-skeleton.js"
import { ReducedMotion } from "../../lib/reduced-motion.js"
import { TranscriptScroll } from "../../lib/transcript-scroll.js"
import { useNow } from "../../lib/use-now.js"
import { onVisible } from "../../lib/use-seen.js"
import { LiveActivity, Narration, type LiveLine } from "./live-activity.js"
import { useOpenActivity } from "./open-panel.js"
import { EmptyState } from "../../components/empty-state.js"
import { ChannelMark } from "../../components/channel-mark.js"
import { useMentionedApps } from "../../lib/use-app.js"
import { isShellNotice } from "./chat-view.js"
import { ShellNoticeStep, SmoothMarkdown, StepRuns, Steps, StepsProvider, type Timeline } from "./steps.js"
import { revealOnHover } from "./message-actions.js"
import { useTerminalShells } from "./terminal-shells.js"
import { CopyButton, UserMessage, type Person } from "./user-message.js"
import type { ChatTimeline, useSubagentChat } from "./use-chat.js"

export interface TranscriptHandle {
  readonly page: (direction: -1 | 1) => void
  readonly toEnd: () => void
}

type Thread = ReturnType<typeof useSubagentChat>
type Shared = Readonly<Omit<Thread, keyof Timeline | "onSearchEarlier" | "viewer">>
type ChatOptions = Partial<Omit<ChatTimeline, keyof Thread | keyof Timeline | "people" | "modelNames">>

interface TranscriptProps extends Timeline, Shared, ChatOptions {
  readonly handle?: Ref<TranscriptHandle> | undefined
  readonly viewer: Person & { readonly id: string }
  readonly people: ReadonlyMap<string, Person>
  readonly find?: FindBarProps | undefined
  readonly modelNames?: ReadonlyMap<string, string> | undefined
  readonly admin?: boolean | undefined
}

const reply = (children: ReactNode, className?: string) => (
  <Message>
    <MessageContent className={className}>{children}</MessageContent>
  </Message>
)

type Context = ReturnType<typeof useTranscript>

function systemRow(row: TimelineRow.Row, context: Context) {
  const props = context.transcript
  if (row._tag === "TurnDivider") return <Note separator>Interrupted</Note>
  if (row._tag === "CompactionQueued") return <Note separator>Session compaction queued</Note>
  if (row._tag === "Notice") return noticeRow(context.byId.get(row.messageID), props.modelNames)
  if (row._tag === "Retry") {
    if (props.activeMessageID !== row.userMessageID) return null
    const retrying = TurnProblems.retrying(context.assistants(row.userMessageID), props.providerNames)
    return retrying ? <TurnRetrying retrying={retrying} handlers={{ onStop: props.onStop }} /> : null
  }
  return row._tag === "Error" ? problemRow(row, context) : null
}

function problemRow(row: TimelineRow.Error, context: Context) {
  const props = context.transcript
  const text = context.user(row.userMessageID)?.text
  const retry = props.onTryAgain && text ? () => props.onTryAgain?.(text) : undefined
  const handlers = { ...Struct.pick(props, ["onContinue", "onChangeModel", "onUseRenModel"]), onTryAgain: retry }
  const problem = TurnProblems.of({
    code: row.code,
    resetsAt: row.resetsAt,
    model: props.model,
    renCredit: props.renCredit,
    renModel: props.renModel,
    providerNames: props.providerNames,
    assistants: context.assistants(row.userMessageID),
    modelNames: props.modelNames ?? new Map<string, string>(),
    admin: props.admin ?? false,
  })
  return <TurnProblem problem={problem} text={row.text} handlers={handlers} />
}

function noticeRow(message: SessionMessage.Info | undefined, names: TranscriptProps["modelNames"]) {
  if (!message) return null
  if (message.type === "compaction") return <Note separator>{TimelineText.compaction(message)}</Note>
  if (isShellNotice(message)) return reply(<ShellNoticeStep message={message} />)
  const notice = TimelineText.notice(message)
  if (!notice) return null
  if (message.type === "model-switched") {
    const id = message.model.id
    return <Note separator>{`${names?.get(id) ?? id}${notice.title.slice(id.length)}`}</Note>
  }
  return <Note>{notice.detail ? `${notice.title} · ${notice.detail}` : notice.title}</Note>
}

function userBlock({ message, key }: Extract<TranscriptBlocks.Block, { kind: "user" }>, context: Context) {
  const { viewer, people, statuses, find } = context.transcript
  const sender = message.sender?.userId
  const person = sender && sender !== viewer.id ? (people.get(sender) ?? { name: "Member", image: undefined }) : viewer
  return (
    <UserMessage
      {...context.userProps}
      message={message}
      reveal={find?.match?.row === key}
      person={person}
      self={person === viewer}
      status={statuses.get(message.id)}
      editing={context.editing === message.id}
    />
  )
}

const replyStyle = "text-base leading-[1.7]"

type Answer = Extract<DisplayBlock, { kind: "answer" }>

function ReplyBubble(props: { children: ReactNode; "data-searchable"?: string; "data-quotable"?: string }) {
  return (
    <Bubble variant="ghost">
      <BubbleContent className={replyStyle} {...props} />
    </Bubble>
  )
}

function channelReply(tool: SessionMessage.Tool) {
  const channel = ChannelReply.of(tool)
  const provider = channel.sent?.provider
  return (
    <>
      <Note className="text-xs" icon={provider ? <ChannelMark provider={provider} className="size-4" /> : null}>
        {provider ? `Sent on ${Channel.titles[provider]}` : "Sending to the thread…"}
      </Note>
      <ReplyBubble>
        <Markdown className={replyStyle}>{channel.text}</Markdown>
      </ReplyBubble>
    </>
  )
}

function AnswerBlock({ block, images, copy }: { block: Answer; images: Context["images"]; copy: string | undefined }) {
  const { text, streaming } = block
  const apps = useMentionedApps(text)
  return (
    <>
      <ReplyBubble data-searchable="" data-quotable="Ren's reply">
        <SmoothMarkdown text={text} streaming={streaming} images={images} apps={apps} className={replyStyle} />
      </ReplyBubble>
      {copy === undefined ? null : (
        <MessageFooter
          aria-hidden={copy === "" || undefined}
          inert={copy === ""}
          className={cn(revealOnHover, copy === "" && "invisible")}
        >
          <CopyButton text={copy} />
        </MessageFooter>
      )}
    </>
  )
}

function replyContent(block: Exclude<DisplayBlock, { kind: "row" | "user" | "empty" }>, context: Context) {
  const transcript = context.transcript
  switch (block.kind) {
    case "files":
      return <FileOutputs spaceId={transcript.spaceId} files={block.files} />
    case "live":
      return (
        <>
          {turnLine(context, block.turn)}
          <Narration text={block.narration} />
        </>
      )
    case "steps": {
      const { turn, steps } = block
      if (!transcript.fold)
        return (
          <div className="flex flex-col gap-3">
            <StepRuns steps={steps} />
          </div>
        )
      const ms = TimelineText.turnDuration(context.user(turn), context.assistants(turn))
      return (
        <Steps
          steps={steps}
          workedFor={ms === undefined ? undefined : TimelineText.duration(ms)}
          onOpen={transcript.simple ? context.openActivity(turn) : undefined}
        />
      )
    }
    case "answer":
      return <AnswerBlock block={block} images={context.images} copy={context.copyOf(block)} />
    case "reply":
      return channelReply(block.tool)
    case "webhook":
      return <WebhookSetupCard requests={block.requests} onPrompt={transcript.onWebhookPrompt} />
    case "link":
      return block.requests.map((request) => (
        <ChannelConnectCard
          key={`${request.provider}:${request.spaceId}:${request.agentId ?? ""}`}
          request={request}
          onConnected={transcript.onConnected}
        />
      ))
    case "connect":
      return block.connects.map((connect) => (
        <AppConnectCard key={`${connect.appId}:${connect.spaceId}`} {...connect} onConnected={transcript.onConnected} />
      ))
  }
}

function blockView(block: DisplayBlock, context: Context) {
  if (block.kind === "row") return systemRow(block.row, context)
  if (block.kind === "empty") return reply(<Note>Ren sent an empty response.</Note>)
  if (block.kind === "user") return userBlock(block, context)
  return reply(replyContent(block, context), block.kind === "live" ? "gap-1" : undefined)
}

function loadEarlier(props: TranscriptProps) {
  if (!props.more || props.loadingHistory) return null
  const observe = onVisible("0px", (node) => {
    if (!node.closest("[data-pending-scroll]")) props.onLoadMore()
  })
  return <div aria-hidden className="h-px" ref={observe} />
}

type DisplayBlock =
  | Exclude<TranscriptBlocks.Block, { kind: "file" }>
  | { kind: "live"; key: string; turn: string; narration: string | undefined }
  | { kind: "files"; key: string; files: SessionMessage.DriveFile[] }

const thinkingLine: LiveLine = { text: "Thinking", kind: "thinking" }
const startingLine: LiveLine = { text: "Starting your computer", kind: "starting" }
const waitingLine: LiveLine = { text: "Waiting for your answer", kind: "waiting" }

// oxlint-disable-next-line ren/no-comments -- The line reads the turn it stands in, so a message just sent shows Thinking rather than the last step of the turn before it.
function turnLine(context: Context, turn: string | undefined) {
  const props = context.transcript
  const pending = props.asking ? waitingLine : undefined
  const line = props.starting ? startingLine : (pending ?? Activity.current(context.assistants(turn ?? "")))
  // oxlint-disable-next-line ren/no-comments -- While Ren writes text the turn has no step to name, but the line stays, so the live row keeps its height until the turn ends.
  return <LiveActivity line={line ?? thinkingLine} onOpen={props.starting ? undefined : context.openActivity(turn)} />
}

function workingMarker(context: Context) {
  const props = context.transcript
  const label = props.starting ? startingLine.text : "Working on the next step"
  const background = props.background
  const labelled = props.starting || !context.live || props.working || background?.blocking
  return (
    <Marker
      key={label}
      className={cn("animate-in duration-200 ease-out fade-in-0 motion-reduce:animate-none", background && "min-h-6.5")}
    >
      <MarkerContent
        aria-hidden={!labelled}
        className={cn(
          "shimmer whitespace-nowrap transition-opacity duration-150 motion-reduce:shimmer-none",
          !labelled && "w-0 overflow-hidden opacity-0",
        )}
      >
        {label}
      </MarkerContent>
      {background ? (
        <Button
          variant="ghost"
          size="sm"
          aria-label="Press Ctrl+B to move running work to the background"
          inert={!background.blocking}
          className={cn(
            "transition-opacity duration-150 motion-reduce:transition-none",
            !background.blocking && "opacity-0",
          )}
          onClick={background.onMove}
        >
          Move to background
          <KbdGroup className="text-muted-foreground">
            <Kbd>Ctrl</Kbd>
            <Kbd>B</Kbd>
          </KbdGroup>
        </Button>
      ) : null}
    </Marker>
  )
}

// oxlint-disable-next-line ren/no-comments -- The marker sits inside the last row rather than after it, so a message the person sends is the transcript's last row and MessageScroller holds it at the top with room below. With no rows yet, it is a row of its own.
function turnMarker(context: Context) {
  const props = context.transcript
  if (!props.starting && !context.live && !props.working && !props.waiting) return null
  const hidden = props.simple || undefined
  const marker = hidden ? reply(turnLine(context, props.activeMessageID)) : workingMarker(context)
  return context.shown.length ? (
    <div aria-hidden={hidden} className={cn("mt-6", hidden && "invisible")}>
      {marker}
    </div>
  ) : (
    // ast-grep-ignore: require-message-scroller-parts -- rendered only inside the transcript's MessageScrollerContent
    <MessageScrollerItem messageId="working" aria-hidden={hidden} className={cn(hidden && "invisible")}>
      {marker}
    </MessageScrollerItem>
  )
}

const liveItems = 20
const freshMs = 2000

function useRemembered(ids: readonly string[]) {
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set())
  if (ids.some((id) => !seen.has(id))) setSeen(new Set([...seen, ...ids]))
  return seen
}

function useSentAnchor(context: Context, where: { atEnd: boolean }) {
  const now = useNow()
  const { shown, lastUser, transcript } = context
  const queued = useRemembered([...transcript.statuses].flatMap(([id, status]) => (status === "queued" ? [id] : [])))
  const [fresh, setFresh] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(shown.filter((block) => block.kind === "user").map((block) => [block.key, false])),
  )
  if (!lastUser) return
  const { key, message } = lastUser
  if (!fresh.has(key)) {
    const recent = DateTime.toEpochMillis(message.time.created) > now - freshMs
    setFresh(new Map(fresh).set(key, where.atEnd && !queued.has(message.id) && recent))
  }
  return fresh.get(key) ? key : undefined
}

function displayBlocks(blocks: ReadonlyArray<TranscriptBlocks.Block>, props: TranscriptProps) {
  const lastUser = blocks.findLast((block) => block.kind === "user")
  const liveTurn = () =>
    props.busy ? props.activeMessageID : (props.starting || props.waiting) && lastUser?.message.id
  const live = props.simple && liveTurn()
  const match = props.find?.match
  const matches = (block: TranscriptBlocks.Block, key: string) =>
    block.key === key || (block.kind === "steps" && block.steps.some((item) => item.key === key))
  const step = live && blocks.find((block) => block.kind === "steps" && block.turn === live)
  const shown: DisplayBlock[] = []
  const lastAnswer = new Map<string, Answer>()
  const showLive = (turn: string, narration?: string) =>
    shown.push({ kind: "live", key: `live:${turn}`, turn, narration })
  const append = (block: TranscriptBlocks.Block) => {
    if (block.kind === "steps" && block.turn === live && step !== blocks[0]) {
      if (block === step) showLive(live, TranscriptBlocks.narration(block.steps).at(-1)?.text)
      return
    }
    if (block.kind === "file") {
      const last = shown.at(-1)
      if (last?.kind === "files") last.files.push(block.file)
      else shown.push({ kind: "files", key: block.key, files: [block.file] })
      return
    }
    shown.push(block)
    if (!step && block.kind === "user" && block.message.id === live) showLive(live)
  }
  let row: string | undefined
  for (const block of blocks) {
    if (block.kind === "answer") lastAnswer.set(block.turn, block)
    if (match && !row && matches(block, match.row)) row = block.key
    append(block)
  }
  return { shown, lastUser, lastAnswer, match: row && match ? { ...match, row } : undefined }
}

function useTranscript(props: TranscriptProps) {
  const terminal = useTerminalShells(props.view.root)
  const openPanel = useOpenActivity()
  const [editing, setEditing] = useState<string>()
  const activeTurn = props.busy ? props.activeMessageID : undefined
  const watched = useRemembered(activeTurn ? [activeTurn] : [])
  const hidden = new Set<string>()
  const byId = new Map<string, SessionMessage.Info>()
  for (const message of props.messages) {
    if (terminal.message(message)) hidden.add(message.id)
    else byId.set(message.id, message)
  }
  const rows = hidden.size
    ? props.rows.filter((row) => !hidden.has(row.userMessageID) && !("messageID" in row && hidden.has(row.messageID)))
    : props.rows
  const turns = Projection.assistantMessagesByParent(props.messages)
  const assistants = (turn: string) => turns.get(turn) ?? []
  const blocks = TranscriptBlocks.withEmptyReplies(
    TranscriptBlocks.groupTurns(TranscriptBlocks.blocksOf(rows, byId), {
      live: (turn) => turn === activeTurn,
      fold: props.fold,
      narration: props.simple,
    }),
    turns,
    activeTurn,
  )
  const display = displayBlocks(blocks, props)
  const images = new Map(
    completedTools(props.messages).flatMap((tool) => {
      const input = tool.state.input
      return tool.state.content.flatMap((item) => {
        if (item.type !== "file" || !item.uri.startsWith("data:image/")) return []
        const source = item.name ?? (tool.name === "read" ? (input.path ?? input.filePath) : undefined)
        if (typeof source !== "string") return []
        const path = source.replace(/^.*\/(?=\.ren\/images\/)/u, "").replace(/^\.\//u, "")
        return [[path, item.uri] as const]
      })
    }),
  )
  return {
    transcript: props,
    editing,
    userProps: {
      ...Struct.pick(props, ["spaceId", "onRetry", "onRemove"]),
      fold: props.foldMessages,
      onEdit: props.onEdit && setEditing,
      onCancel: () => setEditing(undefined),
      onSave: props.onEdit,
    },
    ...display,
    byId,
    assistants,
    user: (turn: string) => {
      const message = byId.get(turn)
      return message?.type === "user" ? message : undefined
    },
    images,
    live: props.busy || (props.activeMessageID !== undefined && watched.has(props.activeMessageID)),
    openActivity: (turn: string | undefined) =>
      openPanel && turn ? () => openPanel({ kind: "activity", turn }) : undefined,
    copyOf: (block: Answer) => {
      if (display.lastAnswer.get(block.turn) !== block) return
      return activeTurn === block.turn ? "" : TimelineText.copyText(assistants(block.turn))?.text
    },
  }
}

function ChildHistoryStatus(props: { view: ChatAtoms.View }) {
  const history = ChatReact.useChildHistory(props.view)
  if (history.stopped)
    return <EmptyState title="Subagent history unavailable">Resume the parent chat to load this transcript.</EmptyState>
  if (history.failed)
    return (
      <EmptyState
        title="Could not load the subagent transcript"
        action={
          <Button variant="outline" onClick={history.retry}>
            Try again
          </Button>
        }
      >
        The chat did not return its history.
      </EmptyState>
    )
  return <MessagesSpinner />
}

export function Transcript(props: TranscriptProps) {
  const place = TranscriptScroll.usePlace(props.view.sessionID)
  const [shown, setShown] = useState(!props.loading)
  if (!props.loading && !shown) setShown(true)
  if (props.loading && !shown)
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {loadEarlier(props)}
        {props.view.sessionID === props.view.root ? <MessagesSpinner /> : <ChildHistoryStatus view={props.view} />}
      </div>
    )
  return (
    <ImageSet>
      <StepsProvider {...Struct.pick(props, ["view", "detail", "files", "onOpenChild"])}>
        <MessageScrollerProvider autoScroll={false}>
          <TranscriptScroller transcript={props} place={place} />
        </MessageScrollerProvider>
      </StepsProvider>
    </ImageSet>
  )
}

// oxlint-disable-next-line ren/no-comments -- Scrolled up during a run, the jump button says Ren is still working.
function JumpToLatest(props: { working: boolean; behavior: "auto" | "smooth" }) {
  if (!props.working) return <MessageScrollerButton behavior={props.behavior} />
  return (
    <MessageScrollerButton size="sm" behavior={props.behavior} aria-label="Ren is working. Scroll to the end">
      <Spinner data-icon="inline-start" />
      Working…
      <IconArrowDown data-icon="inline-end" />
    </MessageScrollerButton>
  )
}

// oxlint-disable-next-line ren/no-comments -- One scroll owner, MessageScroller with autoScroll off: anchored (a sent message holds at the top while its reply grows into the spacer below), reading (the person scrolled, nothing writes the scroll) and, through TranscriptScroll, restoring (a reopened chat is placed once). Nothing follows the stream.
function TranscriptScroller(input: {
  transcript: TranscriptProps
  place: ReadonlyArray<TranscriptScroll.Spot> | undefined
}) {
  const props = input.transcript
  const place = input.place
  const scroller = useMessageScroller()
  const reduced = ReducedMotion.useReduced()
  const behavior = reduced ? "auto" : "smooth"
  const viewport = useRef<HTMLDivElement>(null)
  useImperativeHandle(props.handle, () => ({
    page: (direction) => {
      const element = viewport.current
      if (!element) return
      TranscriptScroll.read(element)
      element.scrollBy({ top: direction * element.clientHeight * 0.9, behavior: reduced ? "instant" : "smooth" })
    },
    toEnd: () => scroller.scrollToEnd({ behavior }),
  }))
  const context = useTranscript(props)
  const shown = context.shown
  const sent = useSentAnchor(context, { atEnd: TranscriptScroll.useAtEnd(viewport, place, props) })
  const from = TranscriptScroll.useOpening(shown, { all: props.find !== undefined, place })
  const pending = [props.busy, props.more, props.loadingHistory, props.loading].some(Boolean)
  const empty = props.empty && shown.length === 0 && !pending
  return (
    <MarkdownScroll value={TranscriptScroll.read}>
      <MessageScroller className="@container flex-1">
        <QuoteSelection quote={props.quote} root={viewport} />
        <MessageScrollerViewport
          ref={viewport}
          data-scroll-restoration-id="transcript"
          preserveScrollOnPrepend
          pinEnd={false}
          className="relative scrollbar-gutter-both outline-none not-data-pointer:focus-visible:shadow-[inset_0_0_0_1px_var(--color-border)] data-placing:invisible"
          onPointerDown={(event) => {
            const viewport = event.currentTarget
            viewport.dataset.pointer = ""
            if (event.clientX > viewport.getBoundingClientRect().left + viewport.clientLeft + viewport.clientWidth)
              TranscriptScroll.read(viewport)
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) delete event.currentTarget.dataset.pointer
          }}
          onScroll={(event) => TranscriptScroll.keepPlace(props.view.sessionID, event.currentTarget)}
        >
          {props.more && from === 0 ? (
            <div className="absolute inset-x-0 top-0 flex h-6 items-center justify-center text-xs text-muted-foreground">
              {loadEarlier(props) ?? (
                <output className="flex animate-in items-center gap-2 delay-300 duration-200 fade-in-0 fill-mode-backwards motion-reduce:animate-none">
                  <Spinner />
                  Loading earlier messages
                </output>
              )}
            </div>
          ) : null}
          <MessageScrollerContent className="relative mx-auto w-full max-w-(--container-chat) [&_[data-message-scroller-spacer]]:[overflow-anchor:none]">
            {(from ? shown.slice(from) : shown).map((block, index) => (
              <MessageScrollerItem
                key={block.key}
                messageId={block.key}
                data-row-key={block.key}
                scrollAnchor={block.key === sent}
                className={cn(
                  block.kind === "user" && "not-first:mt-(--ui-space-3xl) @transcript:-mr-13.5 @transcript:pr-13.5",
                  from + index >= shown.length - liveItems && "[content-visibility:visible]",
                )}
              >
                {blockView(block, context)}
                {from + index === shown.length - 1 ? turnMarker(context) : null}
              </MessageScrollerItem>
            ))}
            {empty ? (
              <MessageScrollerItem messageId="empty">
                <EmptyState>{props.empty}</EmptyState>
              </MessageScrollerItem>
            ) : null}
            {shown.length === 0 ? turnMarker(context) : null}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        {props.find ? (
          <div className="absolute top-2 right-4 z-10">
            <FindBar {...props.find} match={context.match} />
          </div>
        ) : null}
        <JumpToLatest working={props.busy} behavior={behavior} />
      </MessageScroller>
    </MarkdownScroll>
  )
}
