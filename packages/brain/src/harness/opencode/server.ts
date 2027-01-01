export * as OpenCodeServer from "./server.js"

import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { Command } from "@opencode/core/command"
import { Credential } from "@opencode/core/credential"
import { Database } from "@opencode/core/database/database"
import { FileSystem } from "@opencode/core/filesystem"
import { FileSystemSearch } from "@opencode/core/filesystem/search"
// ast-grep-ignore: no-import-alias -- this module declares the brain's own Instance, and OpenCode's is a value
import { Instance as OpenCodeInstance } from "@opencode/core/instance/service"
import { Job } from "@opencode/core/job"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Plugin } from "@opencode/core/plugin"
import { SdkPlugins } from "@opencode/core/plugin/sdk"
import { Session } from "@opencode/core/session"
import { Shell } from "@opencode/core/shell"
import { SessionEvent } from "@opencode/core/session/event"
import { SessionRestart } from "@opencode/core/session/execution/restart"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionTransfer } from "@opencode/core/session/transfer"
import { Environment } from "@opencode/core/environment/index"
import { Skill } from "@opencode/core/skill"
import { Vcs } from "@opencode/core/vcs"
import { Workspace } from "@opencode/core/workspace"
import { createEmbeddedRoutes } from "@opencode/server/routes"
import type { HandConnections } from "../../hand/connections.js"
import { OpenCode, type OpenCodeClient } from "@opencode/client/effect"
import type { Models } from "@ren/schema/models"
import type { AppCatalog } from "@ren/schema/app-catalog"
import type { Channel } from "@ren/schema/channel"
// ast-grep-ignore: no-import-alias -- OpenCode's Session service is imported by that name above
import {
  Context,
  Deferred,
  Effect,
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
import type { Revert } from "@opencode/schema/session-revert"
import { Harness } from "../harness.js"
import { OpenCodeChat } from "./chat.js"
import { Credentials } from "./credentials.js"
import { ModelCredentials } from "./model-credentials.js"
import { OpenCodeMcp } from "./mcp.js"
import { RenPlugin } from "./plugin.js"
import { ClaudeAgent } from "./claude-agent.js"
import { CutOffTurns } from "./cut-off-turns.js"
import { OpenCodeArtifacts } from "./artifacts.js"
import { GitSources } from "../../git-sources.js"
import { VideoJobs } from "./video-jobs.js"
import { RenSnapshot } from "./snapshot.js"
import { OpenCodeUndone } from "./undone.js"
import { RenWorkspaceDriver } from "./workspace-driver.js"
import { OpenCodeExecution } from "./execution.js"
import type { LayerNode } from "@opencode/util/effect/layer-node"
import type { HarnessConfig } from "../config.js"

export interface Options {
  readonly saved: Option.Option<Effect.Effect<ReadonlyMap<string, RenPlugin.Chat>>>
  readonly directoryOf: (sessionId: string) => string
  readonly confinement?: RenPlugin.ConfinementOf
  readonly makeDirectory?: (directory: string) => Effect.Effect<void>
  readonly apps?: Option.Option<AppCatalog.Info>
  readonly channels?: ReadonlyArray<Channel.Provider>
  readonly sources?: GitSources.Interface
  readonly ren?: Option.Option<OpenCodeMcp.RenAccess>
  readonly egress?: boolean
  // oxlint-disable-next-line ren/no-comments -- What the agent must know about this host, in every system prompt.
  readonly notes?: ReadonlyArray<string>
  readonly beforeResume?: Effect.Effect<void>
  readonly turns?: CutOffTurns.Options
  // oxlint-disable-next-line ren/no-comments -- Where `claude` runs. Without it, as a process next to the brain.
  readonly claude?: ClaudeAgent.Host
}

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
            onSome: RenWorkspaceDriver.replacements,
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
    | Bus.Service
    | Credential.Service
    | Database.Service
    | SdkPlugins.Service
    | SessionRestart.Service
    | Session.Service
    | SessionTransfer.Service
    | Workspace.Service
    | OpenCodeInstance.Service
    | LocationServiceMap.Service
    | HttpRouter.HttpRouter
    | VideoJobs.Services,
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
  const scope = yield* Effect.scope
  const executions = OpenCodeExecution.make(options.turns?.held)
  const runtime = yield* Effect.acquireRelease(
    Effect.sync(() => ManagedRuntime.make(routes([executions.replacement]))),
    (opened) => opened.disposeEffect,
  )
  const services = yield* runtime.contextEffect
  if (options.beforeResume) yield* options.beforeResume
  const inbox = yield* SessionInbox.make().pipe(Effect.provide(services))
  const plugins = Context.get(services, SdkPlugins.Service)
  const videos = yield* VideoJobs.make(services)
  const chats = Option.isSome(options.saved)
    ? Option.some(yield* RenPlugin.chats(yield* options.saved.value))
    : Option.none()
  const desired = yield* Ref.make<HarnessConfig.Snapshot>({
    revision: 0,
    models: initial,
    closed: {},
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
  const approvals = (sessionId: string) =>
    located(sessionId, Location.Service).pipe(
      Effect.flatMap((location) => api.permission.saved.list({ projectID: location.project.id }).pipe(Effect.orDie)),
    )
  const newestMessages = (sessionId: string) =>
    Stream.paginate(undefined, (cursor: string | undefined) =>
      api.message
        .list({ sessionID: SessionID.make(sessionId), limit: 50, ...(cursor ? { cursor } : { order: "desc" }) })
        .pipe(Effect.map((page) => [page.data, Option.fromNullishOr(page.cursor.next)] as const)),
    )
  const userMessages = (sessionId: string) =>
    newestMessages(sessionId).pipe(Stream.filter((message) => message.type === "user"))
  const isStartedByNotice = (sessionId: string) =>
    newestMessages(sessionId).pipe(
      Stream.filter((message) => message.type === "user" || message.type === "synthetic"),
      Stream.runHead,
      Effect.map(Option.exists((message) => message.type === "synthetic")),
      Effect.orElseSucceed(() => true),
    )
  const lastSpeaker = (sessionId: string) =>
    userMessages(sessionId).pipe(
      Stream.map((message) => OpenCodeChat.speakerOf(message.metadata)),
      Stream.filter(Option.isSome),
      Stream.runHead,
      Effect.map(Option.flatten),
      Effect.orElseSucceed(() => Option.none<OpenCodeChat.Speaker>()),
    )
  const lastUserMessage = (sessionId: string) =>
    userMessages(sessionId).pipe(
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
  yield* plugins.register(ClaudeAgent.make(options.claude))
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
      (sessionId) =>
        located(
          sessionId,
          Effect.map(Environment.Service, (environment) => environment.files),
        ),
      sources,
      Option.map(ren, (access) => ({
        ...access,
        lastSpeaker,
      })),
      { egress: options.egress ?? false, lastUserMessage, isStartedByNotice },
      options.notes,
    ),
  )
  yield* plugins.register(videos.plugin)
  yield* Effect.forEach(Option.toArray(ren), (access) =>
    plugins.register(OpenCodeArtifacts.make({ ren: access, connections, directoryOf: options.directoryOf })),
  )
  // oxlint-disable-next-line ren/no-comments -- The first request boots OpenCode's location, and the Ren plugin loads after it; a start before that sees an incomplete agent list.
  yield* Effect.promise(() => fetch(new Request("http://opencode/api/agent")))
  yield* Deferred.await(loaded)
  // oxlint-disable-next-line ren/no-comments -- OpenCode's model route does not wait for plugins, and an unused location unloads.
  const locationServices = Context.get(services, LocationServiceMap.Service)
  const bootLocations = yield* locationServices.keys
  const pluginsActivated = Effect.forEach(
    bootLocations,
    (ref) =>
      locationServices.contextEffect(ref).pipe(
        Effect.flatMap((context) => Plugin.awaitActivation.pipe(Effect.provide(context))),
        Effect.scoped,
        Effect.orDie,
      ),
    { discard: true },
  )
  yield* pluginsActivated
  yield* synced
  const bus = Context.get(services, Bus.Service)
  const sql = Context.get(services, Database.Service).db.$client
  const turns = yield* CutOffTurns.make({ sql, bus, sessions, jobs: Context.get(services, Job.Service) }, options.turns)
  const pending = yield* sql`
    select 1 where exists (select 1 from session_v2 where time_suspended is not null or doorbell = 1)
       or exists (select 1 from job) or exists (select 1 from session_inbox where wake_on_restart = 1)
  `.pipe(Effect.orDie)
  const keepRevert: Instance["keepRevert"] = (sessionID, revert) =>
    bus.publish(SessionEvent.RevertEvent.Staged, { sessionID, revert }).pipe(Effect.asVoid)
  return {
    fetch,
    client: api,
    interrupt: (input) =>
      turns.stopping(input.sessionID, { keepsSteers: input.resume === true, endsSubagents: true }, (options) =>
        api.session.interrupt({ sessionID: input.sessionID, ...(options.resume && { resume: true }) }),
      ),
    end: (sessionID) => Effect.andThen(turns.ending(sessionID), api.session.interrupt({ sessionID })),
    stoppingAbsent: turns.stoppingAbsent,
    isStopped: turns.isStopped,
    continuing: turns.continuing,
    restoring: turns.restoring,
    undo: (input) =>
      Effect.gen(function* () {
        yield* turns.stopping(input.sessionID, { keepsSteers: false, endsSubagents: false }, () =>
          sessions.interrupt(input.sessionID).pipe(Effect.orDie),
        )
        yield* sessions.wait(input.sessionID)
        const subagents = (yield* OpenCodeUndone.since(sessions, input.sessionID, input.messageID)).subagents
        const active = yield* sessions.active
        yield* Effect.forEach(
          subagents.filter((id) => active.has(id)),
          (id) =>
            turns
              .ending(id)
              .pipe(Effect.andThen(sessions.interrupt(id)), Effect.andThen(sessions.wait(id)), Effect.ignore),
          { discard: true },
        )
        const steps = (yield* OpenCodeUndone.since(sessions, input.sessionID, input.messageID)).steps
        const lost = OpenCodeUndone.lostFiles((yield* sessions.get(input.sessionID)).revert)
        const staged = yield* sessions.revert
          .stage(Struct.pick(input, ["sessionID", "messageID"]))
          .pipe(
            Effect.provideService(RenSnapshot.Staged, input.staged ?? ""),
            Effect.provideService(RenSnapshot.Files, OpenCodeUndone.filesBefore(steps)),
          )
        if (lost.length === 0) return staged
        // oxlint-disable-next-line ren/no-comments -- The new snapshot has the files as the earlier undo left them, so a redo from it would bring back only a part.
        const files = [...(staged.files ?? []).filter((diff) => !lost.some((each) => each.file === diff.file)), ...lost]
        yield* keepRevert(input.sessionID, { messageID: staged.messageID, files })
        return { messageID: staged.messageID, files }
      }).pipe(
        // oxlint-disable-next-line ren/no-comments -- A subagent that stops tells the chat, which starts a turn of the chat.
        Effect.retry({ while: (error) => error._tag === "Session.BusyError", times: 3 }),
      ),
    redo: Effect.fnUntraced(function* (sessionID) {
      const kept = yield* Ref.make<ReadonlyArray<string>>([])
      yield* sessions.revert.clear(sessionID).pipe(
        Effect.provideService(RenSnapshot.Kept, kept),
        Effect.tapError((error) =>
          Effect.gen(function* () {
            if (!RenSnapshot.isGone(error)) return
            const revert = (yield* sessions.get(sessionID)).revert
            if (revert) yield* keepRevert(sessionID, Struct.omit(revert, ["snapshot"]))
          }),
        ),
      )
      return yield* Ref.get(kept)
    }),
    keepRevert,
    leaveMove: turns.leaveMove,
    stoppedTurns: turns.stoppedTurns,
    // oxlint-disable-next-line ren/no-comments -- OpenCode keeps `time_suspended` from the start of a turn to its end, and rings the doorbell for work that no turn took yet. A staged revert mutes the doorbell.
    unfinished: sql<{ readonly id: string; readonly claimed: number }>`
      select id, time_suspended is not null as claimed from session_v2
      where time_suspended is not null or (doorbell = 1 and revert is null)
    `.pipe(
      Effect.orDie,
      Effect.map((rows) => new Map(rows.map((row) => [row.id, row.claimed ? "cutOff" : "queued"] as const))),
    ),
    lastEvents: sql<{ readonly id: string; readonly seq: number }>`
      select aggregate_id as id, seq from event_sequence
    `.pipe(
      Effect.orDie,
      Effect.map((rows) => new Map(rows.map((row) => [row.id, row.seq]))),
    ),
    changes: bus
      .subscribe()
      .pipe(Stream.filter((event) => SessionEvent.DurableDefinitions.some((each) => each.type === event.type))),
    needsRecovery: pending.length > 0,
    continueTurns: turns.prepare.pipe(
      Effect.andThen(Context.get(services, SessionRestart.Service).resumeSuspendedSessions),
    ),
    models: pluginsActivated.pipe(
      Effect.andThen(api.model.list()),
      Effect.orDie,
      Effect.map((page) => page.data),
    ),
    resume: (sessionId) =>
      sessions.resume(SessionID.make(sessionId)).pipe(
        Effect.catchCause((cause) => Effect.logWarning(`The turn of chat ${sessionId} ended`, cause)),
        Effect.forkIn(scope),
        Effect.asVoid,
      ),
    unload: (sessionId) =>
      sessions.get(SessionID.make(sessionId)).pipe(
        Effect.flatMap((session) => locationServices.invalidate(session.location)),
        Effect.timeout("10 seconds"),
        Effect.catchCause((cause) => Effect.logWarning(`The tools of chat ${sessionId} did not all end`, cause)),
      ),
    shells: (sessionId, use) => located(sessionId, Shell.Service).pipe(Effect.flatMap(use)),
    isLoaded: (sessionId) =>
      sessions.get(SessionID.make(sessionId)).pipe(
        Effect.flatMap((session) => locationServices.has(session.location)),
        Effect.orElseSucceed(() => false),
      ),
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
      located(sessionId, FileSystemSearch.Service).pipe(
        Effect.flatMap((search) => search.find(input)),
        Effect.catchTag("FileSystem.UnavailableError", () => Effect.succeed([])),
      ),
    credentials,
    sessions,
    inbox,
    transfer: Context.get(services, SessionTransfer.Service),
    workspaces: Context.get(services, Workspace.Service),
    resumeVideo: (sessionId, job, options) =>
      located(sessionId, Effect.all({ location: Location.Service, environment: Environment.Service })).pipe(
        Effect.flatMap((found) =>
          videos.resume(
            {
              id: SessionID.make(sessionId),
              directory: found.location.directory,
              workspaceID: found.location.workspaceID,
            },
            found.environment.files,
            job,
            options,
          ),
        ),
      ),
    hasHandConnections: Option.isSome(connections),
    directoryOf: options.directoryOf,
    makeDirectory: options.makeDirectory ?? (() => Effect.void),
    activate: (sessionId) => located(sessionId, Effect.void),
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

type Turns = Effect.Success<ReturnType<typeof CutOffTurns.make>>

interface Hand {
  readonly files: FileSystem.Interface
  readonly vcs: Vcs.Interface
  readonly shell: Shell.Interface
}

export interface Instance {
  readonly fetch: (request: Request) => Promise<Response>
  readonly client: OpenCodeClient
  // oxlint-disable-next-line ren/no-comments -- A person stops the chat. The stop wins over the notes, retries and restores that come later, until a person writes again. The result is false when the turn still runs. `end` is for Ren itself: it ends only the turn that runs.
  readonly interrupt: (
    input: Parameters<OpenCodeClient["session"]["interrupt"]>[0],
  ) => Effect.Effect<boolean, Effect.Error<ReturnType<OpenCodeClient["session"]["interrupt"]>>>
  readonly end: (sessionID: SessionID) => ReturnType<OpenCodeClient["session"]["interrupt"]>
  readonly stoppingAbsent: Turns["stoppingAbsent"]
  readonly isStopped: Turns["isStopped"]
  readonly continuing: Turns["continuing"]
  readonly restoring: Turns["restoring"]
  // oxlint-disable-next-line ren/no-comments -- Stops what the undo takes back, with its subagents, and stages it. `staged` is the snapshot of the same undo that is staged already, to undo now also the files that it left as they are. The client cannot do this: its call reaches the snapshot without what this gives it.
  readonly undo: (
    input: Pick<Parameters<Session.Interface["revert"]["stage"]>[0], "sessionID" | "messageID"> & {
      readonly staged?: string | undefined
    },
  ) => Effect.Effect<
    Effect.Success<ReturnType<Session.Interface["revert"]["stage"]>>,
    Effect.Error<ReturnType<Session.Interface["revert"]["stage"] | Session.Interface["messages"]>>
  >
  // oxlint-disable-next-line ren/no-comments -- Ends the undo that is staged, and answers with its files that stay as they are. When the hand does not have them from before the undo, it changes nothing and fails, and the undo stays without its snapshot: the next redo brings back only the messages.
  readonly redo: (
    sessionID: SessionID,
  ) => Effect.Effect<ReadonlyArray<string>, Effect.Error<ReturnType<Session.Interface["revert"]["clear"]>>>
  // oxlint-disable-next-line ren/no-comments -- Says that an undo is staged, without a change of the files. A revert with files and no snapshot is one whose files cannot come back.
  readonly keepRevert: (sessionID: SessionID, revert: Revert) => Effect.Effect<void>
  readonly stoppedTurns: Turns["stoppedTurns"]
  readonly leaveMove: Turns["leaveMove"]
  readonly unfinished: Effect.Effect<ReadonlyMap<string, "cutOff" | "queued">>
  readonly lastEvents: Effect.Effect<ReadonlyMap<string, number>>
  readonly changes: Stream.Stream<unknown>
  readonly needsRecovery: boolean
  readonly continueTurns: Effect.Effect<void>
  readonly resume: (sessionId: string) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Ends all that OpenCode runs in the chat’s folder, such as the MCP servers of apps. The next use starts it again, on the hand that the chat has then.
  readonly unload: (sessionId: string) => Effect.Effect<void>
  readonly models: Effect.Effect<Effect.Success<ReturnType<OpenCodeClient["model"]["list"]>>["data"]>
  readonly shells: <A, E>(
    sessionId: string,
    use: (shell: Shell.Interface) => Effect.Effect<A, E>,
  ) => Effect.Effect<A, E | Harness.NotFound>
  readonly isLoaded: (sessionId: string) => Effect.Effect<boolean>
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
  readonly inbox: SessionInbox.Interface
  readonly transfer: SessionTransfer.Interface
  readonly workspaces: Workspace.Interface
  readonly resumeVideo: (
    sessionId: string,
    job: VideoJobs.Kept,
    options: { readonly isRestoredAgain: boolean },
  ) => Effect.Effect<void, Harness.NotFound>
  readonly hasHandConnections: boolean
  readonly directoryOf: (sessionId: string) => string
  readonly makeDirectory: (directory: string) => Effect.Effect<void>
  readonly activate: (sessionId: string) => Effect.Effect<void, Harness.NotFound>
  readonly chats: Option.Option<RenPlugin.Chats>
  readonly configure: (update: Partial<Omit<HarnessConfig.Snapshot, "revision">>) => Effect.Effect<void>
  readonly configuration: Effect.Effect<ReadonlyArray<HarnessConfig.Observation>>
}
