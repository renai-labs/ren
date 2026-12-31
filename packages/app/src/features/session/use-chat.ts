import { Seed, SessionPages } from "@ren/client/react"
import { use, useState, useTransition } from "react"
import { useAtomRefresh } from "@effect/atom-react"
import {
  ChatState,
  ClientCommand,
  Composer,
  ModelChoice,
  PreviewNotes,
  SessionLive,
  SessionTasks,
  SessionTitle,
  TimelineDetail,
  type ChatSession,
  type Family,
  type Mentions,
  PreviewRequests,
} from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import type { SessionModel } from "@ren/schema/session/model"
import type { SessionInfo } from "@ren/client"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Effect, Option, SubscriptionRef } from "effect"
import { AsyncResult } from "effect/reactivity"
import { toast } from "@ren/ui/sonner"
import { Preference } from "../../lib/preference.js"
import { quoteOf } from "./use-chat-quote.js"
import { useMe } from "../../lib/use-me.js"
import { useMembers } from "../../lib/use-members.js"
import { useModels } from "../../lib/use-models.js"
import { useSpaces } from "../../lib/use-spaces.js"
import { errorMessage, errorStatus } from "../../lib/errors.js"
import { useComposerSuggestions } from "./use-composer-suggestions.js"
import { KeptFiles } from "./kept-files.js"
import { notificationsOf } from "./chat-view.js"
import { NotesContext } from "./notes-context.js"
import { useStartingChat } from "../../lib/chat.js"
import { Notify } from "../../lib/notify.js"
import { ChatPreferences } from "../../lib/chat-preferences.js"
import { Drafts } from "../../lib/drafts.js"
import { RouterContext } from "../../lib/router-context.js"
import { Keyboard } from "../../platform/keyboard.js"
import { useShellHistory } from "../../lib/use-shell-history.js"
import { Browser } from "../../lib/browser.js"
import { HandlerSlot } from "../../lib/handler-slot.js"

export interface WorkspaceCommands {
  readonly openTerminal: () => void
  readonly openFile: (path: string) => void
  readonly openBrowser: () => void
}

function useChatSuggestions(input: {
  root: Session.ID
  capabilities: SessionInfo["capabilities"] | undefined
  messages: ReadonlyArray<SessionMessage.Info>
  reverted: boolean
  model: SessionModel.Ref | undefined
  spaceId: string | undefined
  mentions: ReadonlyArray<Composer.MentionedApp>
  picked: ReadonlyArray<Mentions.Token>
  canChooseModel: boolean
  onChooseModel: () => void
  workspace: WorkspaceCommands | undefined
  onRename: (() => void) | undefined
  onNew: ((spaceId: string | undefined) => void) | undefined
  rename: (title: string) => Promise<unknown>
  apps: () => void
}) {
  const compact = ChatReact.useAction(input.root, (opened, next: SessionModel.Ref | undefined) => opened.compact(next))
  const revert = ChatReact.useAction(input.root, (opened, id: SessionMessage.ID) => opened.revert(id))
  const redo = ChatReact.useAction(input.root, (opened) => opened.redo)
  const lastUser = input.messages.findLast((message) => message.type === "user")
  const revertable = input.capabilities?.revert !== false
  const fail = (title: string) => (error: unknown) => toast.error(title, { description: errorMessage(error) })
  const command = ChatReact.useAction(input.root, (opened, request: ChatSession.CommandInput) =>
    opened.command(request),
  )
  const actions: Record<ClientCommand.ID, (text: string) => void> = {
    "model.choose": () => input.onChooseModel(),
    "session.compact": () => void compact(input.model).catch(fail("Could not compact the chat")),
    "session.undo": () => lastUser && void revert(lastUser.id).catch(fail("Could not undo")),
    "session.redo": () => void redo().catch(fail("Could not restore messages")),
    "session.new": () => input.onNew?.(input.spaceId),
    "panel.terminal": () => input.workspace?.openTerminal(),
    "file.open": (text) => input.workspace?.openFile(text),
    "session.rename": (text) => (text ? void input.rename(text) : input.onRename?.()),
    "apps.open": () => input.apps(),
  }
  const runClient = (id: ClientCommand.ID, text: string) => actions[id](text)
  const suggestions = useComposerSuggestions({
    root: input.root,
    spaceId: input.spaceId,
    mentions: input.mentions,
    picked: input.picked,
    commands: input.capabilities?.commands !== false,
    client: {
      "model.choose": input.canChooseModel,
      "session.compact": input.capabilities?.compact !== false && lastUser !== undefined,
      "session.undo": revertable && lastUser !== undefined,
      "session.redo": revertable && input.reverted,
      "session.new": input.onNew !== undefined,
      "panel.terminal": input.workspace !== undefined,
      "file.open": input.workspace !== undefined,
      "session.rename": input.onRename !== undefined && input.capabilities?.rename !== false,
      "apps.open": input.spaceId !== undefined,
    },
    onClient: runClient,
  })
  return {
    suggest: suggestions.suggest,
    run: (
      request: ChatSession.PromptInput & { text: string },
      prompt: (request: ChatSession.PromptInput) => Promise<unknown>,
    ) => {
      const client = request.presentation ? undefined : suggestions.client(request.text)
      if (client) return Promise.resolve(runClient(client.id, client.input))
      const slash = request.presentation ? undefined : suggestions.slash(request.text)
      const selection = {
        ...(request.delivery && { delivery: request.delivery }),
        ...(request.model && { model: request.model }),
      }
      if (slash) return command({ name: slash.name, ...suggestions.resolve(slash.text), ...selection })
      const presentation = request.presentation
      const resolved = suggestions.resolve(presentation?.displayText ?? request.text)
      return prompt({
        ...request,
        ...resolved,
        text: presentation ? Composer.withComments(resolved.text, presentation.comments) : resolved.text,
        ...(presentation && { presentation: { displayText: resolved.text, comments: presentation.comments } }),
      })
    },
  }
}

const handEvery = 10_000

const changingHandEvery = 2_000

function useHand(root: Session.ID, boot: ChatSession.Boot | undefined) {
  const { api } = RouterContext.useRouterContext()
  const state = useQuery({
    ...api.chat.state.queryOptions({ id: root }),
    enabled: boot?._tag === "Ready",
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.state.status === "starting" || query.state.data?.move ? changingHandEvery : handEvery,
  })
  // oxlint-disable-next-line ren/no-comments -- An answer that Ren no longer gives, such as after a revert, is not kept on the screen. A request that failed says nothing about the device, so its last state stays.
  const info = errorStatus(state.error) === 404 ? undefined : state.data
  return { info, isStarting: info?.state.status === "starting" }
}

const openingOf = (
  state: ChatState.State,
  view: { readonly viewed: Session.ID; readonly rows: ReadonlyArray<unknown>; readonly loading: boolean },
) =>
  view.loading ||
  (view.rows.length === 0 && (ChatState.more(state, view.viewed) || ChatState.loadingHistory(state, view.viewed)))

const startupOf = (
  state: ChatState.State,
  view: { readonly viewed: Session.ID; readonly rows: ReadonlyArray<unknown>; readonly loading: boolean },
  input: {
    readonly boot: ChatSession.Boot | undefined
    readonly statuses: ReadonlyMap<string, ChatState.PendingStatus>
  },
) => {
  const opening = openingOf(state, view)
  const boot = input.boot?._tag
  const last = ChatState.messages(state, view.viewed).at(-1)
  const waiting =
    boot !== "Failed" &&
    boot !== "Stopped" &&
    ((last?.type === "user" && !state.stalled.has(last.id)) || [...input.statuses.values()].includes("starting"))
  const starting = waiting && (boot === undefined || boot === "Checking" || boot === "Starting")
  return { opening, waiting, starting, preparing: starting || opening }
}

const liveTimeline = (options: { readonly fold: boolean; readonly detail: TimelineDetail.Detail }) =>
  options.fold && TimelineDetail.live(options.detail)

const childOf = (
  options: { readonly child?: string | undefined; readonly onChild?: unknown },
  local: Session.ID | undefined,
) => {
  if (!options.onChild) return local
  return options.child ? Session.ID.make(options.child) : undefined
}

const capabilitiesOf = (info: { readonly capabilities: SessionInfo["capabilities"] } | undefined) => ({
  capabilities: info?.capabilities,
  canChooseModel: info?.capabilities.model !== false,
  canQueue: info?.capabilities.queue !== false,
  canRevert: info?.capabilities.revert !== false,
  canRename: info?.capabilities.rename !== false,
  canCompact: info?.capabilities.compact !== false,
  canReadFiles: info?.capabilities.files === true,
})

const viewerOf = (user: {
  readonly id: string
  readonly name: string
  readonly email: string
  readonly image?: string | null | undefined
}) => ({
  id: user.id,
  name: user.name || user.email,
  image: user.image ?? undefined,
})

function useBackgroundWork(root: Session.ID, child: Session.ID | undefined, activity: ReadonlyArray<Family.Activity>) {
  const background = ChatReact.useAction(root, (opened) => opened.background)
  const blocking = activity.some((item) => item.blocking)
  const move = () =>
    void background().catch((error: unknown) =>
      toast.error("Could not move the work to the background", { description: errorMessage(error) }),
    )
  Keyboard.useKeyDown((event) => {
    if (child || !blocking || event.key !== "b" || !event.ctrlKey || event.metaKey || event.altKey) return
    event.preventDefault()
    event.stopPropagation()
    move()
  })
  if (child) return
  return { blocking, onMove: move }
}

const visibleTasks = <A>(
  tasks: ReadonlyArray<A>,
  state: { readonly running: boolean; readonly unfinished: boolean },
) => (tasks.length > 0 && (state.running || state.unfinished) ? tasks : [])

export function useChat(
  sessionId: string,
  options: {
    readonly child?: string | undefined
    readonly onChild?: ((id: Session.ID | undefined) => void) | undefined
    readonly onArchived?: (() => void) | undefined
    readonly workspace?: WorkspaceCommands | undefined
    readonly onRename?: (() => void) | undefined
    readonly onNew?: ((spaceId: string | undefined) => void) | undefined
  },
) {
  const { api, platform, queryClient } = RouterContext.useRouterContext()
  const params = { sessionId }
  const me = useMe()
  const root = Session.ID.make(params.sessionId)
  const [localChild, setLocalChild] = useState<Session.ID>()
  const child = childOf(options, localChild)
  const start = useStartingChat(root)
  const stored = useQuery({
    ...api.session.get.queryOptions({ idOrSlug: params.sessionId }),
    ...Seed.fromList<SessionInfo>(
      queryClient,
      [api.session.list.queryKey(), SessionPages.keys.all()],
      params.sessionId,
    ),
    enabled: !start.creating,
  })
  const detail = Preference.usePreference(ChatPreferences.timelineDetail)
  const fold = Preference.usePreference(ChatPreferences.steps) !== "all"
  const backgroundActivity = Preference.usePreference(ChatPreferences.backgroundActivity)
  const view = ChatReact.useView(root, child, detail)
  const state = view.state
  const info = state.info[root]
  const running = ChatState.activity(state, root) === "running"
  const title = SessionTitle.display(info?.title ?? stored.data?.title)
  const spaceId = stored.data?.spaceId ?? start.spaceId
  const spaceName = useSpaces().spaceName(spaceId)
  const members = useMembers().members
  const models = ChatReact.useModels(root)
  const catalog = useModels(root, spaceId)
  const modelList = AsyncResult.isSuccess(models) ? models.value : catalog.models
  const draftStore = Drafts.useStore(Drafts.session(root))
  const shell = Drafts.useValue(draftStore, Composer.isShell)
  const runner = HandlerSlot.useSlot<Runner>()
  const [reverting, setReverting] = useState(false)
  const [picking, setPicking] = useState(false)
  const abilities = capabilitiesOf(info)
  const boot = AsyncResult.getOrElse(view.session.boot, () => undefined)
  const browserIds = Browser.idsOf(ChatState.messages(state, root))
  Browser.useAutoOpen(root, { ids: browserIds, running, onOpen: () => options.workspace?.openBrowser() })
  const prompt = ChatReact.usePrompt(root)
  const runShell = ChatReact.useAction(root, (opened, command: string) => opened.runShell(command))
  const shellHistory = useShellHistory()
  const retryMessage = ChatReact.useAction(root, (opened, id: SessionMessage.ID) => opened.retryMessage(id))
  const removeMessage = ChatReact.useAction(root, (opened, id: SessionMessage.ID) => opened.removeMessage(id))
  const interrupt = ChatReact.useAction(root, (opened) => opened.interrupt)
  const retryNow = ChatReact.useAction(root, (opened) => opened.retryNow)
  const cancelQueued = ChatReact.useAction(root, (opened, id: SessionMessage.ID) => opened.cancelInput(id))
  const steerQueued = ChatReact.useAction(root, (opened, id: SessionMessage.ID) => opened.steerInput(id))
  const loadMore = ChatReact.useAction(root, (opened) => opened.loadMore(view.viewed))
  const loadAll = ChatReact.useAction(root, (opened) => opened.loadMore(view.viewed, true))
  const revertForEdit = ChatReact.useAction(root, (opened, id: SessionMessage.ID) =>
    opened.revert(id).pipe(
      Effect.andThen(SubscriptionRef.get(opened.state)),
      Effect.map((now) => ChatState.keptFiles(now, root)),
    ),
  )
  const undoKeptFiles = ChatReact.useAction(root, (opened) => opened.undoKeptFiles)
  const redo = ChatReact.useAction(root, (opened) => opened.redo)
  const undo = ChatReact.useAction(root, (opened) => opened.undo)
  const renameAction = ChatReact.useAction(root, (opened, next: string) => opened.rename(next))
  const rename = (next: string) =>
    renameAction(next).catch((error: unknown) => {
      toast.error("Couldn’t rename the chat", { description: errorMessage(error) })
    })
  const [appsOpen, setAppsOpen] = useState(false)
  const compact = ChatReact.useAction(root, (opened, next: SessionModel.Ref | undefined) => opened.compact(next))
  const reopen = useAtomRefresh(ChatReact.useAtoms().session(root))
  const restart = ChatReact.useAction(root, (opened) => opened.retry)
  const archive = useMutation(api.session.archive.mutationOptions())
  const backgroundWork = useBackgroundWork(root, child, view.activity)
  const reverted = ChatState.revertMessageID(state, root) !== undefined
  const keptFiles = ChatState.keptFiles(state, root)
  const tasks = SessionTasks.latest(ChatState.messages(state, root))

  const foldMessages = Preference.usePreference(ChatPreferences.foldMessages)
  const blocked = Boolean(view.permission ?? view.form)
  const previewRequests = PreviewRequests.open(ChatState.messages(state, root))
  Notify.useChatNotifications({ root, title, running, ...notificationsOf(state, root) })
  SessionPages.useLive(api, root, SessionLive.of(state, root))

  const chatModel = ChatState.model(state, root)
  const switchTo = () => Composer.switching(draftStore.get(), chatModel)
  const run: Runner = (request, send) => {
    const current = runner.get()
    return current ? current(request, send) : send(request)
  }
  const statuses = ChatState.pendingStatuses(state, view.viewed)
  const hand = useHand(root, boot)
  return {
    root,
    child,
    title,
    spaceId,
    spaceName,
    viewer: viewerOf(me.user),
    fold,
    detail,
    simple: liveTimeline({ fold, detail }),
    foldMessages,
    hand,
    blocked,
    previewRequests,
    needsPerson: blocked || previewRequests.length > 0,
    view: { root, sessionID: view.viewed },
    messages: view.messages,
    contextUsage: view.contextUsage,
    rows: view.rows,
    activeMessageID: view.projection?.activeMessageID,
    busy: view.running,
    activity: view.activity,
    background: backgroundWork,
    backgroundActivity,
    working: view.working,
    ...startupOf(state, view, { boot, statuses }),
    statuses,
    people: new Map(members.map((member) => [member.id, { name: member.name, image: member.image }])),
    modelNames: new Map(modelList.map((each) => [each.id, each.name])),
    more: ChatState.more(state, view.viewed),
    loading: view.loading,
    loadingHistory: ChatState.loadingHistory(state, view.viewed),
    childTitle: child && SessionTitle.child(state, child),
    requests: {
      permission: view.permission,
      permissionTitle: view.permissionTitle,
      form: view.form,
      formTitle: view.formTitle,
      formExpired: view.formExpired,
    },
    tasks: visibleTasks(tasks, { running, unfinished: SessionTasks.unfinished(tasks) }),
    browserIds,
    running,
    queued: Composer.queued(ChatState.pending(state, root)),
    removeQueued: (id: SessionMessage.ID) =>
      void cancelQueued(id).catch((error: unknown) =>
        toast.error("Could not remove the message", { description: errorMessage(error) }),
      ),
    sendQueuedNow: (id: SessionMessage.ID) =>
      void steerQueued(id).catch((error: unknown) =>
        toast.error("Could not send the message now", { description: errorMessage(error) }),
      ),
    reverted,
    keptFiles,
    reverting,
    failed: AsyncResult.isFailure(view.session.state),
    boot,
    draftStore,
    chatModel,
    fallbackModel: catalog.fallback,
    runner,
    prompt,
    runShell,
    workspace: options.workspace,
    onRename: options.onRename,
    onNew: options.onNew,
    models: modelList,
    modelsLoading: AsyncResult.isInitial(models) && catalog.loading,
    ...abilities,
    picking,
    setPicking,
    chooseModel: (next: SessionModel.Ref) => {
      draftStore.update((current) => Composer.withModel(current, next))
    },
    quote: quoteOf({
      child,
      blocked,
      shell,
      canQueue: abilities.canQueue,
      running,
      followUp: ChatPreferences.followUp.read(platform.storage),
      model: switchTo,
      update: draftStore.update,
      send: (request) => run(request, prompt),
    }),
    shellHistory,
    connected: (app: string) => {
      const model = switchTo()
      void prompt({
        id: SessionMessage.ID.create(),
        text: `I connected ${app}.`,
        delivery: running ? ChatPreferences.followUp.read(platform.storage) : "steer",
        ...(model && { model }),
      }).catch((error: unknown) => toast.error("Could not send your message", { description: errorMessage(error) }))
    },
    resend: (text: string) => {
      const model = switchTo()
      void prompt({
        id: SessionMessage.ID.create(),
        text,
        delivery: "steer",
        ...(model && { model }),
      }).catch((error: unknown) => toast.error("Could not send your message", { description: errorMessage(error) }))
    },
    retryUnsent: (id: SessionMessage.ID) =>
      void retryMessage(id).catch((error: unknown) =>
        toast.error("Could not send your message", { description: errorMessage(error) }),
      ),
    removeUnsent: (id: SessionMessage.ID) =>
      void removeMessage(id).then(
        (item) => {
          if (!item) return
          draftStore.update((current) => {
            const next = Composer.recall(current, item)
            return item.files?.length && spaceId && !next.chat
              ? Composer.withChat(next, { sessionId: root, spaceId })
              : next
          })
        },
        (error: unknown) => toast.error("Could not remove your message", { description: errorMessage(error) }),
      ),
    stop: () =>
      void interrupt().catch((error: unknown) =>
        toast.error("Could not stop Ren", { description: errorMessage(error) }),
      ),
    loadMore: () =>
      void loadMore().catch((error: unknown) =>
        toast.error("Could not load earlier messages", { description: errorMessage(error) }),
      ),
    loadAll: () =>
      void loadAll().catch((error: unknown) =>
        toast.error("Could not load earlier messages", { description: errorMessage(error) }),
      ),
    edit: (message: SessionMessage.User, text: string) => {
      setReverting(true)
      const request = Composer.request({ ...Composer.fromMessage(message), text })
      const model = switchTo()
      void revertForEdit(message.id)
        .then((kept) => {
          if (kept.length > 0)
            toast.warning("Some files stay as they are", {
              description: `Ren cannot tell who changed them: ${KeptFiles.nameOf(kept)}.`,
            })
          return prompt({
            id: SessionMessage.ID.create(),
            ...request,
            delivery: "steer",
            ...(model && { model }),
          })
        })
        .catch((error: unknown) => toast.error("Could not edit your message", { description: errorMessage(error) }))
        .finally(() => setReverting(false))
    },
    rename,
    apps: { open: appsOpen, onOpenChange: setAppsOpen },
    prompted: ChatState.visibleUserMessages(state, root).length > 0,
    undo: () =>
      void undo().then(
        (message) => {
          if (Option.isSome(message))
            draftStore.update((current) => Composer.fromHistory(current, Composer.fromMessage(message.value)))
        },
        (error: unknown) => toast.error("Could not undo the last message", { description: errorMessage(error) }),
      ),
    compact: () =>
      void compact(switchTo()).catch((error: unknown) =>
        toast.error("Could not compact the chat", { description: errorMessage(error) }),
      ),
    undoKeptFiles: () =>
      void undoKeptFiles().catch((error: unknown) =>
        toast.error("Could not undo these files", { description: errorMessage(error) }),
      ),
    restore: () =>
      void redo().catch((error: unknown) =>
        toast.error("Could not restore messages", { description: errorMessage(error) }),
      ),
    reopen,
    retryNow: () => void retryNow(),
    retry: () =>
      void restart().catch((error: unknown) =>
        toast.error("Could not start this chat again", { description: errorMessage(error) }),
      ),
    openChild: (id: Session.ID | undefined) => (options.onChild ? options.onChild(id) : setLocalChild(id)),
    archive: () =>
      archive.mutateAsync(
        { id: root },
        {
          onSuccess: () => {
            toast.success("Chat archived")
            options.onArchived?.()
          },
        },
      ),
  }
}

const useNoteCheck = () => {
  const notes = use(NotesContext)
  return (store: Drafts.Store) => {
    const onDevices = PreviewNotes.drafts(Composer.quotes(store.get())).filter((note) => notes?.isOnDevice(note))
    if (!notes || onDevices.length === 0) return
    return PreviewNotes.checked(onDevices, notes.look).then((checked) => {
      for (const { note, issue } of checked)
        store.update((draft) =>
          Composer.withQuoteChanged(draft, note.id, (quote) => PreviewNotes.withIssue(quote, issue)),
        )
      return PreviewNotes.problemOf(checked)
    })
  }
}

type Runner = (
  request: ChatSession.PromptInput & { text: string },
  send: (request: ChatSession.PromptInput) => Promise<unknown>,
) => Promise<unknown>

// oxlint-disable-next-line ren/no-comments -- The draft and its suggestions live here, under the composer, so typing re-renders the composer and not the transcript beside it.
export function useChatComposer(chat: ReturnType<typeof useChat>) {
  const { platform } = RouterContext.useRouterContext()
  const store = chat.draftStore
  const draft = Drafts.useValue(store, (current) => current)
  const history = Drafts.useHistory()
  const switchTo = Composer.switching(draft, chat.chatModel)
  const suggestions = useChatSuggestions({
    root: chat.root,
    capabilities: chat.capabilities,
    messages: chat.messages,
    reverted: chat.reverted,
    model: switchTo,
    spaceId: chat.spaceId,
    mentions: Composer.mentions(draft),
    picked: Composer.picked(draft),
    canChooseModel: chat.canChooseModel,
    onChooseModel: () => chat.setPicking(true),
    workspace: chat.workspace,
    onRename: chat.onRename,
    onNew: chat.onNew,
    rename: chat.rename,
    apps: () => chat.apps.onOpenChange(true),
  })
  HandlerSlot.useFill(chat.runner, suggestions.run)
  const [failure, setFailure] = useState<string>()
  const check = useNoteCheck()
  const [isChecking, startChecking] = useTransition()
  const submit = (options: { readonly alternative: boolean }) => {
    const current = store.get()
    if (Composer.isShell(current)) {
      const command = Composer.message(current).trim()
      if (!command) return
      chat.shellHistory.add(command)
      store.set(Composer.emptyShell)
      void chat.runShell(command).catch((error: unknown) => {
        store.update((now) => (Composer.isBlank(now) ? current : now))
        toast.error("Couldn’t run the command", { description: errorMessage(error) })
      })
      return
    }
    const request = Composer.request(current)
    const text = request.text.trim()
    if (!text) return
    const id = Composer.messageID(current) ?? SessionMessage.ID.create()
    setFailure(undefined)
    const submission = Composer.submission(current, {
      working: chat.running,
      behavior: ChatPreferences.followUp.read(platform.storage),
      alternative: options.alternative,
      queue: chat.canQueue,
      current: chat.chatModel,
    })
    if (!submission) return
    void platform.requestNotifications?.()
    history.prepend(submission.sent)
    store.set(submission.next)
    const selection = { delivery: submission.delivery, ...(submission.model && { model: submission.model }) }
    void suggestions
      .run({ ...request, id, text, ...selection, files: Composer.files(current) }, chat.prompt)
      .catch((error: unknown) => {
        history.remove(submission.sent)
        store.update((now) => Composer.restore(now, submission.sent, id))
        if (Composer.quotes(current).some((quote) => quote.note)) return setFailure(errorMessage(error))
        toast.error("Could not send your message", {
          description: `${errorMessage(error)} Your draft has been kept.`,
        })
      })
  }
  return {
    draft,
    failure,
    isChecking,
    setDraft: store.set,
    files: { sessionId: chat.root, spaceId: chat.spaceId, update: store.update },
    suggest: suggestions.suggest,
    model: ModelChoice.forChat(chat.models, {
      picked: draft.model,
      chat: chat.chatModel,
      fallback: chat.fallbackModel,
    }),
    send: (options: { readonly alternative: boolean }) => {
      const checking = check(store)
      if (!checking) return submit(options)
      setFailure(undefined)
      startChecking(async () => {
        const problem = await checking
        if (problem) return setFailure(problem)
        submit(options)
      })
    },
  }
}

export function useSubagentChat(root: Session.ID, child: Session.ID) {
  const me = useMe()
  const detail = Preference.usePreference(ChatPreferences.timelineDetail)
  const fold = Preference.usePreference(ChatPreferences.steps) !== "all"
  const foldMessages = Preference.usePreference(ChatPreferences.foldMessages)
  const view = ChatReact.useView(root, child, detail)
  const loadMore = ChatReact.useAction(root, (opened) => opened.loadMore(child))
  return {
    view: { root, sessionID: child },
    messages: view.messages,
    rows: view.rows,
    activeMessageID: view.projection?.activeMessageID,
    busy: view.running,
    working: view.working,
    statuses: ChatState.pendingStatuses(view.state, child),
    viewer: viewerOf(me.user),
    more: ChatState.more(view.state, child),
    loading: view.loading,
    loadingHistory: ChatState.loadingHistory(view.state, child),
    loadMore: () =>
      void loadMore().catch((error: unknown) =>
        toast.error("Could not load earlier messages", { description: errorMessage(error) }),
      ),
    fold,
    detail,
    foldMessages,
    simple: liveTimeline({ fold, detail }),
  }
}
