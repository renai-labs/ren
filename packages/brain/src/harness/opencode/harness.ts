export * as OpenCodeHarness from "./harness.js"

import { AbsolutePath, Agent, Session, SessionMessage } from "@opencode/client/effect"
import type { OpenCodeClient } from "@opencode/client/effect"
import { Location } from "@opencode/schema/location"
import { Global } from "@opencode/util/global"
import { SessionInbox } from "@opencode/schema/session-inbox"
import { HandConnections } from "../../hand/connections.js"
import { BrainSettings } from "@ren/schema/brain-settings"
import type { AppCatalog } from "@ren/schema/app-catalog"
import type { Channel } from "@ren/schema/channel"
import type { SessionCreateInput, SessionListInput, SessionUpdateInput } from "@opencode/client/effect/api"
import { BrainRejectedError, SessionNotStartedError, SyncUnavailableError } from "@ren/brain-api/errors"
import { Hand } from "@ren/schema/hand"
import { Models } from "@ren/schema/models"
import type { StartBody } from "@ren/brain-api/brain-api"
import type { PullChat, PullMemory } from "@ren/brain-api/ren-api"
import { Model, type SendInput } from "@ren/schema/session"
import {
  Clock,
  DateTime,
  Effect,
  Equal,
  Layer,
  Option,
  PubSub,
  Ref,
  Result,
  Schema,
  type Scope,
  Semaphore,
  Stream,
  Struct,
} from "effect"
import { HttpClientError } from "effect/http"
import { mkdir, rm, stat } from "node:fs/promises"
import { BrainStorage } from "../../brain-storage.js"
import { AppStore } from "../../app-store.js"
import { ChannelStore } from "../../channel-store.js"
import { MemoryStore } from "../../memory-store.js"
import { Brain } from "../../brain.js"
import { Fence } from "../../fence.js"
import { ChatSettings } from "../../chat-settings.js"
import { GitSources } from "../../git-sources.js"
import { HarnessStorage } from "../../harness-storage.js"
import { CurrentToken } from "../../current-token.js"
import { ModelRefresh } from "../../model-refresh.js"
import { ModelCatalog } from "../../model-catalog.js"
import { Jobs } from "../../jobs.js"
import { RenAddress } from "../../ren-address.js"
import { Scheduler } from "../../scheduler.js"
import { Harness } from "../harness.js"
import { OpenCodeAttachments } from "./attachments.js"
import { OpenCodeVersion } from "./version.js"
import { OpenCodeChat } from "./chat.js"
import type { CutOffTurns } from "./cut-off-turns.js"
import { OpenCodeRows } from "@ren/opencode-transcript/opencode-rows"
import type { OpenCodeMcp } from "./mcp.js"
import { RenPlugin } from "./plugin.js"
import { LostJob } from "./lost-job.js"
import { OpenCodeServer } from "./server.js"
import { InstructionEntries } from "./instruction-entries.js"
import { VideoJobs } from "./video-jobs.js"
import { RenWorkspaceDriver } from "./workspace-driver.js"
import { SessionNote } from "@ren/schema/session-note"
import { SessionSettings } from "./session-settings.js"
import type { HarnessConfig } from "../config.js"

const handInstructionKey = "ren.environment"

const notSupported = (sessionId: string) =>
  new BrainRejectedError({ message: `Session ${sessionId} cannot change its environment: not supported yet` })

const handInstructions = (server: OpenCodeServer.Instance, handDirectory: Option.Option<string>) => {
  if (Option.isSome(handDirectory))
    return {
      [handInstructionKey]: server.isRemoteHand
        ? `Your file and shell tools run on a separate machine, in ${handDirectory.value}. You have full access to that machine.`
        : `Your file and shell tools run in ${handDirectory.value}. You have full access to that machine.`,
    }
  if (!server.hasHandConnections) return {}
  return {
    [handInstructionKey]:
      "This session has no environment, so it has no file or shell tools. The other tools work as usual.",
  }
}

const deniedActions = (input: StartBody) => (input.interactive ? [] : ["question"])

const findSession = (client: OpenCodeClient, sessionID: Session.ID) =>
  client.session.get({ sessionID }).pipe(
    Effect.map(Option.some),
    Effect.catchTag("SessionNotFoundError", () => Effect.succeed(Option.none())),
    Effect.orDie,
  )

const rootSessions = (client: OpenCodeClient) =>
  Stream.paginate(undefined, (cursor: SessionListInput["cursor"]) =>
    client.session.list({ parentID: null, cursor }).pipe(
      Effect.orDie,
      Effect.map((page) => [page.data, Option.fromNullishOr(page.cursor.next)] as const),
    ),
  ).pipe(Stream.runCollect)

// oxlint-disable-next-line ren/no-comments -- The chat's instruction about its file and shell tools matches what it has: at start, and at each pull that adds or takes away its hand.
const writeHandInstructions = Effect.fnUntraced(function* (
  client: OpenCodeClient,
  server: OpenCodeServer.Instance,
  sessionID: Session.ID,
  handDirectory: Option.Option<string>,
) {
  const changes = InstructionEntries.changes(
    yield* client.experimental.session.instructions.entry.list({ sessionID }).pipe(Effect.orDie),
    handInstructions(server, handDirectory),
  )
  yield* Effect.forEach(
    changes.put,
    (entry) => client.experimental.session.instructions.entry.put({ sessionID, key: entry.key, value: entry.value }),
    { discard: true },
  ).pipe(Effect.orDie)
  yield* Effect.forEach(
    changes.remove,
    (key) => client.experimental.session.instructions.entry.remove({ sessionID, key }),
    { discard: true },
  ).pipe(Effect.orDie)
})

// oxlint-disable-next-line ren/no-comments -- At a pull: a chat with a workspace is told it has file and shell tools only while its space has a hand. A restored history can end with OpenCode's system message for an older ren.environment, while a new machine states the current one only in the system prompt: `restate` repeats it in a synthetic message after that history.
const applyHandInstructions = Effect.fnUntraced(function* (
  client: OpenCodeClient,
  server: OpenCodeServer.Instance,
  sessionID: Session.ID,
  options: { readonly hasHand: boolean; readonly restate: boolean },
) {
  const location = (yield* server.sessions.get(sessionID).pipe(Effect.orDie)).location
  const handDirectory =
    location.workspaceID && options.hasHand ? Option.some(location.directory) : Option.none<string>()
  yield* writeHandInstructions(client, server, sessionID, handDirectory)
  const current = handInstructions(server, handDirectory)[handInstructionKey]
  if (options.restate && current)
    yield* client.session
      .synthetic({
        sessionID,
        text: current,
        description: "Where this chat’s file and shell tools run.",
        resume: false,
      })
      .pipe(Effect.orDie)
})

// oxlint-disable-next-line ren/no-comments -- A chat with no workspace gets one at the folder Ren gives it on the hand its brain applied, and keeps its history. A brain for a remote hand never moves a chat: Ren replaces it, and its restore makes the workspace.
const gainWorkspace = Effect.fnUntraced(function* (
  server: OpenCodeServer.Instance,
  sessionId: StartBody["sessionId"],
  directory: string | undefined,
) {
  if (!directory || server.isRemoteHand || !server.hasHandConnections) return Option.none<string>()
  const sessionID = Session.ID.make(sessionId)
  const location = (yield* server.sessions.get(sessionID).pipe(Effect.orDie)).location
  if (location.workspaceID) return Option.some<string>(location.directory)
  yield* server.makeDirectory(directory)
  const workspaceID = yield* server.workspaces
    .create({ id: RenWorkspaceDriver.workspaceId(sessionId), provider: RenWorkspaceDriver.provider })
    .pipe(Effect.orDie)
  yield* server.sessions.move({ sessionID, directory: AbsolutePath.make(directory), workspaceID }).pipe(Effect.orDie)
  return Option.some(directory)
})

// oxlint-disable-next-line ren/no-comments -- The restored chat's folder on the hand its brain applied, also when it had no workspace before: it gets one there. An older Ren names none: the chat keeps the workspace it had.
const restoredDirectory = (
  server: OpenCodeServer.Instance,
  data: { readonly chat: { readonly directory?: string }; readonly session: { readonly workspace_id: string | null } },
  saved: string,
) => {
  if (!server.hasHandConnections) return
  return data.chat.directory ?? (data.session.workspace_id ? saved : undefined)
}

const interrupted = { type: "aborted", message: "Interrupted when the chat’s machine was updated or replaced." }

// oxlint-disable-next-line ren/no-comments -- OpenCode's import drops a turn or shell that still runs, so it comes back ended.
const interruptUnfinished = (message: SessionMessage.Info): SessionMessage.Info => {
  if (message.type === "shell" && message.status === "running")
    return Struct.assign(message, {
      status: "killed" as const,
      time: { ...message.time, completed: message.time.created },
    })
  if (message.type !== "assistant" || message.time.completed) return message
  const completed = message.time.streamed ?? message.time.firstToken ?? message.time.created
  return Struct.assign(message, {
    error: interrupted,
    time: { ...message.time, completed },
    content: message.content.map((part) =>
      part.type !== "tool" || part.state.status === "completed" || part.state.status === "error"
        ? part
        : Struct.assign(part, {
            state: {
              status: "error" as const,
              input: part.state.status === "running" ? part.state.input : {},
              error: interrupted,
            },
            time: { ...part.time, completed },
          }),
    ),
  })
}

const rejectUnknownModel = Effect.fn("OpenCodeHarness.rejectUnknownModel")(function* (
  server: OpenCodeServer.Instance,
  model: Model | undefined,
) {
  if (
    model &&
    !(yield* server.models).some((item) => item.providerID === model.endpointId && item.id === model.modelId)
  )
    return yield* new BrainRejectedError({ message: `Unknown model: ${model.endpointId}/${model.modelId}` })
})

const filesReset = "ren.files-reset"

const rejected = (error: { readonly message: string }) => new BrainRejectedError({ message: error.message })

const create = Effect.fn("OpenCodeHarness.create")(function* (
  client: OpenCodeClient,
  server: OpenCodeServer.Instance,
  input: StartBody,
  directory: AbsolutePath,
  handDirectory: Option.Option<string>,
  session: Pick<SessionCreateInput, "title" | "agent" | "model" | "permissions" | "metadata"> & {
    readonly id: Session.ID
  },
) {
  if (Option.isNone(handDirectory))
    return yield* client.session.create({ ...session, location: { directory } }).pipe(Effect.orDie)
  const workspaceID = yield* server.workspaces
    .create({
      id: RenWorkspaceDriver.workspaceId(input.sessionId),
      provider: RenWorkspaceDriver.provider,
    })
    .pipe(Effect.orDie)
  return yield* server.sessions
    .create({
      id: session.id,
      ...(session.title && { title: session.title }),
      ...(session.agent && { agent: session.agent }),
      ...(session.model && { model: session.model }),
      ...(session.permissions && { permissions: session.permissions }),
      ...(session.metadata && { metadata: session.metadata }),
      location: Location.Ref.make({ directory: AbsolutePath.make(handDirectory.value), workspaceID }),
    })
    .pipe(Effect.orDie)
})

const handDirectoryOf = Effect.fn("OpenCodeHarness.handDirectoryOf")(function* (
  server: OpenCodeServer.Instance,
  input: StartBody,
  session: Option.Option<Session.Info>,
): Effect.fn.Return<Option.Option<string>, BrainRejectedError> {
  if (Option.isSome(session)) {
    const location = (yield* server.sessions.get(session.value.id).pipe(Effect.orDie)).location
    if (location.workspaceID) return Option.some(location.directory)
    if (!input.directory) return Option.none()
    const gained = yield* gainWorkspace(server, input.sessionId, input.directory)
    return Option.isSome(gained) ? gained : yield* notSupported(input.sessionId)
  }
  if (!input.directory) return Option.none()
  if (!server.hasHandConnections)
    return yield* new BrainRejectedError({ message: "This brain cannot use environments" })
  return Option.some(input.directory)
})

const overrideOf = (session: Option.Option<Session.Info>, input: StartBody) => {
  const saved = Option.getOrUndefined(Option.flatMap(session, SessionSettings.savedOf))
  const start = input.model ?? null
  return {
    model: saved && Equal.equals(saved.start, start) ? saved.model : start,
    ...(saved?.defaultModels && { defaultModels: saved.defaultModels }),
  }
}

const readModelLookup = (server: OpenCodeServer.Instance) =>
  server.models.pipe(
    Effect.map(
      (models): BrainSettings.Lookup =>
        (model) =>
          Option.fromUndefinedOr(
            models.find((item) => item.providerID === model.endpointId && item.id === model.modelId),
          ).pipe(Option.map((item) => ({ variants: item.variants.map((variant) => variant.id) }))),
    ),
  )

const resolve = (
  server: OpenCodeServer.Instance,
  settings: Option.Option<ChatSettings.Interface>,
  sessionId: Session.ID,
  override: Model | null,
) =>
  Option.match(settings, {
    onNone: () => rejectUnknownModel(server, override ?? undefined).pipe(Effect.as(undefined)),
    onSome: (chats) =>
      readModelLookup(server).pipe(
        Effect.flatMap((lookup) => chats.resolve(sessionId, Option.fromNullishOr(override), lookup)),
        Effect.catchTag("BrainSettings.Unconfigured", (error) => Effect.fail(rejected(error))),
      ),
  })

const remember = Effect.fnUntraced(function* (
  server: OpenCodeServer.Instance,
  settings: Option.Option<ChatSettings.Interface>,
  sessionId: string,
  chat: RenPlugin.Chat | undefined,
  options: { readonly install: boolean },
) {
  if (!chat || Option.isNone(server.chats)) return
  yield* Ref.update(server.chats.value.latest, (all) => new Map([...all, [sessionId, chat]]))
  if (Option.isSome(settings)) yield* settings.value.keep(sessionId, chat)
  if (!options.install) return
  yield* server.activate(sessionId).pipe(Effect.ignore)
  yield* server.configure({ chats: yield* Ref.get(server.chats.value.latest) })
})

const update = Effect.fnUntraced(function* (
  client: OpenCodeClient,
  session: Session.Info,
  fields: Omit<SessionUpdateInput, "sessionID">,
  wanted: { readonly agent: Agent.ID | undefined; readonly model: Model | undefined },
) {
  yield* client.session.update({ sessionID: session.id, ...fields }).pipe(Effect.orDie)
  if (wanted.agent && wanted.agent !== session.agent)
    yield* client.session.switchAgent({ sessionID: session.id, agent: wanted.agent }).pipe(Effect.orDie)
  if (wanted.model && !RenPlugin.sameModel(session.model, wanted.model))
    yield* client.session
      .switchModel({ sessionID: session.id, model: RenPlugin.modelRef(wanted.model) })
      .pipe(Effect.orDie)
})

const pick = Effect.fnUntraced(function* (
  client: OpenCodeClient,
  server: OpenCodeServer.Instance,
  settings: Option.Option<ChatSettings.Interface>,
  sessionID: Session.ID,
  model: Option.Option<Model>,
  options: { readonly interactive: boolean },
) {
  if (Option.isNone(settings)) {
    if (Option.isNone(model)) return
    yield* rejectUnknownModel(server, model.value)
    yield* client.session.switchModel({ sessionID, model: RenPlugin.modelRef(model.value) }).pipe(Effect.orDie)
    return
  }
  if (Option.isSome(model) && Option.isNone((yield* readModelLookup(server))(model.value)))
    return yield* new BrainRejectedError({ message: `Unknown model: ${model.value.endpointId}/${model.value.modelId}` })
  const resolved = yield* resolve(server, settings, sessionID, Option.getOrNull(model))
  yield* remember(server, settings, sessionID, resolved && { resolved, interactive: options.interactive }, {
    install: true,
  })
})

const start = Effect.fn("OpenCodeHarness.start")(function* (
  client: OpenCodeClient,
  server: OpenCodeServer.Instance,
  settings: Option.Option<ChatSettings.Interface>,
  input: StartBody,
  admit: Harness.Admit,
  options?: Harness.Admission,
) {
  const sessionID = Session.ID.make(input.sessionId)
  const directory = AbsolutePath.make(server.directoryOf(input.sessionId))
  const session = yield* findSession(client, sessionID)
  const start = input.model ?? null
  const override = overrideOf(session, input)
  const resolved = yield* resolve(server, settings, sessionID, override.model)
  const agent = resolved && Agent.ID.make(resolved.primary.name)
  const chosen = resolved?.primary.model ?? override.model ?? undefined
  const model = chosen && RenPlugin.modelRef(chosen)
  const metadata = SessionSettings.metadata(session, { start, interactive: input.interactive, ...override })
  const handDirectory = yield* handDirectoryOf(server, input, session)
  // oxlint-disable-next-line ren/no-comments -- The folder on the brain's own hand exists from the start, so a restore that finds it missing knows its files were lost.
  if (Option.getOrElse(handDirectory, () => directory) === directory) yield* server.makeDirectory(directory)
  const permissions = deniedActions(input).map((action) => ({
    action,
    resource: "*",
    effect: "deny" as const,
  }))
  if (Option.isNone(session))
    yield* create(client, server, input, directory, handDirectory, {
      id: sessionID,
      title: input.title,
      agent,
      model,
      permissions,
      metadata,
    })
  if (Option.isSome(session))
    yield* update(client, session.value, { title: input.title, permissions, metadata }, { agent, model: chosen })
  yield* remember(server, settings, input.sessionId, resolved && { resolved, interactive: input.interactive }, {
    install: true,
  })
  yield* writeHandInstructions(client, server, sessionID, handDirectory)
  if (input.initialMessage)
    yield* sendInitial(server, { ...input.initialMessage, sessionId: input.sessionId }, admit, options)
  return { sessionId: input.sessionId, harness: "opencode" as const }
})

const sendInitial = (
  server: OpenCodeServer.Instance,
  initial: Omit<SendInput, "delivery">,
  admit: Harness.Admit,
  options?: Harness.Admission,
) =>
  attach(server, initial).pipe(
    Effect.flatMap((attachments) =>
      admit(initial.sessionId, (mode) => send(server.client, initial, attachments, mode), options),
    ),
    Effect.catchTag("SessionNotStartedError", Effect.die),
    Effect.asVoid,
  )

// oxlint-disable-next-line ren/no-comments -- Promotion moves input from the inbox to the history, so look in that order.
const hasInput = Effect.fnUntraced(function* (
  server: OpenCodeServer.Instance,
  sessionID: Session.ID,
  messageID: SessionMessage.ID,
) {
  const inbox = yield* server.sessions.inboxWithRefs(sessionID).pipe(Effect.orDie)
  return (
    inbox.some((item) => item.id === messageID) ||
    Boolean(yield* server.sessions.messageWithRefs({ sessionID, messageID }))
  )
})

const attach = (
  server: Pick<OpenCodeServer.Instance, "activate" | "chats">,
  input: Pick<SendInput, "sessionId" | "prompt">,
) =>
  OpenCodeAttachments.prompt(server, input.sessionId, input.prompt.files ?? [], input.prompt.fallback).pipe(
    Effect.catchTags({
      "Harness.NotFound": () =>
        Effect.fail(new SessionNotStartedError({ message: `Session ${input.sessionId} has not been started` })),
      "Harness.Rejected": (error) => Effect.fail(rejected(error)),
    }),
  )

const answered = Effect.fnUntraced(function* (error: Effect.Error<ReturnType<OpenCodeClient["session"]["prompt"]>>) {
  const http = error._tag === "ClientError" ? error.cause : error
  if (HttpClientError.isHttpClientError(http)) {
    const response = http.response
    if (!response) return yield* Effect.die(error)
    const body = yield* response.text.pipe(Effect.orElseSucceed(() => ""))
    return yield* new BrainRejectedError({
      message: `OpenCode answered the message with ${response.status}${body ? `: ${body}` : ""}`,
    })
  }
  if (Schema.isSchemaError(error) || error._tag === "ClientError") return yield* Effect.die(error)
  return yield* new BrainRejectedError({ message: error.message })
})

const send = Effect.fn("OpenCodeHarness.send")(function* (
  client: OpenCodeClient,
  input: Omit<SendInput, "delivery"> & { readonly delivery?: SendInput["delivery"] },
  attachments: OpenCodeAttachments.Prepared,
  options: { readonly resume: boolean },
) {
  const sessionID = Session.ID.make(input.sessionId)
  const session = yield* findSession(client, sessionID)
  if (Option.isNone(session))
    return yield* new SessionNotStartedError({ message: `Session ${input.sessionId} has not been started` })
  const messageID = SessionMessage.ID.make(input.messageId)
  const isSent = yield* client.session.message.get({ sessionID, messageID }).pipe(
    Effect.as(true),
    Effect.catchTag("MessageNotFoundError", () => Effect.succeed(false)),
    Effect.orDie,
  )
  if (isSent) return { messageId: input.messageId }
  if (input.synthetic) {
    yield* client.session
      .synthetic({
        sessionID,
        id: messageID,
        text: input.prompt.text,
        description: input.synthetic.description,
        metadata: { source: input.synthetic.source },
        resume: options.resume,
        delivery: input.delivery,
      })
      .pipe(Effect.catch(answered))
    return { messageId: input.messageId }
  }
  yield* client.session
    .prompt({
      sessionID,
      id: messageID,
      text: [input.prompt.text, ...attachments.notes].join("\n"),
      resume: options.resume,
      ...(attachments.files.length > 0 && { files: attachments.files }),
      delivery: input.delivery,
      metadata: {
        ...attachments.metadata,
        userID: input.sender.userId,
        ...(input.sender.memberId && { memberID: input.sender.memberId }),
        ...(input.channel && { channel: input.channel }),
        ...(input.schedule && { schedule: input.schedule }),
        ...(input.webhook && { webhook: input.webhook }),
        ...(input.task && { task: input.task }),
      },
    })
    .pipe(Effect.catch(answered))
  return { messageId: input.messageId }
})

export const version = OpenCodeVersion.installed

type Opener = (
  endpoints: ReadonlyArray<Models.Endpoint>,
  refreshKey: Harness.Refresh,
  connections: Option.Option<HandConnections.Interface>,
  config: string,
  settings: Option.Option<ChatSettings.Interface>,
  apps: Option.Option<AppCatalog.Info>,
  channels: ReadonlyArray<Channel.Provider>,
  ren: Option.Option<OpenCodeMcp.RenAccess>,
  options: {
    readonly egress: boolean
    readonly isRemoteHand: boolean
    readonly sources: GitSources.Interface
    readonly turns: CutOffTurns.Options
  },
) => Effect.Effect<OpenCodeServer.Instance, Error, Scope.Scope>

export const layerWith = (opener: Opener) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const brain = yield* Brain.Info
      const fence = yield* Fence.Service
      const catalog = yield* ModelCatalog.Service
      const refreshKey = yield* ModelRefresh.Service
      const scheduler = yield* Scheduler.Service
      const activity = yield* Brain.Activity
      const connections = yield* Effect.serviceOption(HandConnections.Service)
      const settings = brain.vars.REN_URL ? yield* Effect.serviceOption(ChatSettings.Service) : Option.none()
      const apps = yield* Effect.serviceOption(AppStore.Service)
      const channels = yield* Effect.serviceOption(ChannelStore.Service)
      const memory = yield* Effect.serviceOption(MemoryStore.Service)
      const address = yield* Effect.serviceOption(RenAddress.Service)
      const brainToken = yield* Effect.serviceOption(CurrentToken.Service)
      const found = yield* Effect.serviceOption(GitSources.Service)
      const sources = Option.isSome(found) ? found.value : yield* GitSources.make()
      const ren =
        brain.vars.REN_URL && Option.isSome(address) && Option.isSome(brainToken)
          ? Option.some({ address: address.value.current, token: brainToken.value.current })
          : Option.none()
      const storage = yield* BrainStorage.Service
      const turns: CutOffTurns.Options = {
        storage,
        archived: Option.match(settings, {
          onNone: () => Effect.succeed(new Set<string>()),
          onSome: (each) => Effect.map(each.chats, ChatSettings.archived),
        }),
      }
      const prepare = HarnessStorage.prepare(version).pipe(
        Effect.provideService(BrainStorage.Service, storage),
        Effect.provideService(HarnessStorage.Service, yield* HarnessStorage.Service),
      )
      return Harness.layer(
        prepare.pipe(
          Effect.andThen(
            Effect.gen(function* () {
              const found = yield* catalog.current
              return Option.isNone(found) ? [] : yield* ModelCatalog.endpoints(found.value, refreshKey)
            }),
          ),
          Effect.flatMap((endpoints) =>
            Effect.gen(function* () {
              const server = yield* opener(
                endpoints,
                refreshKey,
                connections,
                brain.vars.OPENCODE_CONFIG,
                settings,
                Option.isSome(apps) ? yield* apps.value.current : Option.none(),
                Option.isSome(channels) ? yield* channels.value.current : [],
                ren,
                {
                  egress: brain.vars.REN_EGRESS === "1",
                  isRemoteHand: brain.vars.REN_HAND_PLACEMENT === "remote",
                  sources,
                  turns,
                },
              )
              const opened = yield* make(
                server,
                endpoints,
                settings,
                Option.some({ catalog, refreshKey }),
                Option.isSome(memory) ? yield* memory.value.current : Option.none(),
                fence,
                storage,
              )
              yield* Jobs.watch(opened).pipe(
                Effect.provideService(Scheduler.Service, scheduler),
                Effect.provideService(Brain.Activity, activity),
              )
              return opened
            }),
          ),
        ),
      )
    }),
  )

export const layerProcess = (database: string, confinement: RenPlugin.Confinement) =>
  layerWith((endpoints, refreshKey, connections, config, settings, apps, channels, ren, options) =>
    OpenCodeServer.openProcess(database, config, endpoints, refreshKey, connections, {
      saved: Option.map(settings, (each) => each.saved),
      apps,
      channels,
      ren,
      egress: options.egress,
      sources: options.sources,
      directoryOf: (sessionId) => `${confinement.workspace}/${sessionId}`,
      isRemoteHand: options.isRemoteHand,
      turns: options.turns,
      confinement: {
        workspace: confinement.workspace,
        allow: [
          ...confinement.allow,
          ...[Global.Path.data, Global.Path.cache, Global.Path.config, Global.Path.tmp].map((path) => `${path}/`),
        ],
      },
      makeDirectory: (directory) => Effect.promise(() => mkdir(directory, { recursive: true })),
    }),
  )

const encodeAccess = Schema.encodeSync(Models.Access)

const encodeModels = (endpoints: ReadonlyArray<Models.Endpoint>, closed: Models.Closed = {}) =>
  JSON.stringify([encodeAccess({ endpoints }), closed])

export const make = Effect.fn("OpenCodeHarness.make")(function* (
  server: OpenCodeServer.Instance,
  endpoints: ReadonlyArray<Models.Endpoint>,
  settings: Option.Option<ChatSettings.Interface> = Option.none(),
  models: Option.Option<{
    readonly catalog: ModelCatalog.Interface
    readonly refreshKey: Harness.Refresh
  }> = Option.none(),
  memory: Option.Option<PullMemory> = Option.none(),
  admission?: Fence.Interface,
  storage?: BrainStorage.Service["Service"],
) {
  const client = server.client
  const fence = admission ?? (yield* Fence.make)
  const eligibility = Option.isSome(settings) ? settings : yield* Effect.serviceOption(ChatSettings.Service)
  const chats = Option.isSome(eligibility) ? eligibility.value.chats : Effect.succeed([])
  const admit: Harness.Admit = (chat, accept, options = { restoring: false }) =>
    fence.dispatch(
      Effect.gen(function* () {
        const closed = yield* fence.closed
        // oxlint-disable-next-line ren/no-comments -- Ren already accepted a restored first message. If shutdown won after creation, keep it in the local inbox: the next restore can skip a session that exists.
        if (Option.isSome(closed)) {
          if (options.restoring) return yield* accept({ resume: false })
          return yield* new SyncUnavailableError({ message: closed.value })
        }
        const current = (yield* chats).find((each) => each.id === chat)
        if (!current && Option.isSome(settings))
          return yield* new SyncUnavailableError({ message: "This chat is no longer available." })
        if (current?.archived && !options.restoring && !options.parksArchived)
          return yield* new SyncUnavailableError({ message: "This chat is archived. Unarchive it to send a message." })
        return yield* accept({ resume: !options.keepQueued && !current?.archived })
      }),
    )
  const state: {
    firstAskedAt: Map<string, number>
    models: ReadonlyArray<Models.Endpoint>
    closed: Models.Closed
  } = { firstAskedAt: new Map(), models: endpoints, closed: {} }
  const mutations = yield* Semaphore.make(1)
  const modelsChanged = yield* PubSub.unbounded<void>()
  const restate = new Set<string>()
  const savedSettings = Option.match(settings, {
    onNone: () => Effect.succeed(undefined),
    onSome: (saved) => Effect.all({ layers: saved.layers, chats: saved.chats }),
  })
  const lastApplied: { sharedInputs?: string; chats: Map<string, PullChat> } = { chats: new Map() }
  const resolveChats = Effect.fnUntraced(function* (
    update: HarnessConfig.Update,
    models: ReadonlyArray<Models.Endpoint>,
  ) {
    const desired = update.settings ?? (yield* savedSettings)
    if (!desired || Option.isNone(server.chats)) return false
    const pluginChats = server.chats.value
    const sharedInputs = JSON.stringify({ layers: desired.layers, models: encodeAccess({ endpoints: models }) })
    if (sharedInputs !== lastApplied.sharedInputs) {
      lastApplied.sharedInputs = sharedInputs
      lastApplied.chats = new Map()
    }
    const pending = desired.chats.filter((chat) => !Equal.equals(lastApplied.chats.get(chat.id), chat))
    if (pending.length === 0) return false
    const openCodeChats = new Map((yield* rootSessions(client)).map((info) => [info.id, info]))
    const openCodeModelLookup = yield* readModelLookup(server)
    const renEndpointIds = new Set([...state.models, ...models].map((endpoint) => endpoint.id))
    const findRenModel = Models.lookup({ endpoints: models })
    const chatModelLookup: BrainSettings.Lookup = (model) => {
      const found = findRenModel({ providerID: model.endpointId, id: model.modelId })
      if (found)
        return found.model.type === "chat" ? Option.some({ variants: found.model.efforts ?? [] }) : Option.none()
      return renEndpointIds.has(model.endpointId) ? Option.none() : openCodeModelLookup(model)
    }
    const updated = yield* Effect.forEach(pending, (chat) =>
      Effect.gen(function* () {
        const session = openCodeChats.get(Session.ID.make(chat.id))
        if (!session) return false
        if (chat.archived) {
          yield* server.interrupt({ sessionID: session.id }).pipe(Effect.orDie)
          return false
        }
        const saved = Option.getOrUndefined(SessionSettings.savedOf(session))
        const resolved = BrainSettings.resolve(
          desired.layers,
          {
            agent: chat.agent,
            model: Option.fromNullishOr(saved?.model),
            drives: chat.drives,
            hasHand: chat.hasHand,
          },
          chatModelLookup,
        )
        if (Result.isFailure(resolved)) {
          yield* Effect.logWarning(`Chat ${chat.id} keeps its settings: ${resolved.failure.message}`)
          return false
        }
        yield* gainWorkspace(server, chat.id, chat.directory)
        yield* applyHandInstructions(client, server, session.id, {
          hasHand: chat.hasHand !== false,
          restate: restate.has(chat.id),
        })
        restate.delete(chat.id)
        const next = { resolved: resolved.success, interactive: saved?.interactive ?? true }
        yield* Ref.update(pluginChats.latest, (all) => new Map([...all, [chat.id, next]]))
        if (Option.isSome(settings)) yield* settings.value.keep(chat.id, next)
        return true
      }).pipe(
        Effect.tap(() => Effect.sync(() => lastApplied.chats.set(chat.id, chat))),
        Effect.catchDefect((defect) =>
          Effect.logError(`Chat ${chat.id} did not get its settings; the next pull tries again`, defect).pipe(
            Effect.as(false),
          ),
        ),
      ),
    )
    return updated.some(Boolean)
  })
  const configure = Effect.fn("OpenCodeHarness.configure")(function* (
    update: HarnessConfig.Update,
  ): Effect.fn.Return<void> {
    const models = update.models ?? state.models
    const closed = update.closed ?? state.closed
    const chatsUpdated = yield* resolveChats(update, models)
    const brainWide = [update.models, update.closed, update.apps, update.channels, update.memory].some(Boolean)
    if (!chatsUpdated && !brainWide) return
    const modelListChanged = encodeModels(models) !== encodeModels(state.models)
    state.models = models
    state.closed = closed
    yield* server.configure({
      models,
      closed,
      ...(update.memory && { memory: update.memory }),
      ...(update.apps && { apps: update.apps }),
      ...(update.channels && { channels: update.channels }),
      ...(Option.isSome(server.chats) && { chats: yield* Ref.get(server.chats.value.latest) }),
    })
    if (modelListChanged) yield* PubSub.publish(modelsChanged, undefined)
  })
  // oxlint-disable-next-line ren/no-comments -- A pull while the harness was closed saved new layers and memory; an opening resolves each chat from them, not from what the chat had before.
  const closedOf = Option.match(models, {
    onNone: () => Effect.succeed<Models.Closed>({}),
    onSome: (found) => Effect.map(found.catalog.current, (catalog) => Option.getOrUndefined(catalog)?.closed ?? {}),
  })
  const initialClosed = yield* closedOf
  yield* configure({
    models: endpoints,
    closed: initialClosed,
    ...(Option.isSome(memory) && { memory }),
  })
  const appliedModels = { value: encodeModels(endpoints, initialClosed) }
  const refreshModels = Option.match(models, {
    onNone: () => Effect.void,
    onSome: (found) =>
      mutations.withPermit(
        Effect.gen(function* () {
          const catalog = yield* found.catalog.current
          if (Option.isNone(catalog)) return
          const next = yield* ModelCatalog.endpoints(catalog.value, found.refreshKey)
          const closed = catalog.value.closed ?? {}
          const encoded = encodeModels(next, closed)
          if (encoded === appliedModels.value) return
          yield* configure({ models: next, closed })
          appliedModels.value = encoded
        }),
      ),
  })

  return {
    fetch: server.fetch,
    chat: OpenCodeChat.make(
      server,
      Effect.sync(() => Models.catalog({ endpoints: state.models })),
      Stream.fromPubSub(modelsChanged),
      admit,
      storage,
    ),
    configure: (update: HarnessConfig.Update) => mutations.withPermit(configure(update)),
    configuration: server.configuration,
    refreshModels,
    start: (input: StartBody) =>
      mutations.withPermit(Effect.suspend(() => start(client, server, settings, input, admit))),
    send: (input: SendInput) =>
      attach(server, input).pipe(
        Effect.flatMap((attachments) =>
          mutations.withPermit(admit(input.sessionId, (mode) => send(client, input, attachments, mode))),
        ),
      ),
    transcript: {
      addNote: (note, options) =>
        mutations.withPermit(
          Effect.gen(function* () {
            const sessionID = Session.ID.make(note.sessionId)
            const id = SessionMessage.ID.make(note.id)
            if (yield* hasInput(server, sessionID, id)) return
            yield* admit(
              note.sessionId,
              (mode) =>
                client.session
                  .synthetic({
                    sessionID,
                    id,
                    text: note.text,
                    description: note.description,
                    metadata: { source: SessionNote.source, note: note.note },
                    delivery: "steer",
                    resume: note.continues && mode.resume,
                  })
                  .pipe(Effect.orDie),
              { restoring: false, parksArchived: true, keepQueued: options.keepQueued },
            )
          }),
        ),
      drop: (chat) =>
        mutations.withPermit(
          client.session.remove({ sessionID: Session.ID.make(chat) }).pipe(
            Effect.catchTag("SessionNotFoundError", () => Effect.void),
            Effect.orDie,
          ),
        ),
      // oxlint-disable-next-line ren/no-comments -- Only a folder on the brain's own hand is on this disk; a hand Ren did not create is never touched.
      removeFolder: (chat) =>
        server.hasHandConnections
          ? Effect.promise(() => rm(server.directoryOf(chat), { recursive: true, force: true }))
          : Effect.void,
      has: (chat) => findSession(client, Session.ID.make(chat)).pipe(Effect.map(Option.isSome)),
      start: (input, options) =>
        mutations.withPermit(
          Effect.gen(function* () {
            const sessionID = Session.ID.make(input.sessionId)
            if (Option.isSome(yield* findSession(client, sessionID))) {
              if (!input.initialMessage) return
              if (yield* hasInput(server, sessionID, SessionMessage.ID.make(input.initialMessage.messageId))) return
              lastApplied.chats.delete(input.sessionId)
              yield* configure({})
              // oxlint-disable-next-line ren/no-comments -- A stop may have started the incomplete restore. Repair the inbox without starting a turn or resetting local session settings.
              return yield* sendInitial(server, { ...input.initialMessage, sessionId: input.sessionId }, admit, {
                restoring: true,
                keepQueued: true,
              })
            }
            yield* start(
              client,
              server,
              settings,
              {
                ...Struct.omit(input, ["directory"]),
                ...(input.directory && { directory: Hand.Directory.make(input.directory) }),
              },
              admit,
              { restoring: true, keepQueued: options?.isStopping ?? false },
            )
          }),
        ),
      // oxlint-disable-next-line ren/no-comments -- The in-process import keeps the chat's workspace link, so its tools stay on its hand; OpenCode's import route drops it.
      restore: (data) =>
        mutations.withPermit(
          Effect.gen(function* () {
            const info = OpenCodeRows.session(data.session)
            const messages = (yield* Effect.forEach(data.messages, OpenCodeRows.message)).map(interruptUnfinished)
            const inbox = yield* Effect.forEach(data.chat.inbox, (row) =>
              Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))(row.payload).pipe(
                Effect.flatMap((payload) =>
                  Schema.decodeUnknownEffect(SessionInbox.Item)({ type: row.type, payload, delivery: row.delivery }),
                ),
                Effect.map((item) => ({ id: SessionMessage.ID.make(row.id), item })),
              ),
            )
            // oxlint-disable-next-line ren/no-comments -- Only the brain's own hand is on this disk: its folder is made before the import, and a folder that was gone means its files were lost.
            const directory = restoredDirectory(server, data, info.location.directory)
            const isOwnHand = Boolean(directory) && directory === server.directoryOf(data.chat.id)
            const isLost =
              isOwnHand &&
              !(yield* Effect.promise(() =>
                stat(directory).then(
                  () => true,
                  () => false,
                ),
              ))
            if (isLost) yield* server.makeDirectory(directory)
            const workspaceID = directory
              ? yield* server.workspaces.create({
                  id: RenWorkspaceDriver.workspaceId(data.chat.id),
                  provider: RenWorkspaceDriver.provider,
                })
              : undefined
            yield* server.transfer.import({
              data: { info, messages },
              location: Location.Ref.make({
                directory: directory ? AbsolutePath.make(directory) : info.location.directory,
                workspaceID,
              }),
            })
            if (data.messages.some((row) => row.type === "system" && row.data.includes(handInstructionKey)))
              restate.add(data.chat.id)
            // oxlint-disable-next-line ren/no-comments -- An opening resolves only the chats OpenCode holds; a chat imported later gets its agent, model and rules here, before any of its turns.
            lastApplied.chats.delete(data.chat.id)
            yield* configure({})
            // oxlint-disable-next-line ren/no-comments -- Queued messages go back in the chat's inbox with their ids and order, and start no turn.
            yield* Effect.forEach(
              inbox,
              Effect.fnUntraced(function* (queued) {
                const item = queued.item
                if (item.type === "synthetic") {
                  yield* server.sessions.synthetic({
                    sessionID: info.id,
                    id: queued.id,
                    text: item.payload.text,
                    ...(typeof item.payload.description === "string" && { description: item.payload.description }),
                    ...(item.payload.metadata && { metadata: item.payload.metadata }),
                    delivery: item.delivery,
                    resume: false,
                  })
                }
                if (item.type === "user") {
                  yield* client.session.prompt({
                    sessionID: info.id,
                    id: queued.id,
                    text: item.payload.text,
                    ...(item.payload.metadata && { metadata: item.payload.metadata }),
                    ...(item.payload.agents && { agents: item.payload.agents }),
                    ...(item.payload.skills && { skills: item.payload.skills }),
                    delivery: item.delivery,
                    resume: false,
                  })
                }
              }),
              { discard: true },
            )
            const now = yield* Clock.currentTimeMillis
            yield* Effect.forEach(
              LostJob.unreported(
                messages,
                inbox.map((queued) => queued.item),
              ),
              (job) => {
                const tell = server.sessions.synthetic({ sessionID: info.id, ...LostJob.notice(job), resume: false })
                const kept = VideoJobs.keptOf(job.metadata).pipe(Option.filter((video) => VideoJobs.isOpen(video, now)))
                if (Option.isNone(kept)) return tell
                const isMoved = Boolean(directory) && kept.value.path.startsWith(`${info.location.directory}/`)
                const path = isMoved
                  ? `${directory}${kept.value.path.slice(info.location.directory.length)}`
                  : kept.value.path
                return server
                  .resumeVideo(data.chat.id, { ...kept.value, path })
                  .pipe(
                    Effect.catchCause((cause) =>
                      Effect.logWarning("Waiting for a restored chat's video failed", cause).pipe(Effect.andThen(tell)),
                    ),
                  )
              },
              { discard: true },
            )
            if (isLost)
              yield* client.session.synthetic({
                sessionID: info.id,
                text: "This chat moved to a new machine. Its workspace files from before the move are gone; the chat history is kept.",
                description: "Moved to a new machine. Workspace files from before the move are gone.",
                metadata: { source: filesReset },
                resume: false,
              })
            // oxlint-disable-next-line ren/no-comments -- A revert that was staged, not committed, stays staged.
            if (data.chat.revertMessageId)
              yield* client.session.revert.stage({
                sessionID: info.id,
                messageID: SessionMessage.ID.make(data.chat.revertMessageId),
              })
          }).pipe(Effect.orDie),
        ),
    },
    setModel: (sessionId: string, model: Option.Option<Model>) =>
      mutations.withPermit(
        Effect.gen(function* () {
          const sessionID = Session.ID.make(sessionId)
          const session = yield* findSession(client, sessionID)
          if (Option.isNone(session))
            return yield* new SessionNotStartedError({ message: `Session ${sessionId} has not been started` })
          const saved = Option.getOrUndefined(SessionSettings.savedOf(session.value))
          yield* pick(client, server, settings, sessionID, model, { interactive: saved?.interactive ?? true })
          yield* client.session
            .update({
              sessionID,
              metadata: SessionSettings.metadata(session, {
                start: saved?.start ?? null,
                model: Option.getOrNull(model),
                interactive: saved?.interactive ?? true,
                ...(saved?.defaultModels && { defaultModels: saved.defaultModels }),
              }),
            })
            .pipe(Effect.orDie)
        }),
      ),
    changes: server.changes,
    needsRecovery: server.needsRecovery,
    continueTurns: server.continueTurns,
    onTurn: (hooks) =>
      Option.match(server.chats, {
        onNone: () => Effect.void,
        onSome: (chats) =>
          Effect.all([Ref.set(chats.turnStarted, hooks.started), Ref.set(chats.turnEnded, hooks.ended)], {
            discard: true,
          }),
      }),
    sessions: Effect.gen(function* () {
      const roots = yield* rootSessions(client)
      const snapshots = yield* Effect.forEach(roots, (info) =>
        Effect.gen(function* () {
          const inbox = yield* client.session.inbox.list({ sessionID: info.id }).pipe(Effect.orDie)
          // oxlint-disable-next-line ren/no-comments -- A shell that still runs, such as one the agent put in the background, keeps the machine awake.
          const background =
            (yield* server.isLoaded(info.id)) &&
            (yield* server
              .shells(info.id, (shells) => shells.list())
              .pipe(
                Effect.map((shells) => shells.some((shell) => shell.status === "running")),
                Effect.orElseSucceed(() => false),
              ))
          return {
            id: info.id,
            root: true,
            inbox,
            background,
            progress: String(DateTime.toEpochMillis(info.time.updated)),
          }
        }),
      )
      const unfinished = yield* server.unfinished
      const active = Object.keys(yield* client.session.active().pipe(Effect.orDie)).map((id) => Session.ID.make(id))
      const forms = yield* Effect.forEach(active, (sessionID) =>
        client.session.form.list({ sessionID }).pipe(Effect.orDie),
      ).pipe(Effect.map((lists) => lists.flat()))
      const now = yield* Clock.currentTimeMillis
      state.firstAskedAt = new Map(forms.map((form) => [form.id, state.firstAskedAt.get(form.id) ?? now]))
      return [
        ...snapshots,
        ...new Set([...active, ...unfinished.keys().map((id) => Session.ID.make(id))])
          .difference(new Set(snapshots.map((session) => session.id)))
          .values()
          .map((id) => ({ id, root: false, inbox: [], background: false, progress: "" })),
      ].map((session) => {
        const questionAgesMs = forms
          .filter((form) => form.sessionID === session.id)
          .map((form) => now - (state.firstAskedAt.get(form.id) ?? now))
        return {
          id: session.id,
          root: session.root,
          active: active.includes(session.id),
          progress: session.progress,
          background: session.background,
          unfinished: unfinished.has(session.id),
          questionAgeMs: questionAgesMs.reduce<number | undefined>(
            (oldest, ms) => Math.max(oldest ?? ms, ms),
            undefined,
          ),
          inbox: unfinished.get(session.id) === "queued" ? session.inbox : [],
          resend: Effect.fn("OpenCodeHarness.resend")(function* (id: string) {
            const item = session.inbox.find((entry) => entry.id === id)
            if (item?.type !== "user") return
            yield* client.session
              .prompt({ sessionID: item.sessionID, id: item.id, delivery: item.delivery, text: item.payload.text })
              .pipe(Effect.orDie)
          }),
          interrupt: server.interrupt({ sessionID: session.id }).pipe(Effect.orDie, Effect.asVoid),
        }
      })
    }),
  } satisfies Harness.Instance
})
