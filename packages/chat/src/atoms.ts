export * as ChatAtoms from "./atoms.js"

import type { FileSystem } from "@ren/schema/file-system"
import type { Preview } from "@ren/schema/preview"
import type { PreviewPlatform } from "@ren/schema/preview-platform"
import type { Session } from "@ren/schema/session"
import type { SessionMessage } from "@ren/schema/session/message"
import type { SessionVcs } from "@ren/schema/session/vcs"
import type { Shell } from "@ren/schema/shell"
import { type Duration, Effect, Option, Queue, Schedule, Stream, SubscriptionRef } from "effect"
import type { HttpClient } from "effect/http"
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity"
import type { ChatCache } from "./chat-cache.js"
import { ChatSession } from "./chat-session.js"
import { ChatState } from "./chat-state.js"
import { Family } from "./family.js"
import { Projection } from "./projection.js"
import { ShellOutput } from "./shell-output.js"
import type { TimelineDetail } from "./timeline-detail.js"

export type Lifecycle = "foreground" | "online"

export interface View {
  readonly root: Session.ID
  readonly sessionID: Session.ID
}

export interface TimelineView {
  readonly root: Session.ID
  readonly detail?: TimelineDetail.Detail | undefined
}

export interface ChildView extends View {
  readonly detail?: TimelineDetail.Detail | undefined
}

export interface FileQuery {
  readonly root: Session.ID
  readonly query: string
  readonly type?: FileSystem.EntryType
}

export interface PathView {
  readonly root: Session.ID
  readonly path: string
}

export interface FoldersView {
  readonly root: Session.ID
  readonly opened: ReadonlyArray<string>
}

export interface ShellView extends View {
  readonly shellID: Shell.ID
  readonly running: boolean
}

export interface PreviewWatch {
  readonly root: Session.ID
  readonly isSeen: boolean
}

export interface Options<R, ER> {
  readonly runtime: Atom.AtomRuntime<R | HttpClient.HttpClient, ER>
  readonly access: (
    sessionID: Session.ID,
    input: { readonly unreachable: boolean },
  ) => Effect.Effect<Session.ClientAccess, unknown, R>
  readonly restart?: (sessionID: Session.ID) => Effect.Effect<void, unknown, R>
  readonly saved?: (
    sessionID: Session.ID,
    query: { readonly limit: number },
  ) => Effect.Effect<SessionMessage.Page, unknown, R>
  readonly outbox?: (sessionID: Session.ID) => NonNullable<ChatSession.Options["outbox"]>
  readonly cache?: (sessionID: Session.ID) => ChatCache.Cache
  readonly sender?: SessionMessage.Sender
  readonly lifecycle?: (listener: (event: Lifecycle) => void) => () => void
  readonly connection?: ChatSession.Options["connection"]
  readonly liveInterval?: Duration.Input
}

export const handoffLimit = 40

export interface DeviceView {
  readonly root: Session.ID
  // oxlint-disable-next-line ren/no-comments -- Another device of the chat gives another answer. Undefined: the device sleeps or is away, and nothing asks it.
  readonly device: string | undefined
}

const noPlatforms: ReadonlyArray<PreviewPlatform.Readiness> = []

const changingPreviewsMs = 2_000

const settledPreviewsMs = 10_000

export const make = <R, ER>(options: Options<R, ER>) => {
  const handoffs = new Map<Session.ID, ChatSession.Handoff>()

  const handoff = (sessionID: Session.ID, prompt: ChatSession.Handoff) => {
    handoffs.delete(sessionID)
    handoffs.set(sessionID, prompt)
    const oldest = [...handoffs.keys()].slice(0, Math.max(0, handoffs.size - handoffLimit))
    for (const key of oldest) handoffs.delete(key)
  }

  const attentions = new Map<Session.ID, Family.Attention>()
  const watchers = new Set<() => void>()

  const publish = (sessionID: Session.ID, value: Family.Attention | undefined) => {
    if (value) attentions.set(sessionID, value)
    else attentions.delete(sessionID)
    for (const watcher of watchers) watcher()
  }

  const attention = {
    read: (sessionID: Session.ID) => attentions.get(sessionID),
    subscribe: (watcher: () => void) => {
      watchers.add(watcher)
      return () => void watchers.delete(watcher)
    },
  }

  const session = Atom.family((sessionID: Session.ID) =>
    options.runtime
      .atom(
        Effect.gen(function* () {
          const context = yield* Effect.context<R>()
          const handed = handoffs.get(sessionID)
          const saved = options.saved
          handoffs.delete(sessionID)
          const opened = yield* ChatSession.make({
            sessionID,
            access: (input) => options.access(sessionID, input).pipe(Effect.provide(context)),
            ...(options.restart && { restart: options.restart(sessionID).pipe(Effect.provide(context)) }),
            ...(saved && {
              saved: (query: { readonly limit: number }) => saved(sessionID, query).pipe(Effect.provide(context)),
            }),
            ...(options.sender && { sender: options.sender }),
            ...(handed && { handoff: handed }),
            ...(options.outbox && { outbox: options.outbox(sessionID) }),
            ...(options.cache && { cache: options.cache(sessionID) }),
            ...(options.connection && { connection: options.connection }),
          })
          yield* opened.open(sessionID).pipe(
            Effect.andThen(opened.enrich(sessionID)),
            Effect.catch((error) => Effect.logWarning("The chat could not load the session", error)),
            Effect.forkScoped,
          )
          yield* Effect.addFinalizer(() => Effect.sync(() => publish(sessionID, undefined)))
          yield* SubscriptionRef.changes(opened.state).pipe(
            Stream.map((current) => Family.attention(current, sessionID)),
            Stream.changes,
            Stream.runForEach((value) => Effect.sync(() => publish(sessionID, value))),
            Effect.forkScoped,
          )
          const lifecycle = options.lifecycle
          if (lifecycle)
            yield* Stream.callback<Lifecycle>((queue) =>
              Effect.acquireRelease(
                Effect.sync(() => lifecycle((event) => Queue.offerUnsafe(queue, event))),
                (unsubscribe) => Effect.sync(unsubscribe),
              ),
            ).pipe(
              Stream.runForEach((event) =>
                (event === "online"
                  ? opened.wake.pipe(
                      Effect.andThen(opened.retryNow),
                      Effect.andThen(opened.resync("The network connection is back")),
                    )
                  : opened.foreground
                ).pipe(Effect.andThen(opened.retryUnsent)),
              ),
              Effect.forkScoped,
            )
          return opened
        }),
      )
      .pipe(Atom.setIdleTTL("1 minute")),
  )

  const watch = <A>(
    sessionID: Session.ID,
    select: (opened: ChatSession.ChatSession) => SubscriptionRef.SubscriptionRef<A>,
  ) =>
    Atom.make((get) =>
      Stream.unwrap(Effect.map(get.result(session(sessionID)), (opened) => SubscriptionRef.changes(select(opened)))),
    )

  const state = Atom.family((sessionID: Session.ID) => watch(sessionID, (opened) => opened.state))

  const status = Atom.family((sessionID: Session.ID) => watch(sessionID, (opened) => opened.status))

  const retryAt = Atom.family((sessionID: Session.ID) => watch(sessionID, (opened) => opened.retryAt))

  const reconnecting = Atom.family((sessionID: Session.ID) =>
    Atom.make((get): ChatSession.Reconnecting | null => {
      const since = AsyncResult.getOrElse(get(reconnectingSince(sessionID)), () => null)
      return since ? { since, retryAt: AsyncResult.getOrElse(get(retryAt(sessionID)), () => 0) } : null
    }),
  )

  const reconnectingSince = Atom.family((sessionID: Session.ID) =>
    watch(sessionID, (opened) => opened.reconnectingSince),
  )

  // oxlint-disable-next-line ren/no-comments -- What only the brain knows, asked while the event stream is open, so the question never wakes a brain. An older brain has no answer.
  const live = Atom.family((sessionID: Session.ID) =>
    Atom.make((get) => {
      const connection = get(status(sessionID))
      if (!AsyncResult.isSuccess(connection) || connection.value !== "connected") return Stream.succeed(undefined)
      return Stream.unwrap(
        Effect.map(get.result(session(sessionID)), (opened) =>
          Stream.fromEffectSchedule(
            opened.live.pipe(Effect.orElseSucceed(() => undefined)),
            Schedule.spaced(options.liveInterval ?? "30 seconds"),
          ),
        ),
      )
    }),
  )

  const modelsRevision = Atom.family((sessionID: Session.ID) => watch(sessionID, (opened) => opened.modelsRevision))

  const boot = Atom.family((sessionID: Session.ID) => watch(sessionID, (opened) => opened.boot))

  const project = (get: Atom.AtomContext, view: View, detail: TimelineDetail.Detail | undefined) =>
    AsyncResult.map(get(state(view.root)), (current): Projection.Projection => {
      const previous = Option.flatMap(get.self<AsyncResult.AsyncResult<Projection.Projection>>(), AsyncResult.value)
      return Projection.project({
        messages: ChatState.visible(current, view.sessionID),
        busy: ChatState.activity(current, view.sessionID) === "running",
        pendingInputIDs: new Set(ChatState.inputs(current, view.sessionID)),
        queuedCompactionIDs: ChatState.pending(current, view.sessionID).flatMap((item) =>
          item.type === "compaction" ? [item.id] : [],
        ),
        ...(detail && { detail }),
        ...(Option.isSome(previous) && { previous: previous.value.rows }),
      })
    })

  const timeline = Atom.family((view: TimelineView) =>
    Atom.make((get) => project(get, { root: view.root, sessionID: view.root }, view.detail)),
  )

  const reader = Atom.family((view: View) =>
    Atom.make((get) =>
      Effect.flatMap(get.result(session(view.root)), (opened) =>
        opened.open(view.sessionID).pipe(Effect.andThen(opened.enrich(view.sessionID))),
      ),
    ),
  )

  const child = Atom.family((view: ChildView) =>
    Atom.make((get) => {
      get.mount(reader({ root: view.root, sessionID: view.sessionID }))
      return project(get, view, view.detail)
    }),
  )

  const run = <A, E>(
    registry: AtomRegistry.AtomRegistry,
    sessionID: Session.ID,
    action: (opened: ChatSession.ChatSession) => Effect.Effect<A, E>,
  ) => Effect.flatMap(AtomRegistry.getResult(registry, session(sessionID), { suspendOnWaiting: true }), action)

  const models = Atom.family((sessionID: Session.ID) =>
    Atom.make((get) => {
      const connection = get(status(sessionID))
      get(modelsRevision(sessionID))
      const previous = Option.flatMap(
        get.self<AsyncResult.AsyncResult<Effect.Success<ChatSession.ChatSession["models"]>, unknown>>(),
        AsyncResult.value,
      )
      if (Option.isSome(previous) && !(AsyncResult.isSuccess(connection) && connection.value === "connected"))
        return Effect.succeed(previous.value)
      return Effect.flatMap(get.result(session(sessionID)), (opened) => opened.models)
    }),
  )

  const agents = Atom.family((sessionID: Session.ID) =>
    Atom.make((get) => Effect.flatMap(get.result(session(sessionID)), (opened) => opened.agents)),
  )

  const skills = Atom.family((sessionID: Session.ID) =>
    Atom.make((get) => Effect.flatMap(get.result(session(sessionID)), (opened) => opened.skills)),
  )

  const commands = Atom.family((sessionID: Session.ID) =>
    Atom.make((get) => Effect.flatMap(get.result(session(sessionID)), (opened) => opened.commands)),
  )

  const files = Atom.family((search: FileQuery) =>
    Atom.make((get) =>
      search.query
        ? Effect.flatMap(get.result(session(search.root)), (opened) => opened.searchFiles(search.query, search.type))
        : Effect.succeed([]),
    ),
  )

  const running = Atom.family((root: Session.ID) =>
    Atom.make((get) =>
      Option.match(AsyncResult.value(get(state(root))), {
        onNone: () => false,
        onSome: (current) => ChatState.activity(current, root) === "running",
      }),
    ),
  )

  const workspace = <A, E>(root: Session.ID, read: (opened: ChatSession.ChatSession) => Effect.Effect<A, E>) =>
    Atom.make((get) => {
      get(running(root))
      return Effect.flatMap(get.result(session(root)), read)
    })

  const folder = Atom.family((view: PathView) =>
    workspace(view.root, (opened) => opened.listFiles(view.path)).pipe(Atom.setIdleTTL("5 minutes")),
  )

  const folders = Atom.family((view: FoldersView) =>
    Atom.make(
      (get) => new Map(["", ...view.opened].map((path) => [path, get(folder({ root: view.root, path }))] as const)),
    ),
  )

  const fileExists = Atom.family((view: PathView) =>
    Atom.make((get) => {
      get(running(view.root))
      const slash = view.path.lastIndexOf("/")
      const listed = get
        .result(folder({ root: view.root, path: view.path.slice(0, slash + 1) }))
        .pipe(Effect.map((page) => page.entries.some((entry) => entry.type === "file" && entry.path === view.path)))
      if (slash >= 0) return Effect.map(listed, (found) => (found ? view.path : undefined))
      return Effect.flatMap(listed, (found) =>
        found
          ? Effect.succeed(view.path)
          : Effect.flatMap(get.result(session(view.root)), (opened) => opened.searchFiles(view.path, "file")).pipe(
              Effect.map((matches) => {
                const named = matches.filter((entry) => entry.path.split("/").at(-1) === view.path)
                return named.length === 1 ? named.at(0)?.path : undefined
              }),
            ),
      )
    }),
  )

  const file = Atom.family((view: PathView) =>
    workspace(view.root, (opened) => opened.readFile(view.path)).pipe(Atom.setIdleTTL("5 minutes")),
  )

  const vcs = Atom.family((view: PathView) => workspace(view.root, (opened) => opened.vcs(view.path)))

  const vcsProjects = Atom.family((root: Session.ID) => workspace(root, (opened) => opened.vcsProjects))

  const vcsDiff = Atom.family((view: PathView & { readonly mode: SessionVcs.Mode }) =>
    workspace(view.root, (opened) => opened.vcsDiff(view.mode, view.path)),
  )

  const runningShells = Atom.family((root: Session.ID) =>
    Atom.make((get) =>
      Option.match(AsyncResult.value(get(state(root))), {
        onNone: () => undefined,
        onSome: (current) => current.shells,
      }),
    ),
  )

  const shellRunning = Atom.family((view: { readonly root: Session.ID; readonly shellID: Shell.ID }) =>
    Atom.make((get) =>
      Option.match(AsyncResult.value(get(state(view.root))), {
        onNone: () => false,
        onSome: (current) => ChatState.shellRunning(current, view.shellID),
      }),
    ),
  )

  const shell = Atom.family((view: Omit<ShellView, "running">) =>
    Atom.make((get) => {
      get(runningShells(view.root))
      return Effect.flatMap(get.result(session(view.root)), (opened) => opened.shell(view.sessionID, view.shellID))
    }),
  )

  const endedTools = Atom.family((root: Session.ID) =>
    Atom.make((get) =>
      Option.match(AsyncResult.value(get(state(root))), {
        onNone: () => undefined,
        onSome: (current) => ChatState.endedTools(current, root),
      }),
    ),
  )

  const previews = Atom.family((root: Session.ID) =>
    Atom.make((get) => {
      get(running(root))
      get(endedTools(root))
      return Effect.flatMap(get.result(session(root)), (opened) => opened.previews)
    }),
  )

  const previewPlatforms = Atom.family((view: DeviceView) =>
    Atom.make((get) => {
      if (view.device === undefined) return Effect.succeed(noPlatforms)
      get(running(view.root))
      return Effect.flatMap(get.result(session(view.root)), (opened) => opened.previewPlatforms)
    }),
  )

  const previewPlatformPolling = Atom.family((view: DeviceView) =>
    Atom.make((get) => {
      const list = AsyncResult.getOrElse(get(previewPlatforms(view)), () => noPlatforms)
      if (!list.some((readiness) => readiness.state === "checking")) return
      const timer = setTimeout(() => get.refresh(previewPlatforms(view)), changingPreviewsMs)
      get.addFinalizer(() => clearTimeout(timer))
    }),
  )

  const previewPolling = Atom.family((view: PreviewWatch) =>
    Atom.make((get) => {
      const list = AsyncResult.getOrElse(get(previews(view.root)), (): ReadonlyArray<Preview.Info> => [])
      const isChanging = list.some((preview) => preview.state === "starting" || preview.state === "reconnecting")
      if (!isChanging && !view.isSeen) return
      const timer = setTimeout(
        () => get.refresh(previews(view.root)),
        isChanging ? changingPreviewsMs : settledPreviewsMs,
      )
      get.addFinalizer(() => clearTimeout(timer))
    }),
  )

  const shells = ShellOutput.make()

  const shellOutput = Atom.family((view: ShellView) =>
    Atom.make((get) => {
      const running = view.running || get(shellRunning({ root: view.root, shellID: view.shellID }))
      return Stream.unwrap(
        Effect.map(get.result(session(view.root)), (opened) =>
          shells.follow({
            id: view.shellID,
            running,
            load: (cursor) =>
              opened.shellOutput(view.sessionID, view.shellID, cursor).pipe(
                Effect.map(Option.some),
                Effect.catchTag("NotFoundError", () => Effect.succeedNone),
              ),
          }),
        ),
      )
    }),
  )

  return {
    handoff,
    session,
    state,
    status,
    reconnecting,
    live,
    boot,
    attention,
    timeline,
    child,
    models,
    agents,
    skills,
    commands,
    files,
    folder,
    folders,
    fileExists,
    file,
    vcs,
    vcsProjects,
    vcsDiff,
    shellRunning,
    runningShells,
    shell,
    shellOutput,
    previews,
    previewPolling,
    previewPlatforms,
    previewPlatformPolling,
    run,
  }
}

export type ChatAtoms = ReturnType<typeof make>
