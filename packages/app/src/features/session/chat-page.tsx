import { useRef, useState, type ReactNode, type Ref } from "react"
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router"
import { IconCube, IconGhostFilled, IconLayoutSidebarRight, IconRestore } from "@tabler/icons-react"
import { Composer, Mentions } from "@ren/chat"
import { Session } from "@ren/schema/session"
import { Alert, AlertAction, AlertDescription } from "@ren/ui/alert"
import { Badge } from "@ren/ui/badge"
import { Breadcrumb } from "../../components/breadcrumb.js"
import { Button } from "@ren/ui/button"
import { usePaneSize } from "@ren/ui/resize-handle"
import { ActivityPill } from "./activity-pill.js"
import { Queue } from "./queue.js"
import { QueuedMessages } from "./queued-messages.js"
import { OpenPanel } from "./open-panel.js"
import { WorkspacePanel, type PanelRequest, type PanelTarget } from "./workspace-panel.js"
import { TurnRail } from "./turn-rail.js"
import { ContextUsage } from "./context-usage.js"
import { ChatActions } from "./chat-actions.js"
import { ChatRequests } from "./requests.js"
import { LimitBanner } from "./limit-banner.js"
import { Transcript, type TranscriptHandle } from "./transcript.js"
import { PromptInput } from "./prompt-input.js"
import { ChatKeys } from "./chat-keys.js"
import { Keyboard } from "../../platform/keyboard.js"
import { ModelSelect } from "../../components/model-picker.js"
import { useCanAdminister } from "../../lib/use-organization.js"
import { ChatPreferences } from "../../lib/chat-preferences.js"
import { ChatWorkspace } from "../../lib/chat-workspace.js"
import { Drafts } from "../../lib/drafts.js"
import { Preference } from "../../lib/preference.js"
import { cn } from "cn"
import { useChat, useChatComposer } from "./use-chat.js"
import { useFind } from "./use-find.js"
import { useAgents } from "../../lib/use-agents.js"
import { chatLink, spaceLink } from "../../lib/navigation.js"

const route = getRouteApi("/_authed/_shell/sessions/$sessionId/")

type Chat = ReturnType<typeof useChat>

const dockControls =
  'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'

function useChatKeys() {
  const composer = useRef<HTMLTextAreaElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const transcript = useRef<TranscriptHandle>(null)
  const focus = (action: "focus" | "type", event: KeyboardEvent) => {
    const field = composer.current
    const control = field ?? (action === "focus" ? dock.current?.querySelector<HTMLElement>(dockControls) : null)
    if (!control) return
    if (action === "focus") event.preventDefault()
    control.focus()
    field?.setSelectionRange(field.value.length, field.value.length)
  }
  Keyboard.useKeyDown((event) => {
    if (event.defaultPrevented) return
    const target = event.target instanceof Element ? event.target : null
    const action = ChatKeys.capture(event, target, { composer: target !== null && target === composer.current })
    if (!action) return
    if (action === "type" || action === "focus") return focus(action, event)
    if (!transcript.current) return
    event.preventDefault()
    if (action === "jump") transcript.current.toEnd()
    else transcript.current.page(action === "pageUp" ? -1 : 1)
  })
  return { transcript, composer, dock }
}

function ChatThread({ chat, dock }: { chat: Chat; dock?: ReactNode }) {
  const timeline = chat.timeline
  const { transcript, composer, dock: controls } = useChatKeys()
  const column = useRef<HTMLDivElement>(null)
  const admin = useCanAdminister()
  const find = useFind(timeline)
  return (
    <>
      <Transcript handle={transcript} key={timeline.view.sessionID} {...timeline} find={find} admin={admin} />
      <div className="px-(--ui-space-4xl) pb-(--ui-space-2xl)">
        <div ref={column} data-slot="chat-column" className="mx-auto flex w-full flex-col gap-2">
          {chat.child ? null : (
            <>
              <LimitBanner sessionId={chat.root} messages={timeline.messages} admin={admin} />
              {chat.activity ? <ActivityPill key={chat.root} {...chat.activity} composer={column} /> : null}
              {chat.queue ? <Queue {...chat.queue} /> : null}
              {chat.restore ? (
                <Alert>
                  <IconRestore />
                  <AlertDescription>Later messages are undone. Sending a message discards them.</AlertDescription>
                  <AlertAction>
                    <Button size="sm" variant="outline" onClick={chat.restore}>
                      Restore messages
                    </Button>
                  </AlertAction>
                </Alert>
              ) : null}
              {dock}
            </>
          )}
          <div ref={controls} className="contents">
            <ChatRequests {...chat.requests} />
          </div>
          <ChatComposer chat={chat} textareaRef={composer} />
        </div>
      </div>
    </>
  )
}

function ChatComposer(props: { chat: Chat; textareaRef: Ref<HTMLTextAreaElement> }) {
  const chat = props.chat
  const { picker, ...composer } = useChatComposer(chat)
  if (chat.blocked || chat.child) return null
  return (
    <PromptInput
      textareaRef={props.textareaRef}
      placement="chat"
      {...composer}
      queue={<QueuedMessages {...chat.queued} />}
      model={picker ? <ModelSelect {...picker} /> : null}
    />
  )
}

function chatAncestor(chat: Chat) {
  if (chat.child)
    return {
      key: "parent",
      content: <Breadcrumb.Action onClick={() => chat.timeline.onOpenChild(undefined)}>{chat.title}</Breadcrumb.Action>,
    }
  const space = (
    <>
      <IconCube className="size-4" />
      {chat.spaceId ? chat.spaceName : "Chat"}
    </>
  )
  const content = chat.spaceId ? <Link {...spaceLink(chat.spaceId)}>{space}</Link> : space
  return { key: "space", content, className: "max-md:hidden" }
}

function AgentBadge(props: { agent: string | undefined }) {
  const agents = useAgents().agents
  if (!props.agent || props.agent === "ren" || !agents.some((each) => each.name === props.agent)) return null
  return (
    <Badge variant="outline" className="shrink-0 max-md:hidden">
      <IconGhostFilled />
      {props.agent}
    </Badge>
  )
}

function ChatHeader(props: {
  chat: Chat
  workspace: ReturnType<typeof ChatWorkspace.useWorkspace>
  title: { editing: boolean; onEditingChange: (editing: boolean) => void }
}) {
  const chat = props.chat
  const modelId = Drafts.useValue(
    chat.draftStore,
    (draft) => draft.model?.id ?? chat.chatModel?.id ?? chat.contextUsage?.model.id,
  )
  return (
    <Breadcrumb.Header>
      <div className={cn("mr-auto flex min-w-0 items-center", !chat.child && "gap-2 max-md:max-w-full max-md:flex-1")}>
        <Breadcrumb.Root ancestors={[chatAncestor(chat)]}>
          {chat.child ? (
            <span className="block truncate">{chat.childTitle ?? "Subagent"}</span>
          ) : (
            <Breadcrumb.Editable
              value={chat.title}
              label="Chat title"
              tooltip={false}
              required
              readOnly={!chat.canRename}
              {...props.title}
              onCommit={chat.rename}
            />
          )}
        </Breadcrumb.Root>
        <ChatActions
          sessionId={chat.timeline.view.sessionID}
          archive={chat.child ? undefined : { title: chat.title, onArchive: chat.archive }}
          onRename={chat.child ? undefined : chat.onRename}
        />
        {chat.child ? null : <AgentBadge agent={chat.agent} />}
      </div>
      <ContextUsage
        sessionId={chat.root}
        modelId={chat.models.models.some((model) => model.id === modelId && model.free) ? undefined : modelId}
        usage={chat.contextUsage}
        onCompact={chat.child ? undefined : chat.compact}
      />
      <Button
        data-chat-part="panel-toggle"
        variant="ghost"
        size="icon"
        aria-label={props.workspace.open ? "Close panel" : "Open panel"}
        aria-pressed={props.workspace.open}
        className="text-muted-foreground aria-pressed:bg-secondary aria-pressed:text-foreground"
        onClick={() => props.workspace.setOpen(!props.workspace.open)}
      >
        <IconLayoutSidebarRight stroke={2.25} />
      </Button>
    </Breadcrumb.Header>
  )
}

export function ChatPage() {
  const sessionId = route.useParams().sessionId
  const child = route.useSearch({ select: (search) => (search.child ? Session.ID.make(search.child) : undefined) })
  const navigate = useNavigate()
  const workspace = ChatWorkspace.useWorkspace(sessionId)
  const panel = workspace.open
  const maximized = workspace.maximized
  const frame = maximized
    ? { outer: "flex-1", inner: "w-full" }
    : { outer: "w-(--pane-width)", inner: "w-(--pane-width)" }
  const [editing, setEditing] = useState(false)
  const [pending, setPending] = useState<{ readonly chat: string; readonly request: PanelRequest }>()
  const request = pending?.chat === sessionId ? pending.request : undefined
  const requestPanel = (next: PanelTarget) => {
    workspace.setOpen(true)
    setPending({ chat: sessionId, request: { ...next, id: crypto.randomUUID() } })
  }
  const chat = useChat(sessionId, {
    child,
    workspace: requestPanel,
    onRename: () => setEditing(true),
    onNew: (spaceId) => void navigate({ to: "/", search: spaceId ? { spaceId } : {} }),
    onChild: (id) => void navigate({ ...chatLink(sessionId), search: id ? { child: id } : {} }),
    onArchived: () => void navigate({ to: "/" }),
  })
  const updateDraft = chat.draftStore.update
  const mentionFile = (path: string) =>
    updateDraft((draft) => Composer.withText(draft, Mentions.insertFile(draft.text, path, draft.text.length).text))
  const [width, setWidth] = Preference.useSetting(ChatPreferences.panelWidth)
  const [layout, handle] = usePaneSize({
    label: "Resize panel",
    side: "left",
    width,
    min: 320,
    reserve: 512,
    available: "100cqw",
    fallback: "min(40vw, 640px)",
    onCommit: setWidth,
    onReset: () => setWidth(null),
  })
  return (
    <div ref={layout} data-slot="chat-page" className="@container flex min-h-0 flex-1">
      <div data-slot="chat-main" className={panel && maximized ? "hidden" : "relative flex min-w-0 flex-1 flex-col"}>
        <ChatHeader chat={chat} workspace={workspace} title={{ editing, onEditingChange: setEditing }} />
        {chat.failed ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-(--ui-space-xl) text-sm ui-ink-muted">
            Ren couldn’t open this chat.
            <Button variant="outline" onClick={chat.reopen}>
              Try again
            </Button>
          </div>
        ) : (
          <OpenPanel value={chat.child ? undefined : requestPanel}>
            <ChatThread chat={chat} />
          </OpenPanel>
        )}
        {chat.child ? null : <TurnRail messages={chat.timeline.messages} />}
      </div>
      <div
        inert={!panel}
        data-open={panel}
        className={cn(
          "shrink-0 overflow-hidden transition-[width] duration-200 ease-linear in-data-resizing:transition-none data-[open=true]:border-s data-[open=true]:border-(--ui-line) motion-reduce:transition-none",
          panel ? frame.outer : "w-0",
        )}
      >
        <div className={cn("relative h-full", frame.inner)}>
          {panel && !maximized ? handle : null}
          <WorkspacePanel
            key={chat.root}
            {...chat.workspace}
            saved={workspace.panel}
            request={request}
            open={panel}
            maximized={maximized}
            onMaximize={workspace.setMaximized}
            onMention={mentionFile}
            onClose={workspace.close}
          />
        </div>
      </div>
    </div>
  )
}

export function SessionThread(props: { sessionId: string; dock?: ReactNode }) {
  const [child, setChild] = useState<Session.ID>()
  const chat = useChat(props.sessionId, { child, onChild: setChild })
  return <ChatThread chat={chat} dock={props.dock} />
}
