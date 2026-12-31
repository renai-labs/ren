import { useRef, useState, type ReactNode } from "react"
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router"
import { IconCube, IconGhostFilled, IconLayoutSidebarRight, IconRestore } from "@tabler/icons-react"
import { Composer, Mentions, ModelChoice, PreviewNotes, type PreviewRequests } from "@ren/chat"
import { useQuery } from "@tanstack/react-query"
import { Alert, AlertAction, AlertDescription } from "@ren/ui/alert"
import { Badge } from "@ren/ui/badge"
import { Breadcrumb } from "../../components/breadcrumb.js"
import { Button } from "@ren/ui/button"
import { ResizeHandle } from "@ren/ui/resize-handle"
import { ActivityPill } from "./activity-pill.js"
import { KeptFiles } from "./kept-files.js"
import { Queue } from "./queue.js"
import { QueuedMessages } from "./queued-messages.js"
import { OpenPanel } from "./open-panel.js"
import { useTerminalShells } from "./terminal-shells.js"
import { WorkspacePanel, type PanelRequest, type PanelTarget } from "./workspace-panel.js"
import { TurnRail } from "./turn-rail.js"
import { ContextUsage } from "./context-usage.js"
import { LimitBanner } from "./limit-banner.js"
import { ChatActions } from "./chat-actions.js"
import { ChatButton, PaneSwitch } from "./chat-pane.js"
import { ComputerName } from "./computer-name.js"
import { NotesContext, type NotesInfo } from "./notes-context.js"
import { ChatRequests } from "./requests.js"
import { Transcript } from "./transcript.js"
import { PromptInput } from "./prompt-input.js"
import { StatusLine } from "./status-line.js"
import { useChatKeys } from "./use-chat-keys.js"
import { ModelPicker } from "../../components/model-picker.js"
import { Keyboard } from "../../platform/keyboard.js"
import { useCanAdminister } from "../../lib/use-organization.js"
import { RouterContext } from "../../lib/router-context.js"
import { ChatPreferences } from "../../lib/chat-preferences.js"
import { ChatWorkspace } from "../../lib/chat-workspace.js"
import { DeviceLooks } from "../../lib/device-looks.js"
import { Preference } from "../../lib/preference.js"
import { cn } from "cn"
import { useChat, useChatComposer } from "./use-chat.js"
import { useLinkedPreview } from "../../lib/use-linked-preview.js"
import { useNarrower } from "../../lib/use-narrower.js"
import { useFind } from "./use-find.js"
import { usePreviews } from "./use-previews.js"
import { Preview } from "@ren/schema/preview"
import type { Session } from "@ren/schema/session"
import { useAgents } from "../../lib/use-agents.js"
import { useRunningAgent } from "./chat-view.js"

const route = getRouteApi("/_authed/_shell/sessions/$sessionId/")

type Chat = ReturnType<typeof useChat>

function useRenOffer(chat: Chat) {
  const { api } = RouterContext.useRouterContext()
  const credit = useQuery({ ...api.limits.get.queryOptions({ id: chat.root }), enabled: !chat.child }).data?.renCredit
  const model = ModelChoice.renCounterpart(chat.models, chat.chatModel)
  const usable = model && !chat.child && chat.canChooseModel ? model : undefined
  return {
    credit,
    modelName: model?.name,
    use: usable && (() => chat.chooseModel(ModelChoice.choose(usable, undefined))),
  }
}

function ChatThread(props: { chat: Chat; dock?: ReactNode }) {
  const chat = props.chat
  const terminal = useTerminalShells(chat.root)
  const terminalOnly =
    chat.activity.length > 0 &&
    chat.activity.every((item) => item.type === "shell" && terminal.has({ id: item.id, command: item.label }))
  const keys = useChatKeys()
  const admin = useCanAdminister()
  const ren = useRenOffer(chat)
  const find = useFind({
    messages: chat.messages,
    rows: chat.rows,
    more: chat.more,
    loadingHistory: chat.loadingHistory,
    onSearchEarlier: chat.loadAll,
  })
  return (
    <>
      <Transcript
        handle={keys.transcript}
        key={chat.view.sessionID}
        view={chat.view}
        files={chat.canReadFiles}
        spaceId={chat.spaceId}
        messages={chat.messages}
        rows={chat.rows}
        activeMessageID={chat.activeMessageID}
        busy={chat.busy && !terminalOnly}
        working={chat.working && !terminalOnly}
        starting={chat.starting}
        deviceStarting={chat.hand.isStarting}
        asking={chat.blocked}
        simple={chat.simple}
        waiting={chat.waiting}
        statuses={chat.statuses}
        viewer={chat.viewer}
        people={chat.people}
        more={chat.more}
        loading={chat.opening}
        loadingHistory={chat.loadingHistory}
        onLoadMore={chat.loadMore}
        find={find}
        onOpenChild={(id) => chat.openChild(id)}
        onRetry={chat.retryUnsent}
        onRemove={chat.removeUnsent}
        onEdit={chat.canRevert && !chat.child && !chat.reverting ? chat.edit : undefined}
        fold={chat.fold}
        detail={chat.detail}
        foldMessages={chat.foldMessages}
        modelNames={chat.modelNames}
        model={chat.chatModel}
        providerNames={
          new Map(chat.models.flatMap((each) => (each.providerName ? [[each.providerID, each.providerName]] : [])))
        }
        admin={admin}
        renCredit={ren.credit}
        renModel={ren.modelName}
        onUseRenModel={ren.use}
        onTryAgain={chat.child ? undefined : chat.resend}
        onContinue={chat.child ? undefined : () => chat.resend("Continue.")}
        onConnected={chat.connected}
        onWebhookPrompt={chat.resend}
        onChangeModel={chat.child || !chat.canChooseModel ? undefined : () => chat.setPicking(true)}
        onStop={chat.stop}
        background={chat.background}
        quote={chat.quote}
        empty={chat.child ? "This subagent hasn’t posted anything. It may have stopped before it started." : undefined}
      />
      <div className="px-6 pb-4">
        <ChatComposer chat={chat} dock={props.dock} onComposer={keys.composer} onDock={keys.dock} />
      </div>
    </>
  )
}

function UndoneAlert(props: { chat: Chat }) {
  const chat = props.chat
  if (!chat.reverted || chat.reverting) return null
  return (
    <Alert>
      <IconRestore />
      <AlertDescription>
        <p>Later messages are undone. Sending a message discards them.</p>
        {chat.keptFiles.length > 0 ? (
          <>
            <p>
              Ren cannot tell who changed these files, so they stay as they are: {KeptFiles.nameOf(chat.keptFiles)}.
            </p>
            <Button size="sm" variant="outline" onClick={chat.undoKeptFiles}>
              Undo these too
            </Button>
          </>
        ) : null}
      </AlertDescription>
      <AlertAction>
        <Button size="sm" variant="outline" onClick={chat.restore}>
          Restore messages
        </Button>
      </AlertAction>
    </Alert>
  )
}

function ChatStatus(props: { chat: Chat }) {
  const chat = props.chat
  const onNew = chat.onNew
  if (chat.child) return null
  return (
    <StatusLine
      root={chat.root}
      boot={chat.boot}
      hand={chat.hand.info}
      working={chat.running || chat.statuses.size > 0}
      onNew={onNew && (() => onNew(chat.spaceId))}
      onRetry={chat.retry}
      onRetryNow={chat.retryNow}
      models={
        chat.canChooseModel
          ? {
              choices: chat.models,
              value: chat.chatModel,
              onChanged: chat.chooseModel,
            }
          : undefined
      }
    />
  )
}

function ChatComposer(props: {
  chat: Chat
  dock?: ReactNode
  onComposer: (node: HTMLTextAreaElement | null) => void
  onDock: (node: HTMLDivElement | null) => void
}) {
  const chat = props.chat
  const composer = useChatComposer(chat)
  const column = useRef<HTMLDivElement>(null)
  const terminal = useTerminalShells(chat.root)
  const admin = useCanAdminister()
  return (
    <div
      ref={column}
      className="mx-auto flex w-full max-w-[calc(var(--container-chat)-(--spacing(12)))] flex-col gap-2"
    >
      {chat.backgroundActivity === "off" || chat.child ? null : (
        <ActivityPill
          key={chat.root}
          root={chat.root}
          items={chat.activity.filter(
            (item) =>
              (item.type === "subagent" || !(chat.simple && item.blocking)) &&
              !(item.type === "shell" && terminal.has({ id: item.id, command: item.label })),
          )}
          align={chat.backgroundActivity}
          composer={column}
          onOpenChild={chat.openChild}
        />
      )}
      {chat.tasks.length > 0 && !chat.child ? <Queue tasks={chat.tasks} running={chat.running} /> : null}
      {chat.child ? null : <UndoneAlert chat={chat} />}
      {chat.child ? null : props.dock}
      <div ref={(node) => props.onDock(node)} className="contents">
        <ChatRequests
          root={chat.root}
          sessionID={chat.view.sessionID}
          permission={chat.requests.permission}
          permissionTitle={chat.requests.permissionTitle}
          form={chat.requests.form}
          formTitle={chat.requests.formTitle}
          formExpired={chat.requests.formExpired}
          onOpen={(id) => chat.openChild(id)}
        />
      </div>
      {chat.child ? null : <LimitBanner sessionId={chat.root} messages={chat.messages} admin={admin} />}
      <ChatStatus chat={chat} />
      {chat.blocked || chat.child ? null : (
        <PromptInput
          textareaRef={props.onComposer}
          placement="chat"
          spaceId={chat.spaceId}
          value={composer.draft}
          onChange={composer.setDraft}
          files={composer.files}
          onSubmit={composer.send}
          failure={composer.failure}
          sending={composer.isChecking}
          onChooseModel={chat.canChooseModel ? () => chat.setPicking(true) : undefined}
          preparing={chat.preparing}
          running={chat.running}
          onStop={chat.stop}
          suggest={composer.suggest}
          queue={<QueuedMessages items={chat.queued} onRemove={chat.removeQueued} onSendNow={chat.sendQueuedNow} />}
          history={chat.shellHistory}
          apps={chat.apps}
          model={
            chat.canChooseModel ? (
              <ModelPicker
                models={chat.models}
                value={composer.model}
                loading={chat.modelsLoading}
                onChange={chat.chooseModel}
                open={chat.picking}
                onOpenChange={chat.setPicking}
              />
            ) : null
          }
        />
      )}
    </div>
  )
}

function useCustomAgentName(root: Session.ID) {
  const agents = useAgents()
  const agent = useRunningAgent(root)
  if (!agent || agent === "ren") return
  return agents.agents.find((each) => each.name === agent)?.name
}

function PageActions(props: { chat: Chat; onRename: () => void }) {
  const chat = props.chat
  return (
    <ChatActions
      sessionId={chat.child ?? chat.root}
      archive={chat.child ? undefined : { title: chat.title, onArchive: chat.archive }}
      onRename={chat.child || !chat.canRename ? undefined : props.onRename}
    />
  )
}

function ChatHeader(props: {
  chat: Chat
  panel: boolean
  renaming: boolean
  onRenamingChange: (renaming: boolean) => void
  onTogglePanel: () => void
}) {
  const chat = props.chat
  const agent = useCustomAgentName(chat.root)
  return (
    <Breadcrumb.Header>
      {chat.child ? (
        <div className="mr-auto flex min-w-0 items-center">
          <Breadcrumb.Root
            ancestors={[
              {
                key: "parent",
                content: <Breadcrumb.Action onClick={() => chat.openChild(undefined)}>{chat.title}</Breadcrumb.Action>,
              },
            ]}
          >
            <span className="block truncate">{chat.childTitle ?? "Subagent"}</span>
          </Breadcrumb.Root>
        </div>
      ) : (
        <div className="mr-auto flex min-w-0 items-center gap-2 max-md:max-w-full max-md:flex-1">
          <Breadcrumb.Root
            ancestorsFrom="md"
            ancestors={[
              {
                key: "space",
                content: chat.spaceId ? (
                  <Link to="/spaces/$spaceId" params={{ spaceId: chat.spaceId }}>
                    <IconCube className="size-4" />
                    {chat.spaceName}
                  </Link>
                ) : (
                  <>
                    <IconCube className="size-4" />
                    Chat
                  </>
                ),
              },
            ]}
          >
            <Breadcrumb.Editable
              value={chat.title}
              label="Chat title"
              tooltip={false}
              required
              readOnly={!chat.canRename}
              editing={props.renaming}
              onEditingChange={props.onRenamingChange}
              onCommit={chat.rename}
            />
          </Breadcrumb.Root>
          {agent ? (
            <Badge variant="outline" className="shrink-0 max-md:hidden">
              <IconGhostFilled />
              {agent}
            </Badge>
          ) : null}
        </div>
      )}
      <ContextUsage
        sessionId={chat.root}
        usage={chat.contextUsage}
        onCompact={chat.child || !chat.canCompact ? undefined : chat.compact}
      />
      <PageActions chat={chat} onRename={() => props.onRenamingChange(true)} />
      <Button
        variant="ghost"
        size="icon"
        aria-label={props.panel ? "Close panel" : "Open panel"}
        aria-pressed={props.panel}
        className="text-muted-foreground aria-pressed:bg-secondary aria-pressed:text-foreground"
        onClick={props.onTogglePanel}
      >
        <IconLayoutSidebarRight stroke={2.25} />
      </Button>
    </Breadcrumb.Header>
  )
}

const panelMin = 320

const chatMin = 512

const panelSize = (width: number | null) =>
  `clamp(${panelMin}px, ${width === null ? "min(40vw, 640px)" : `${width}px`}, calc(100cqw - ${chatMin}px))`

const paneOf = (layout: ChatWorkspace.Layout & { readonly narrow: boolean }) => {
  const isExpanded = layout.isExpanded && !layout.narrow
  const isEither = layout.isOpen && (layout.narrow || isExpanded)
  return {
    isOpen: layout.isOpen,
    isExpanded,
    isChatHidden: isEither && !layout.isChatShown,
    isPanelShown: layout.isOpen && !(layout.narrow && layout.isChatShown),
    isPanelWide: isEither,
  }
}

const hiddenPane = "invisible absolute inset-0"

function chatPaneClass(pane: ReturnType<typeof paneOf>) {
  if (pane.isChatHidden) return cn("flex flex-col", hiddenPane)
  return cn(
    "relative flex min-w-0 flex-col",
    pane.isExpanded ? "w-[clamp(--spacing(96),42cqw,--spacing(150))] shrink-0" : "flex-1",
  )
}

function panelPaneClass(pane: ReturnType<typeof paneOf>) {
  if (!pane.isOpen) return "w-0"
  if (!pane.isPanelShown) return hiddenPane
  return pane.isPanelWide ? "min-w-0 flex-1" : "w-(--panel-width)"
}

const ownsEscape =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="alertdialog"], [role^="menu"], [role="listbox"]'

function useRestoreKey(input: { readonly expanded: boolean; readonly onRestore: () => void }) {
  Keyboard.useKeyDown((event) => {
    if (event.key !== "Escape" || event.defaultPrevented || !input.expanded) return
    if (event.target instanceof Element && event.target.closest(ownsEscape)) return
    event.preventDefault()
    input.onRestore()
  })
}

const sizePanel = (node: HTMLDivElement | null, width: number | null) =>
  node?.style.setProperty("--panel-width", panelSize(width))

function useChatLayout(sessionId: string) {
  const layout = useRef<HTMLDivElement>(null)
  const isNarrow = useNarrower(layout, panelMin + chatMin)
  const workspace = ChatWorkspace.useWorkspace(sessionId)
  const arrange = workspace.arrange
  const width = Preference.usePreference(ChatPreferences.panelWidth)
  return {
    layout,
    width,
    attach: (node: HTMLDivElement | null) => {
      layout.current = node
      sizePanel(node, width)
    },
    isNarrow,
    isOpen: workspace.isOpen,
    isChatShown: workspace.isChatShown,
    isSwitching: isNarrow && workspace.isOpen,
    saved: workspace.panel,
    pane: paneOf({ ...workspace, narrow: isNarrow }),
    showChat: (isChatShown: boolean) => arrange({ isChatShown }),
    showWorkspace: () => arrange({ isOpen: true, ...(isNarrow && { isChatShown: false }) }),
    showBesideChat: () => arrange({ isOpen: true, ...(isNarrow && { isChatShown: true }) }),
    expand: (isExpanded: boolean) => arrange({ isExpanded, isChatShown: false }),
    close: () => arrange({ isOpen: false, isExpanded: false, isChatShown: false }),
  }
}

type ChatLayout = ReturnType<typeof useChatLayout>

function useNotes(chat: Chat, view: ChatLayout, onPanel: (target: PanelTarget) => void): NotesInfo {
  const looks = DeviceLooks.useLooks()
  const { previews } = usePreviews(chat.root)
  const devices = new Set<string>(previews.flatMap((each) => (Preview.isDevice(each.kind) ? [each.id] : [])))
  const [focus, setFocus] = useState<NotesInfo["focus"]>()
  const [reattaching, setReattaching] = useState<string>()
  const onFocus = (id: string | undefined) => setFocus(id ? { id, key: crypto.randomUUID() } : undefined)
  return {
    ...looks,
    isOnDevice: (note) => devices.has(note.previewID),
    store: chat.draftStore,
    submitted: PreviewNotes.submitted(chat.messages),
    focus,
    reattaching,
    onFocus,
    onReattach: setReattaching,
    onOpen: (note, options) => {
      onPanel({ kind: "preview", previewID: note.previewID, name: note.preview })
      onFocus(note.id)
      setReattaching(options?.isReattaching ? note.id : undefined)
    },
    onChat: () => {
      if (view.pane.isChatHidden) view.showChat(true)
    },
  }
}

function PanelHandle(props: { layout: ChatLayout["layout"]; width: number | null }) {
  const { layout, width } = props
  const setPreference = Preference.useSetPreference()
  return (
    <ResizeHandle
      label="Resize panel"
      side="left"
      width={width ?? undefined}
      min={panelMin}
      max={() => (layout.current?.getBoundingClientRect().width ?? window.innerWidth) - chatMin}
      onResize={(next) => {
        layout.current?.setAttribute("data-resizing", "")
        sizePanel(layout.current, next)
      }}
      onCommit={(next) => {
        layout.current?.removeAttribute("data-resizing")
        setPreference(ChatPreferences.panelWidth, next)
      }}
      onReset={() => setPreference(ChatPreferences.panelWidth, null)}
    />
  )
}

const mostFrames = 60

// oxlint-disable-next-line ren/no-comments -- A hidden or inert element takes no focus. The chat shows after the next render, and with reduced motion the end of `invisible` reaches nested elements one frame at a time.
const focusOnceShown = (element: HTMLElement, frames = mostFrames) => {
  element.focus({ preventScroll: true })
  if (document.activeElement === element) element.scrollIntoView({ block: "center" })
  else if (frames > 0) requestAnimationFrame(() => focusOnceShown(element, frames - 1))
}

function showInChat(view: ChatLayout, request: PreviewRequests.Open | undefined) {
  if (view.pane.isChatHidden) view.showChat(true)
  const card = request && view.layout.current?.querySelector<HTMLElement>(`[data-preview-request="${request.id}"]`)
  if (card) focusOnceShown(card)
}

function PanelPane(props: { chat: Chat; view: ChatLayout; request: PanelRequest | undefined }) {
  const { chat, view } = props
  const pane = view.pane
  const mentionFile = (path: string) =>
    chat.draftStore.update((draft) =>
      Composer.withText(draft, Mentions.insertFile(draft.text, path, draft.text.length).text),
    )
  return (
    <div
      inert={!pane.isPanelShown}
      className={cn(
        "shrink-0 overflow-hidden transition-[width] duration-200 ease-linear in-data-resizing:transition-none motion-reduce:transition-none",
        panelPaneClass(pane),
      )}
    >
      <div className={cn("relative h-full", pane.isPanelWide ? "w-full" : "w-(--panel-width)")}>
        {view.isOpen && !pane.isPanelWide ? <PanelHandle layout={view.layout} width={view.width} /> : null}
        <WorkspacePanel
          key={chat.root}
          root={chat.root}
          hand={chat.hand.info}
          saved={view.saved}
          messages={chat.messages}
          request={props.request}
          browserIds={chat.browserIds}
          shown={pane.isPanelShown}
          expanded={pane.isExpanded}
          narrow={view.isNarrow}
          running={chat.busy}
          requests={chat.previewRequests}
          onShowInChat={(request) => showInChat(view, request)}
          chatButton={
            pane.isExpanded ? (
              <ChatButton
                store={chat.draftStore}
                waiting={chat.needsPerson}
                shown={view.isChatShown}
                onToggle={() => view.showChat(!view.isChatShown)}
              />
            ) : null
          }
          onExpand={view.expand}
          onClose={view.close}
          onArrival={view.showBesideChat}
          onOpenChild={(id) => {
            if (pane.isPanelWide) view.showChat(true)
            chat.openChild(id)
          }}
          onMention={mentionFile}
        />
      </div>
    </div>
  )
}

function ChatPane(props: { chat: Chat; view: ChatLayout; header: ReactNode }) {
  const { chat, view } = props
  return (
    <div inert={view.pane.isChatHidden} className={chatPaneClass(view.pane)}>
      {props.header}
      {chat.failed ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
          Ren couldn’t open this chat.
          <Button variant="outline" onClick={chat.reopen}>
            Try again
          </Button>
        </div>
      ) : (
        <ChatThread chat={chat} />
      )}
      {chat.child ? null : <TurnRail messages={chat.messages} />}
    </div>
  )
}

export function ChatPage() {
  const params = route.useParams()
  const search = route.useSearch()
  const navigate = useNavigate()
  const view = useChatLayout(params.sessionId)
  const [renaming, setRenaming] = useState(false)
  const [pending, setPending] = useState<{ readonly chat: string; readonly request: PanelRequest }>()
  const sendRequest = (next: PanelTarget) =>
    setPending({ chat: params.sessionId, request: { ...next, id: crypto.randomUUID() } })
  const requestPanel = (next: PanelTarget) => {
    view.showWorkspace()
    sendRequest(next)
  }
  const chat = useChat(params.sessionId, {
    child: search.child,
    workspace: {
      openTerminal: () => requestPanel({ kind: "terminal" }),
      openFile: (path) => requestPanel({ kind: "files", path }),
      openBrowser: () => {
        view.showBesideChat()
        sendRequest({ kind: "browser" })
      },
    },
    onRename: () => setRenaming(true),
    onNew: (spaceId) => void navigate({ to: "/", search: spaceId ? { spaceId } : {} }),
    onChild: (id) =>
      void navigate({
        to: "/sessions/$sessionId",
        params: { sessionId: params.sessionId },
        search: id ? { child: id } : {},
      }),
    onArchived: () => void navigate({ to: "/" }),
  })
  const notes = useNotes(chat, view, requestPanel)
  useLinkedPreview(search.preview, (previewID) => {
    requestPanel({ kind: "preview", previewID, name: "Preview" })
    void navigate({
      to: "/sessions/$sessionId",
      params: { sessionId: params.sessionId },
      search: search.child ? { child: search.child } : {},
      replace: true,
    })
  })
  useRestoreKey({ expanded: view.pane.isExpanded, onRestore: () => view.expand(false) })
  const header = (
    <ChatHeader
      chat={chat}
      panel={view.isOpen}
      renaming={renaming}
      onRenamingChange={setRenaming}
      onTogglePanel={view.isOpen ? view.close : view.showWorkspace}
    />
  )
  return (
    <div ref={(node) => view.attach(node)} className="@container flex min-h-0 flex-1 flex-col">
      {view.isSwitching ? (
        <Breadcrumb.Header className="mx-2 max-md:pl-10 md:mx-4">
          <PaneSwitch
            store={chat.draftStore}
            waiting={chat.needsPerson}
            chatShown={view.isChatShown}
            onChange={view.showChat}
          />
          <PageActions
            chat={chat}
            onRename={() => {
              view.showChat(true)
              setRenaming(true)
            }}
          />
        </Breadcrumb.Header>
      ) : null}
      <OpenPanel value={chat.child ? undefined : requestPanel}>
        <NotesContext value={notes}>
          <ComputerName value={chat.hand.info?.name}>
            <div className="relative flex min-h-0 flex-1">
              <ChatPane chat={chat} view={view} header={view.isSwitching && !chat.child && !renaming ? null : header} />
              <PanelPane
                chat={chat}
                view={view}
                request={pending?.chat === params.sessionId ? pending.request : undefined}
              />
            </div>
          </ComputerName>
        </NotesContext>
      </OpenPanel>
    </div>
  )
}

export function SessionThread(props: { sessionId: string; dock?: ReactNode }) {
  const chat = useChat(props.sessionId, {})
  return <ChatThread chat={chat} dock={props.dock} />
}
