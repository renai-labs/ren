import { SessionPages } from "@ren/client/react"
import type { SessionInfo } from "@ren/client"
import { ChatQueries } from "../../lib/chat-queries.js"
import { useState } from "react"
import { useAtomRefresh } from "@effect/atom-react"
import {
  ChatState,
  ModelChoice,
  Composer,
  SessionLive,
  SessionTasks,
  SessionTitle,
  TimelineDetail,
  type ChatSession,
} from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { Struct, type Effect } from "effect"
import { useMutation, useQuery } from "@tanstack/react-query"
import { AsyncResult } from "effect/reactivity"
import { toast } from "@ren/ui/sonner"
import { Preference } from "../../lib/preference.js"
import type { PromptInputBoot } from "./prompt-input.js"
import type { QuoteProps } from "./quote.js"
import { useMe } from "../../lib/use-me.js"
import { useMembers } from "../../lib/use-members.js"
import { useSpaces } from "../../lib/use-spaces.js"
import { errorMessage, reportFailure } from "../../lib/errors.js"
import { useComposerSuggestions } from "./use-mention-sources.js"
import { notificationsOf, useComposerModels, withUploadChat } from "./chat-view.js"
import { useStartingChat } from "../../lib/chat.js"
import { Notify } from "../../lib/notify.js"
import { ChatPreferences } from "../../lib/chat-preferences.js"
import { Drafts } from "../../lib/drafts.js"
import { RouterContext } from "../../lib/router-context.js"
import { Keyboard } from "../../platform/keyboard.js"
import { useShellHistory } from "../../lib/use-shell-history.js"
import { Browser } from "../../lib/browser.js"
import { useTerminalShells } from "./terminal-shells.js"
import type { PanelTarget } from "./workspace-panel.js"

type Action<Args extends unknown[] = []> = (
  chat: ChatSession.ChatSession,
  ...args: Args
) => Effect.Effect<unknown, unknown>

function useThread(root: Session.ID, child: Session.ID | undefined) {
  const user = useMe().user
  const detail = Preference.usePreference(ChatPreferences.timelineDetail)
  const fold = Preference.usePreference(ChatPreferences.steps) !== "all"
  const foldMessages = Preference.usePreference(ChatPreferences.foldMessages)
  const view = ChatReact.useView(root, child, detail)
  const act = ChatReact.useAction(root, (opened, action: Action) => action(opened))
  const command =
    <Args extends unknown[]>(action: Action<Args>, failure: string) =>
    (...args: Args) =>
      void act((chat) => action(chat, ...args)).catch(reportFailure(failure))
  const earlier = (all: boolean) =>
    command((chat) => chat.loadMore(view.viewed, all), "Could not load earlier messages")
  return {
    view,
    blocked: Boolean(view.permission ?? view.form),
    act,
    command,
    timeline: {
      view: { root, sessionID: view.viewed },
      ...Struct.pick(view, ["messages", "rows", "working", "loading"]),
      activeMessageID: view.projection?.activeMessageID,
      busy: view.running,
      statuses: ChatState.pendingStatuses(view.state, view.viewed),
      viewer: { id: user.id, name: user.name || user.email, image: user.image ?? undefined },
      more: ChatState.more(view.state, view.viewed),
      loadingHistory: ChatState.loadingHistory(view.state, view.viewed),
      onLoadMore: earlier(false),
      onSearchEarlier: earlier(true),
      fold,
      detail,
      foldMessages,
      simple: fold && TimelineDetail.live(detail),
    },
  }
}

export function useSubagentChat(root: Session.ID, child: Session.ID) {
  return useThread(root, child).timeline
}

export type ChatTimeline = ReturnType<typeof useChat>["timeline"]

function startupOf({ view, timeline }: ReturnType<typeof useThread>) {
  const session = view.session
  const boot = AsyncResult.getOrElse(session.boot, () => undefined)
  const status = (): PromptInputBoot | undefined => {
    if (boot && boot._tag !== "Ready") return boot
    if (AsyncResult.getOrElse(session.status, () => undefined) !== "reconnecting") return
    const retryAt = AsyncResult.getOrElse(session.retryAt, () => 0)
    return retryAt - Date.now() >= 2_000 ? { _tag: "Waiting", retryAt } : { _tag: "Reconnecting" }
  }
  const loading = timeline.loading || (!timeline.rows.length && (timeline.more || timeline.loadingHistory))
  const last = timeline.messages.at(-1)
  const tag = boot?._tag
  const waiting =
    tag !== "Failed" &&
    tag !== "Stopped" &&
    ((last?.type === "user" && !view.state.stalled.has(last.id)) ||
      [...timeline.statuses.values()].includes("starting"))
  const starting = waiting && [undefined, "Checking", "Starting"].includes(tag)
  return { timeline: { loading, waiting, starting }, input: { boot: status(), preparing: starting || loading } }
}

function useBackgroundWork({ view, timeline, command }: ReturnType<typeof useThread>, options: Options) {
  const root = timeline.view.root
  const messages = options.child ? ChatState.messages(view.state, root) : view.messages
  const running = options.child ? ChatState.activity(view.state, root) === "running" : view.running
  const tasks = SessionTasks.latest(messages)
  const terminal = useTerminalShells(root)
  const align = Preference.usePreference(ChatPreferences.backgroundActivity)
  const blocking = view.activity.some((item) => item.blocking)
  const move = command((chat) => chat.background, "Could not move the work to the background")
  Keyboard.useKeyDown((event) => {
    if (options.child || !blocking || event.key !== "b" || !event.ctrlKey || event.metaKey || event.altKey) return
    event.preventDefault()
    event.stopPropagation()
    move()
  })
  const visible = view.activity.filter(
    (item) => item.type !== "shell" || !terminal.has({ id: item.id, command: item.label }),
  )
  const terminalOnly = view.activity.length > 0 && visible.length === 0
  const items = visible.filter((item) => item.type === "subagent" || !(timeline.simple && item.blocking))
  return {
    running,
    browserIds: Browser.idsOf(messages),
    agent: messages.findLast((message) => message.type === "assistant")?.agent,
    queue: tasks.length && (running || SessionTasks.unfinished(tasks)) ? { tasks, running } : undefined,
    timeline: {
      busy: view.running && !terminalOnly,
      working: view.working && !terminalOnly,
      background: options.child ? undefined : { blocking, onMove: move },
    },
    activity: align === "off" ? undefined : { root, align, items, onOpenChild: options.onChild },
  }
}

type Options = {
  child: Session.ID | undefined
  onChild: (id: Session.ID | undefined) => void
  onArchived?: (() => void) | undefined
  workspace?: (target: PanelTarget) => void
  onRename?: (() => void) | undefined
  onNew?: ((spaceId: string | undefined) => void) | undefined
}

export function useChat(sessionId: string, options: Options) {
  const { api, platform } = RouterContext.useRouterContext()
  const root = Session.ID.make(sessionId)
  const { child, onChild: openChild, workspace, onNew } = options
  const start = useStartingChat(root)
  const stored = useQuery({ ...ChatQueries.useSession(sessionId), enabled: !start.creating })
  const thread = useThread(root, child)
  const { view, timeline, act, command, blocked } = thread
  const startup = startupOf(thread)
  const state = view.state
  const info = state.info[root]
  const { running, browserIds, timeline: activity, ...panels } = useBackgroundWork(thread, options)
  const title = SessionTitle.display(info?.title ?? stored.data?.title)
  const spaceId = stored.data?.spaceId ?? start.spaceId
  const spaceName = useSpaces().spaceName(spaceId)
  const people = useMembers().byId
  const capabilities = info?.capabilities
  const models = useComposerModels(spaceId, ChatReact.useModels(root))
  const draftStore = Drafts.useStore(Drafts.session(root))
  const shell = Drafts.useValue(draftStore, Composer.isShell)
  const [reverting, setReverting] = useState(false)
  Browser.useAutoOpen(root, { ids: browserIds, running, onOpen: () => workspace?.({ kind: "browser" }) })
  const prompt = ChatReact.usePrompt(root)
  const removeMessage = ChatReact.useAction(root, (opened, id: SessionMessage.ID) => opened.removeMessage(id))
  const rename = (next: string) => act((chat) => chat.rename(next)).catch(reportFailure("Couldn’t rename the chat"))
  const [appsOpen, setAppsOpen] = useState(false)
  const reopen = useAtomRefresh(ChatReact.useAtoms().session(root))
  const archive = useMutation(api.session.archive.mutationOptions())
  const reverted = ChatState.revertMessageID(state, root) !== undefined
  const restore = command((chat) => chat.redo, "Could not restore messages")

  Notify.useChatNotifications({ root, title, running, ...notificationsOf(state, root) })
  SessionPages.useLive(api, root, SessionLive.of(state, root))

  const chatModel = ChatState.model(state, root)
  const enabled = (key: keyof SessionInfo["capabilities"]) => capabilities?.[key] !== false
  const allowed = <T>(key: keyof SessionInfo["capabilities"], action: T) => (enabled(key) ? action : undefined)
  const canQueue = enabled("queue")
  const canRevert = enabled("revert")
  const onChooseModel = allowed("model", models.choose)
  const renCredit = useQuery({ ...api.limits.get.queryOptions({ id: root }), enabled: !child }).data?.renCredit
  const ren = ModelChoice.renCounterpart(models.models, chatModel)
  const onRename = allowed("rename", options.onRename)
  const compact = allowed(
    "compact",
    command(
      (chat, draft: Composer.Draft = draftStore.get()) => chat.compact(Composer.switching(draft, chatModel)),
      "Could not compact the chat",
    ),
  )
  const revert = (id: SessionMessage.ID) => act((chat) => chat.revert(id))
  const lastUser = timeline.messages.findLast((message) => message.type === "user")
  const suggestions = (draft: Composer.Draft): Parameters<typeof useComposerSuggestions>[0] => ({
    root,
    spaceId,
    draft,
    commands: enabled("commands"),
    client: {
      "model.choose": onChooseModel,
      "session.compact": lastUser && compact && (() => compact(draft)),
      "session.undo": canRevert && lastUser && (() => void revert(lastUser.id).catch(reportFailure("Could not undo"))),
      "session.redo": canRevert && reverted && restore,
      "session.new": onNew && (() => onNew(spaceId)),
      "panel.terminal": workspace && (() => workspace({ kind: "terminal" })),
      "file.open": workspace && ((path) => workspace({ kind: "files", path })),
      "session.rename": onRename && ((text) => (text ? void rename(text) : onRename())),
      "apps.open": spaceId !== undefined && (() => setAppsOpen(true)),
    },
  })
  const followUp = () => ChatPreferences.followUp.read(platform.storage)
  const request = (message: ChatSession.PromptInput, delivery: QuoteProps["followUp"] = "steer") => {
    const model = Composer.switching(draftStore.get(), chatModel)
    return {
      ...message,
      id: SessionMessage.ID.create(),
      delivery: Composer.delivery(delivery, { working: running }),
      ...(model && { model }),
    }
  }
  const sendText = async (text: string, delivery?: QuoteProps["followUp"]) => {
    const next = request({ text }, delivery)
    if (await models.allow(next.model ?? chatModel))
      void prompt(next).catch(reportFailure("Could not send your message"))
  }
  const edit = async (message: SessionMessage.User, text: string) => {
    const next = request(Composer.request({ ...Composer.fromMessage(message), text }))
    if (!(await models.allow(next.model ?? chatModel))) return false
    setReverting(true)
    void revert(message.id)
      .then(() => prompt(next))
      .catch(reportFailure("Could not edit your message"))
      .finally(() => setReverting(false))
    return true
  }
  const replies = () => {
    if (child) return { empty: "This subagent hasn’t posted anything. It may have stopped before it started." }
    const quote: QuoteProps = {
      working: running && canQueue,
      followUp: followUp(),
      onQuote: (item) => draftStore.update((draft) => Composer.withQuote(draft, { id: crypto.randomUUID(), ...item })),
      onSend: async (item, delivery) => {
        const draft = Composer.withQuote(Composer.empty, { id: "quote", ...item })
        const next = request(Composer.request(draft), delivery)
        if (!(await models.allow(next.model ?? chatModel))) return false
        await prompt(next)
        return true
      },
    }
    return {
      quote: blocked || shell ? undefined : quote,
      onEdit: canRevert && !reverting ? edit : undefined,
      onChangeModel: onChooseModel,
      onTryAgain: sendText,
      renCredit,
      renModel: ren?.name,
      onUseRenModel:
        ren && onChooseModel ? () => draftStore.chooseModel(ModelChoice.choose(ren, undefined)) : undefined,
      onContinue: () => sendText("Continue."),
    }
  }
  const onStop = command((chat) => chat.interrupt, "Could not stop Ren")
  const onArchived = () => {
    toast.success("Chat archived")
    options.onArchived?.()
  }
  return {
    root,
    child,
    title,
    spaceId,
    spaceName,
    timeline: {
      ...timeline,
      ...activity,
      ...startup.timeline,
      spaceId,
      files: capabilities?.files === true,
      asking: blocked,
      people,
      model: chatModel,
      providerNames: new Map(models.models.map((each) => [each.providerID, each.providerName ?? each.providerID])),
      modelNames: new Map(models.models.map((each) => [each.id, each.name])),
      ...replies(),
      onStop,
      onOpenChild: openChild,
      onWebhookPrompt: (text: string) => void sendText(text, followUp()),
      onConnected: (app: string) => void sendText(`I connected ${app}.`, followUp()),
      onRetry: async (id: SessionMessage.ID) => {
        if (await models.allow(chatModel))
          void act((chat) => chat.retryMessage(id)).catch(reportFailure("Could not send your message"))
      },
      onRemove: (id: SessionMessage.ID) =>
        void removeMessage(id).then((item) => {
          if (!item) return
          draftStore.update((current) => withUploadChat(Composer.recall(current, item), root, spaceId, item))
        }, reportFailure("Could not remove your message")),
    },
    input: {
      ...startup.input,
      spaceId,
      running,
      onChange: draftStore.set,
      files: { sessionId: root, spaceId, update: draftStore.update },
      apps: { open: appsOpen, onOpenChange: setAppsOpen },
      onStop,
      onChooseModel,
      onRetryNow: () => void act((chat) => chat.retryNow),
      onRetry: async () => {
        if (await models.allow(chatModel))
          void act((chat) => chat.retry).catch(reportFailure("Could not start this chat again"))
      },
    },
    blocked,
    contextUsage: view.contextUsage,
    ...panels,
    childTitle: child && SessionTitle.child(state, child),
    requests: {
      ...timeline.view,
      onOpen: openChild,
      ...Struct.pick(view, ["permission", "permissionTitle", "form", "formTitle", "formExpired"]),
    },
    workspace: { root, messages: view.messages, running: view.running, browserIds },
    queued: {
      items: Composer.queued(ChatState.pending(state, root)),
      onRemove: command((chat, id: SessionMessage.ID) => chat.cancelInput(id), "Could not remove the message"),
      onSendNow: command((chat, id: SessionMessage.ID) => chat.steerInput(id), "Could not send the message now"),
    },
    restore: reverted && !reverting ? restore : undefined,
    failed: AsyncResult.isFailure(view.session.state),
    draftStore,
    chatModel,
    prompt,
    canRename: enabled("rename"),
    delivery: () => ({ working: running, behavior: followUp(), queue: canQueue, current: chatModel }),
    onRename,
    suggestions,
    compact,
    models,
    act,
    rename,
    reopen,
    archive: () => archive.mutateAsync({ id: root }, { onSuccess: onArchived }),
  }
}

// oxlint-disable-next-line ren/no-comments -- The draft and its suggestions live here, under the composer, so typing re-renders the composer and not the transcript beside it.
export function useChatComposer(chat: ReturnType<typeof useChat>) {
  const { platform } = RouterContext.useRouterContext()
  const store = chat.draftStore
  const draft = Drafts.useValue(store, (current) => current)
  const history = Drafts.useHistory()
  const suggestions = useComposerSuggestions(chat.suggestions(draft))
  const send = (submission: Composer.Submission, id: SessionMessage.ID) => {
    const options = Struct.pick(submission, ["delivery", "model"])
    const text = submission.presentation?.displayText ?? submission.text.trim()
    const action = !submission.presentation && suggestions.client(text)
    if (action) return Promise.resolve(action())
    const slash = !submission.presentation && suggestions.slash(text)
    const resolved = suggestions.resolve(slash ? slash.text : text)
    if (slash) return chat.act((opened) => opened.command({ ...options, ...resolved, name: slash.name }))
    const quoted =
      submission.presentation &&
      Composer.request({ text: resolved.text, pasted: [], quotes: Composer.quotes(submission.sent) })
    return chat.prompt({ ...options, ...resolved, ...quoted, id, files: Composer.files(submission.sent) })
  }
  const shellHistory = useShellHistory()
  return {
    ...chat.input,
    value: draft,
    history: shellHistory,
    suggest: suggestions.suggest,
    picker: chat.input.onChooseModel && chat.models.picker(store, draft, chat.chatModel),
    onSubmit: async (options: { readonly alternative: boolean }) => {
      const current = store.get()
      if (Composer.isShell(current)) {
        const command = Composer.message(current).trim()
        if (!command) return
        shellHistory.add(command)
        store.set(Composer.emptyShell)
        void chat
          .act((opened) => opened.runShell(command))
          .catch((error: unknown) => {
            store.update((now) => (Composer.isBlank(now) ? current : now))
            toast.error("Couldn’t run the command", { description: errorMessage(error) })
          })
        return
      }
      const submission = Composer.submission(current, { ...chat.delivery(), ...options })
      if (!submission) return
      const local = !submission.presentation && suggestions.client(submission.text.trim())
      if (!local && (!(await chat.models.allow(submission.model ?? chat.chatModel)) || store.get() !== current)) return
      const id = Composer.messageID(current) ?? SessionMessage.ID.create()
      void platform.requestNotifications?.()
      history.prepend(submission.sent)
      store.set(submission.next)
      void send(submission, id).catch((error: unknown) => {
        history.remove(submission.sent)
        store.update((now) => Composer.restore(now, submission.sent, id))
        toast.error("Could not send your message", {
          description: `${errorMessage(error)} Your draft has been kept.`,
        })
      })
    },
  }
}
