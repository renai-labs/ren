export * as OpenCodeServer from "./server.js"

import { Agent } from "@opencode/core/agent"
import { Command } from "@opencode/core/command"
import { Credential } from "@opencode/core/credential"
import { FileSystem } from "@opencode/core/filesystem"
import { FileSystemSearch } from "@opencode/core/filesystem/search"
// ast-grep-ignore: no-import-alias -- this module declares the cell's own Instance, and OpenCode's is a value
import { Instance as OpenCodeInstance } from "@opencode/core/instance/service"
import { Location } from "@opencode/core/location"
import { Plugin } from "@opencode/core/plugin"
import { SdkPlugins } from "@opencode/core/plugin/sdk"
import { Session } from "@opencode/core/session"
import { Shell } from "@opencode/core/shell"
import { SessionRestart } from "@opencode/core/session/execution/restart"
import { SessionTransfer } from "@opencode/core/session/transfer"
import { Skill } from "@opencode/core/skill"
import { Vcs } from "@opencode/core/vcs"
import { Workspace } from "@opencode/core/workspace"
import { createEmbeddedRoutes } from "@opencode/server/routes"
import { ServerWorkerd } from "@opencode/server/workerd"
import type { HandConnections } from "@ren/brain/hand/connections"
import { OpenCode, type OpenCodeClient, type SessionMessage } from "@opencode/client/effect"
import type { Models } from "@ren/schema/models"
import type { AppCatalog } from "@ren/schema/app-catalog"
import type { Channel } from "@ren/schema/channel"
// ast-grep-ignore: no-import-alias -- OpenCode's Session service is imported by that name above
import {
  Context,
  Deferred,
  Effect,
  Fiber,
  Layer,
  ManagedRuntime,
  Option,
  Ref,
  type Scope,
  Semaphore,
  Stream,
  Struct,
} from "effect"
import { FetchHttpClient, HttpEffect, HttpRouter, HttpServer } from "effect/http"
import type { ChildProcessSpawner } from "effect/process"
import manifest from "../../../package.json"
import { SessionID } from "@opencode/schema/session-id"
import { Harness } from "../harness.js"
import { OpenCodeChat } from "./chat.js"
import { Credentials } from "./credentials.js"
import { ModelCredentials } from "./model-credentials.js"
import { OpenCodeMcp } from "./mcp.js"
import { OpenCodeRenTools } from "./ren-tools.js"
import { RenPlugin } from "./plugin.js"
import { ClaudeAgent } from "./claude-agent.js"
import { OpenCodeArtifacts } from "./artifacts.js"
import { GitSources } from "../../git-sources.js"
import { RenWorkspaceDriver } from "./workspace-driver.js"
import { OpenCodeExecution } from "./execution.js"
import { Watchdog } from "./watchdog.js"
import type { LayerNode } from "@opencode/util/effect/layer-node"
import type { HarnessConfig } from "../config.js"

export const recentMessages = (
  sessions: Session.Interface,
  sessionID: SessionID,
  options: { readonly limit: number; readonly type?: "user" },
) =>
  Stream.paginate(undefined, (after: SessionMessage.ID | undefined) =>
    sessions
      .messages({
        sessionID,
        ...options,
        order: "desc",
        ...(after && { cursor: { id: after, direction: "next" } }),
      })
      .pipe(
        Effect.map(
          (page) =>
            [page, Option.fromUndefinedOr(page.length === options.limit ? page.at(-1)?.id : undefined)] as const,
        ),
      ),
  )

export interface Options {
  readonly saved: Option.Option<Effect.Effect<ReadonlyMap<string, RenPlugin.Chat>>>
  readonly directoryOf: (sessionId: string) => string
  readonly confinement?: RenPlugin.Confinement
  readonly makeDirectory?: (directory: string) => Effect.Effect<void>
  readonly apps?: Option.Option<AppCatalog.Info>
  readonly channels?: ReadonlyArray<Channel.Provider>
  readonly sources?: GitSources.Interface
  readonly ren?: Option.Option<OpenCodeMcp.RenAccess>
  readonly egress?: boolean
  readonly isRemoteHand?: boolean
}

export const open = Effect.fn("OpenCodeServer.open")(function* (
  storage: DurableObjectStorage,
  config: string,
  endpoints: ReadonlyArray<Models.Endpoint>,
  refreshKey: Harness.Refresh,
  connections: Option.Option<HandConnections.Interface>,
  options: Options,
) {
  const serverOptions = {
    storage,
    app: { name: "ren-cell", version: manifest.version },
    config: { content: config },
    models: { fetch: false },
  }
  return yield* make(
    (replacements) =>
      createEmbeddedRoutes(ServerWorkerd.serverOptions(serverOptions), [
        ...replacements,
        ...ServerWorkerd.replacements(serverOptions),
        ...Option.match(connections, {
          onNone: () => [],
          onSome: RenWorkspaceDriver.replacements,
        }),
      ]).pipe(Layer.provide(HttpServer.layerServices)),
    endpoints,
    refreshKey,
    connections,
    options,
  )
})

export const openProcess = Effect.fn("OpenCodeServer.openProcess")(function* (
  database: string,
  config: string,
  endpoints: ReadonlyArray<Models.Endpoint>,
  refreshKey: Harness.Refresh,
  connections: Option.Option<HandConnections.Interface>,
  options: Options,
) {
  return yield* make(
    (replacements) =>
      createEmbeddedRoutes(
        {
          app: { name: "ren-brain", version: manifest.version },
          database: { path: database },
          config: { project: false, content: config },
          models: { fetch: false },
          fs: { filewatcher: false, fff: false },
        },
        [
          ...replacements,
          ...Option.match(connections, {
            onNone: () => [],
            onSome: (found) => RenWorkspaceDriver.replacements(found, { isRemoteHand: options.isRemoteHand ?? false }),
          }),
        ],
      ).pipe(Layer.provide(HttpServer.layerServices)),
    endpoints,
    refreshKey,
    connections,
    options,
  )
})

export const make = Effect.fn("OpenCodeServer.make")(function* (
  routes: (
    replacements: LayerNode.Replacements,
  ) => Layer.Layer<
    | Credential.Service
    | SdkPlugins.Service
    | SessionRestart.Service
    | Session.Service
    | SessionTransfer.Service
    | Workspace.Service
    | OpenCodeInstance.Service
    | HttpRouter.HttpRouter,
    Error
  >,
  initial: ReadonlyArray<Models.Endpoint>,
  refreshKey: Harness.Refresh,
  connections: Option.Option<HandConnections.Interface>,
  options: Options = {
    saved: Option.none(),
    directoryOf: (sessionId) => `/workspace/${sessionId}`,
  },
): Effect.fn.Return<Instance, Error, Scope.Scope> {
  const executions = OpenCodeExecution.make()
  const runtime = yield* Effect.acquireRelease(
    Effect.sync(() => ManagedRuntime.make(routes([executions.replacement]))),
    (opened) => opened.disposeEffect,
  )
  const services = yield* runtime.contextEffect
  const plugins = Context.get(services, SdkPlugins.Service)
  const chats = Option.isSome(options.saved)
    ? Option.some(yield* RenPlugin.chats(yield* options.saved.value))
    : Option.none()
  const desired = yield* Ref.make<HarnessConfig.Snapshot>({
    revision: 0,
    models: initial,
    apps: options.apps ?? Option.none(),
    channels: options.channels ?? [],
    memory: Option.none(),
    chats: Option.isSome(chats) ? yield* Ref.get(chats.value.latest) : new Map(),
  })
  const updates = yield* Semaphore.make(1)
  const locations = yield* Ref.make<ReadonlyArray<HarnessConfig.Location>>([])
  const credentials = Context.get(services, Credential.Service)
  // oxlint-disable-next-line ren/no-comments -- A 401 renews the endpoint's key at once; the caller retries the request one time.
  const renew = Effect.fnUntraced(function* (endpointId: string) {
    const endpoint = (yield* Ref.get(desired)).models.find((each) => each.id === endpointId)
    if (!endpoint) return false
    const renewed = yield* refreshKey(endpointId)
    if (Option.isNone(renewed)) return false
    const entry = ModelCredentials.entries([Struct.evolve(endpoint, { apiKey: () => renewed.value })]).at(0)
    if (!entry) return false
    yield* credentials
      .update(Credentials.idOf(ModelCredentials.owner, entry.integrationID), { value: entry.value })
      .pipe(Effect.orDie)
    return true
  })
  const synced = Effect.gen(function* () {
    yield* Credentials.sync(
      credentials,
      ModelCredentials.owner,
      ModelCredentials.entries((yield* Ref.get(desired)).models),
    )
  })
  const loaded = yield* Deferred.make<void>()
  const fetch = HttpEffect.toWebHandler(Context.get(services, HttpRouter.HttpRouter).asHttpEffect())
  const sessions = Context.get(services, Session.Service)
  const instances = Context.get(services, OpenCodeInstance.Service)
  const located = <S, R>(sessionId: string, service: Effect.Effect<S, never, R>) =>
    sessions.get(SessionID.make(sessionId)).pipe(
      Effect.catchTag("Session.NotFoundError", () =>
        Effect.fail(new Harness.NotFound({ message: `Session ${sessionId} is not in this brain` })),
      ),
      Effect.flatMap((session) =>
        Plugin.awaitActivation.pipe(Effect.andThen(service), instances.provide(session), Effect.orDie),
      ),
    )
  const api = yield* client(fetch)
  const sources = options.sources ?? (yield* GitSources.make())
  const ren = options.ren ?? Option.none()
  // oxlint-disable-next-line ren/no-comments -- One listing of Ren's tools serves every chat of this brain, so a new chat registers them without connecting to Ren.
  const renWithTools = yield* Effect.forEach(Option.toArray(ren), (access) =>
    Effect.map(access.tools ? Effect.succeed(access.tools) : OpenCodeRenTools.make(access.address), (tools) => ({
      ...access,
      tools,
    })),
  ).pipe(Effect.map((made) => Option.fromUndefinedOr(made.at(0))))
  const approvals = (sessionId: string) =>
    located(sessionId, Location.Service).pipe(
      Effect.flatMap((location) => api.permission.saved.list({ projectID: location.project.id }).pipe(Effect.orDie)),
    )
  const userMessages = (sessionId: string, limit: number) =>
    recentMessages(sessions, SessionID.make(sessionId), { limit, type: "user" }).pipe(
      Stream.filter((message) => message.type === "user"),
    )
  // oxlint-disable-next-line ren/no-comments -- A chat that starts with a message has its speaker before OpenCode stores the message, so its location connects the Ren servers with the right headers at boot.
  const starting = new Map<string, OpenCodeChat.Speaker>()
  const lastSpeaker = (sessionId: string) =>
    userMessages(sessionId, 10).pipe(
      Stream.map((message) => OpenCodeChat.speakerOf(message.metadata)),
      Stream.filter(Option.isSome),
      Stream.runHead,
      Effect.map(Option.flatten),
      Effect.orElseSucceed(() => Option.none<OpenCodeChat.Speaker>()),
    )
  const startingSpeaker = (sessionId: string) => Effect.sync(() => Option.fromUndefinedOr(starting.get(sessionId)))
  const lastUserMessage = (sessionId: string) =>
    userMessages(sessionId, 1).pipe(
      Stream.runHead,
      Effect.map(
        Option.match({
          onNone: () => undefined,
          onSome: (message) => ({
            id: message.id,
            speaker: Option.getOrUndefined(OpenCodeChat.speakerOf(message.metadata)),
          }),
        }),
      ),
      Effect.orElseSucceed(() => undefined),
    )
  yield* plugins.register(ClaudeAgent.make())
  yield* plugins.register(
    RenPlugin.make(
      desired,
      locations,
      synced,
      renew,
      loaded,
      refreshKey,
      connections,
      chats,
      Option.fromUndefinedOr(options.confinement),
      approvals,
      executions.get,
      options.directoryOf,
      sources,
      Option.map(renWithTools, (access) => ({
        ...access,
        lastSpeaker,
        startingSpeaker,
      })),
      { egress: options.egress ?? false, lastUserMessage },
    ),
  )
  yield* Effect.forEach(Option.toArray(ren), (access) =>
    plugins.register(OpenCodeArtifacts.make({ ren: access, connections, directoryOf: options.directoryOf })),
  )
  // oxlint-disable-next-line ren/no-comments -- The first request boots OpenCode's location, and the Ren plugin loads after it; a start before that sees an incomplete agent list.
  yield* Effect.promise(() => fetch(new Request("http://opencode/api/agent")))
  yield* Deferred.await(loaded)
  yield* synced
  if (Option.isSome(connections))
    yield* Watchdog.run({
      events: api.event.subscribe().pipe(Stream.orDie),
      shells: (sessionId) =>
        located(sessionId, Shell.Service).pipe(
          Effect.flatMap((shell) => shell.list()),
          Effect.orElseSucceed(() => []),
        ),
      background: (sessionId) => sessions.background(SessionID.make(sessionId)).pipe(Effect.orDie),
      notify: (notice) =>
        sessions
          .synthetic({
            sessionID: SessionID.make(notice.sessionID),
            text: notice.text,
            description: notice.description,
          })
          .pipe(Effect.orDie),
    })
  const resuming = runtime.runFork(
    Context.get(services, SessionRestart.Service).resumeSuspendedSessions.pipe(
      Effect.catchCause((cause) => Effect.logError("Resuming the suspended sessions failed", cause)),
    ),
  )
  yield* Effect.addFinalizer(() => Fiber.interrupt(resuming))
  return {
    fetch,
    client: api,
    shells: (sessionId, use) => located(sessionId, Shell.Service).pipe(Effect.flatMap(use)),
    environment: (sessionId, use) =>
      located(
        sessionId,
        Effect.all({ location: Location.Service, files: FileSystem.Service, vcs: Vcs.Service, shell: Shell.Service }),
      ).pipe(
        Effect.filterOrFail(
          (found) => Boolean(found.location.workspaceID),
          () => new Harness.Rejected({ message: `Session ${sessionId} has no environment` }),
        ),
        Effect.flatMap(use),
      ),
    git: (sessionId, use) =>
      located(sessionId, Location.Service).pipe(
        Effect.flatMap((location) =>
          Option.match(
            Option.flatMap(connections, (found) =>
              Option.map(Option.fromNullishOr(location.workspaceID), (workspaceID) => ({
                spawner: RenWorkspaceDriver.session(found, RenWorkspaceDriver.sessionIdOf(workspaceID)).spawner,
                directory: location.directory,
              })),
            ),
            {
              onNone: () => Effect.fail(new Harness.Rejected({ message: `Session ${sessionId} has no environment` })),
              onSome: Effect.succeed,
            },
          ),
        ),
        Effect.flatMap(use),
      ),
    agents: (sessionId) => located(sessionId, Agent.Service).pipe(Effect.flatMap((agents) => agents.list())),
    skills: (sessionId) => located(sessionId, Skill.Service).pipe(Effect.flatMap((skills) => skills.list())),
    commands: (sessionId) => located(sessionId, Command.Service).pipe(Effect.flatMap((commands) => commands.list())),
    findFiles: (sessionId, input) =>
      located(sessionId, FileSystemSearch.Service).pipe(Effect.flatMap((search) => search.find(input))),
    credentials,
    sessions,
    transfer: Context.get(services, SessionTransfer.Service),
    workspaces: Context.get(services, Workspace.Service),
    hasEnvironmentConnections: Option.isSome(connections),
    isRemoteHand: options.isRemoteHand ?? false,
    directoryOf: options.directoryOf,
    makeDirectory: options.makeDirectory ?? (() => Effect.void),
    activate: (sessionId) => located(sessionId, Effect.void),
    expecting: (sessionId, speaker, effect) =>
      Option.match(speaker, {
        onNone: () => effect,
        onSome: (found) =>
          Effect.acquireUseRelease(
            Effect.sync(() => starting.set(sessionId, found)),
            () => effect,
            () => Effect.sync(() => starting.delete(sessionId)),
          ),
      }),
    chats,
    configuration: Ref.get(locations).pipe(
      Effect.flatMap((all) => Effect.forEach(all, (location) => location.observation)),
    ),
    configure: (update) =>
      updates.withPermit(
        Effect.gen(function* () {
          const previous = yield* Ref.get(desired)
          const next: HarnessConfig.Snapshot = { ...previous, ...update, revision: previous.revision + 1 }
          yield* Ref.set(desired, next)
          yield* Effect.forEach(yield* Ref.get(locations), (location) => location.offer(next), { discard: true })
          yield* synced
        }),
      ),
  }
})

export const client = (fetch: (request: Request) => Promise<Response>): Effect.Effect<OpenCodeClient> =>
  OpenCode.make({ baseUrl: "http://opencode" }).pipe(
    Effect.provide(Layer.fresh(FetchHttpClient.layer)),
    Effect.provideService(FetchHttpClient.Fetch, (input, init) => fetch(new Request(input, init))),
  )

interface Hand {
  readonly files: FileSystem.Interface
  readonly vcs: Vcs.Interface
  readonly shell: Shell.Interface
}

export interface Instance {
  readonly fetch: (request: Request) => Promise<Response>
  readonly client: OpenCodeClient
  readonly shells: <A, E>(
    sessionId: string,
    use: (shell: Shell.Interface) => Effect.Effect<A, E>,
  ) => Effect.Effect<A, E | Harness.NotFound>
  readonly environment: <A, E>(
    sessionId: string,
    use: (services: Hand) => Effect.Effect<A, E>,
  ) => Effect.Effect<A, E | Harness.NotFound | Harness.Rejected>
  readonly git: <A, E>(
    sessionId: string,
    use: (hand: {
      readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]
      readonly directory: string
    }) => Effect.Effect<A, E>,
  ) => Effect.Effect<A, E | Harness.NotFound | Harness.Rejected>
  readonly agents: (sessionId: string) => Effect.Effect<ReadonlyArray<Agent.Info>, Harness.NotFound>
  readonly skills: (sessionId: string) => Effect.Effect<ReadonlyArray<Skill.Info>, Harness.NotFound>
  readonly commands: (sessionId: string) => Effect.Effect<ReadonlyArray<Command.Info>, Harness.NotFound>
  readonly findFiles: (
    sessionId: string,
    input: FileSystem.FindInput,
  ) => Effect.Effect<ReadonlyArray<FileSystem.Entry>, Harness.NotFound>
  readonly credentials: Credential.Interface
  readonly sessions: Session.Interface
  readonly transfer: SessionTransfer.Interface
  readonly workspaces: Workspace.Interface
  readonly hasEnvironmentConnections: boolean
  readonly isRemoteHand: boolean
  readonly directoryOf: (sessionId: string) => string
  readonly makeDirectory: (directory: string) => Effect.Effect<void>
  readonly activate: (sessionId: string) => Effect.Effect<void, Harness.NotFound>
  readonly expecting: <A, E, R>(
    sessionId: string,
    speaker: Option.Option<OpenCodeChat.Speaker>,
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>
  readonly chats: Option.Option<RenPlugin.Chats>
  readonly configure: (update: Partial<Omit<HarnessConfig.Snapshot, "revision">>) => Effect.Effect<void>
  readonly configuration: Effect.Effect<ReadonlyArray<HarnessConfig.Observation>>
}
