export * as OpenCodeHarness from "./harness.js"

import { AbsolutePath, Agent, Session, SessionMessage } from "@opencode/client/effect"
import type { OpenCodeClient } from "@opencode/client/effect"
import { Location } from "@opencode/schema/location"
import { SessionInbox } from "@opencode/schema/session-inbox"
import type { Revert } from "@opencode/schema/session-revert"
import { Snapshot } from "@opencode/schema/snapshot"
import { VcsPatch } from "@opencode/core/vcs/patch"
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
  Semaphore,
  Stream,
  Struct,
  type Scope,
} from "effect"
import { HttpClientError } from "effect/http"
import { mkdir, rm, stat } from "node:fs/promises"
import { BrainStorage } from "../../brain-storage.js"
import { AppStore } from "../../app-store.js"
import { ChannelStore } from "../../channel-store.js"
import { MemoryStore } from "../../memory-store.js"
import { Brain } from "../../brain.js"
import { Fence } from "../../fence.js"
import { Holds } from "../../holds.js"
import { ChatSettings } from "../../chat-settings.js"
import { Sync } from "../../sync.js"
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
import { ChatHand } from "../../chat-hand.js"
import { OpenCodeConfinement } from "./confinement.js"
import { InstructionEntries } from "./instruction-entries.js"
import { VideoJobs } from "./video-jobs.js"
import { RenWorkspaceDriver } from "./workspace-driver.js"
import { SessionNote } from "@ren/schema/session-note"
import { SessionSettings } from "./session-settings.js"
import type { HarnessConfig } from "../config.js"

const handInstructionKey = "ren.environment"

const notSupported = (sessionId: string) =>
  new BrainRejectedError({ message: `Session ${sessionId} cannot change its environment: not supported yet` })

const keepWork = "Files that are only on this machine can be lost. Push your code, and put finished files in the drive."

const movable =
  "Your chat can move to another device. Everything in your chat folder moves with you, also commits that are not pushed. These do not move: files that git ignores (such as `.env` and `node_modules`), everything outside your chat folder (such as `/tmp`), installed programs, and running commands. Push your code, and put finished files in the drive."

const handInstructions = (
  server: OpenCodeServer.Instance,
  handDirectory: Option.Option<string>,
  hand: ChatHand.Info | undefined,
) => {
  if (Option.isSome(handDirectory) && hand?.isDevice)
    return {
      [handInstructionKey]: `Your file and shell tools run on ${hand.name}, a person’s own computer, in ${handDirectory.value}.\n\n${keepWork}`,
    }
  if (Option.isSome(handDirectory))
    return {
      [handInstructionKey]:
        `Your file and shell tools run ${hand?.isOwnMachine === false ? "on a separate machine, " : ""}in ${handDirectory.value}, the chat folder. ` +
        `Your shell commands have full access to that machine. The file tools work only in the chat folder, not in /tmp.\n\n${movable}`,
    }
  if (!server.hasHandConnections) return {}
  return {
    [handInstructionKey]:
      "This session has no environment, so it has no file or shell tools. The other tools work as usual.",
  }
}

// oxlint-disable-next-line ren/no-comments -- Another machine can keep the chat's folder at the same path.
const isOnBrain = (
  server: OpenCodeServer.Instance,
  sessionId: string,
  directory: string | undefined,
  hand: ChatHand.Info | undefined,
): directory is string => hand?.isOwnMachine !== false && directory === server.directoryOf(sessionId)

const deniedActions = (input: StartBody) => (input.interactive ? [] : ["question"])

const findSession = (client: OpenCodeClient, sessionID: Session.ID) =>
  client.session.get({ sessionID }).pipe(
    Effect.map(Option.some),
    Effect.catchTag("SessionNotFoundError", () => Effect.succeed(Option.none())),
    Effect.orDie,
  )

// oxlint-disable-next-line ren/no-comments -- A chat and all its subagents, also the ones of a subagent.
const treeOf = (server: OpenCodeServer.Instance, sessionId: string): Effect.Effect<ReadonlyArray<Session.ID>> =>
  Stream.paginate(undefined, (cursor: SessionListInput["cursor"]) =>
    server.client.session.list({ parentID: Session.ID.make(sessionId), cursor }).pipe(
      Effect.orDie,
      Effect.map((page) => [page.data, Option.fromNullishOr(page.cursor.next)] as const),
    ),
  ).pipe(
    Stream.runCollect,
    Effect.flatMap((children) => Effect.forEach(children, (child) => treeOf(server, child.id))),
    Effect.map((trees) => [Session.ID.make(sessionId), ...trees.flat()]),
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
  hand: ChatHand.Info | undefined,
) {
  const changes = InstructionEntries.changes(
    yield* client.experimental.session.instructions.entry.list({ sessionID }).pipe(Effect.orDie),
    handInstructions(server, handDirectory, hand),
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

// oxlint-disable-next-line ren/no-comments -- At a pull: a chat with a workspace is told it has file and shell tools only while it has a hand. A restored history can end with OpenCode's system message for an older ren.environment, while a new machine states the current one only in the system prompt: `restate` repeats it in a synthetic message after that history.
const applyHandInstructions = Effect.fnUntraced(function* (
  client: OpenCodeClient,
  server: OpenCodeServer.Instance,
  sessionID: Session.ID,
  hand: ChatHand.Info,
  options: { readonly restate: boolean },
) {
  const location = (yield* server.sessions.get(sessionID).pipe(Effect.orDie)).location
  const handDirectory = location.workspaceID && hand.hasTools ? Option.some(location.directory) : Option.none<string>()
  yield* writeHandInstructions(client, server, sessionID, handDirectory, hand)
  const current = handInstructions(server, handDirectory, hand)[handInstructionKey]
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

// oxlint-disable-next-line ren/no-comments -- A chat with no workspace gets one at the folder Ren gives it on its hand, and a chat whose folder is elsewhere now goes there. It keeps its history. The brain makes only a folder on its own machine: the first call to another hand makes the folder there.
const gainWorkspace = Effect.fnUntraced(function* (
  server: OpenCodeServer.Instance,
  sessionId: StartBody["sessionId"],
  directory: string | undefined,
  hand: ChatHand.Info | undefined,
) {
  if (!directory || !server.hasHandConnections) return Option.none<string>()
  const sessionID = Session.ID.make(sessionId)
  const location = (yield* server.sessions.get(sessionID).pipe(Effect.orDie)).location
  // ast-grep-ignore: no-nullish-comparison -- false means another machine, and undefined a Ren that does not say
  if (location.workspaceID && (hand?.isOwnMachine === undefined || location.directory === directory))
    return Option.some<string>(location.directory)
  if (hand?.isOwnMachine !== false) yield* server.makeDirectory(directory)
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

const restoredRevert = (
  chat: Parameters<Harness.Instance["transcript"]["restore"]>[0]["chat"],
  messages: ReadonlyArray<SessionMessage.Info>,
  options: { readonly isLost: boolean },
): Revert | undefined => {
  if (!chat.revertMessageId) return
  const messageID = SessionMessage.ID.make(chat.revertMessageId)
  const undone = messages.flatMap((message) =>
    message.type === "assistant" && message.id > messageID ? (message.snapshot?.files ?? []) : [],
  )
  const files = chat.revert?.files ?? [...new Set(undone)].map((file) => ({ file, isKept: false }))
  return {
    messageID,
    ...(chat.revert?.snapshot && !options.isLost && { snapshot: Snapshot.ID.make(chat.revert.snapshot) }),
    files: files.map((each) => ({
      file: each.file,
      patch: each.isKept ? "" : VcsPatch.emptyPatch(each.file),
      additions: 0,
      deletions: 0,
      status: "modified",
    })),
  }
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
  hand: ChatHand.Info | undefined,
): Effect.fn.Return<Option.Option<string>, BrainRejectedError> {
  if (Option.isSome(session)) {
    const location = (yield* server.sessions.get(session.value.id).pipe(Effect.orDie)).location
    if (location.workspaceID) return Option.some(location.directory)
    if (!input.directory) return Option.none()
    const gained = yield* gainWorkspace(server, input.sessionId, input.directory, hand)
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
  const hand = yield* ChatHand.pulled(settings, input.sessionId)
  const handDirectory = yield* handDirectoryOf(server, input, session, hand)
  // oxlint-disable-next-line ren/no-comments -- The folder on the brain's own hand exists from the start, so a restore that finds it missing knows its files were lost.
  if (
    isOnBrain(
      server,
      input.sessionId,
      Option.getOrElse(handDirectory, () => directory),
      hand,
    )
  )
    yield* server.makeDirectory(directory)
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
  yield* writeHandInstructions(client, server, sessionID, handDirectory, hand)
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
        ...(input.sender.byAgent && { byAgent: true }),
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
    readonly sources: GitSources.Interface
    readonly beforeResume: Effect.Effect<void>
    readonly turns: CutOffTurns.Options
    readonly confinement: RenPlugin.ConfinementOf
  },
) => Effect.Effect<OpenCodeServer.Instance, Error, Scope.Scope>

export const layerWith = (opener: Opener, machine: { readonly home?: string } = {}) =>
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
      const sync = yield* Effect.serviceOption(Sync.Service)
      const holds = yield* Effect.serviceOption(Holds.Service)
      const turns: CutOffTurns.Options = {
        storage,
        archived: Option.match(settings, {
          onNone: () => Effect.succeed(new Set<string>()),
          onSome: (each) => Effect.map(each.chats, ChatSettings.archived),
        }),
        ...(Option.isSome(holds) && { held: holds.value.stopped }),
      }
      const prepare = HarnessStorage.prepare(
        version,
        Option.match(sync, { onNone: () => Effect.void, onSome: (found) => found.beforeMigration }),
      ).pipe(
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
                  confinement: OpenCodeConfinement.make(settings, machine),
                  sources,
                  beforeResume: Option.match(sync, {
                    onNone: () => Effect.void,
                    onSome: (found) => found.afterMigration,
                  }),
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
                Option.getOrUndefined(holds),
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

export const layerProcess = (database: string, machine: { readonly home: string; readonly workspace: string }) =>
  layerWith(
    (endpoints, refreshKey, connections, config, settings, apps, channels, ren, options) =>
      OpenCodeServer.openProcess(database, config, endpoints, refreshKey, connections, {
        saved: Option.map(settings, (each) => each.saved),
        apps,
        channels,
        ren,
        egress: options.egress,
        sources: options.sources,
        confinement: options.confinement,
        beforeResume: options.beforeResume,
        turns: options.turns,
        directoryOf: (sessionId) => `${machine.workspace}/${sessionId}`,
        makeDirectory: (directory) => Effect.promise(() => mkdir(directory, { recursive: true })),
      }),
    machine,
  )

// oxlint-disable-next-line ren/no-comments -- The state of a chat's machine changes often and changes nothing in OpenCode.
const settingsOf = (chat: PullChat) => ({
  ...Struct.omit(chat, ["hand", "hasHand", "directory"]),
  hand: ChatHand.of(chat),
  // oxlint-disable-next-line ren/no-comments -- Two devices can have the same name and the same folder.
  ...(chat.hand?.canGetKeys === false && { machineId: chat.hand.machineId }),
})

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
  holds?: Holds.Interface,
) {
  const client = server.client
  const fence = admission ?? (yield* Fence.make)
  const eligibility = Option.isSome(settings) ? settings : yield* Effect.serviceOption(ChatSettings.Service)
  const chats = Option.isSome(eligibility) ? eligibility.value.chats : Effect.succeed([])
  const moving = holds?.refusing ?? Effect.succeed(new Set<string>())
  const admit: Harness.Admit = (chat, accept, options = { restoring: false }) =>
    fence.dispatch(
      Effect.gen(function* () {
        const held = yield* moving
        const closed = Option.orElse(yield* fence.closed, () =>
          held.has(chat) ? Option.some(Holds.message) : Option.none(),
        )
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
  const lastApplied: { sharedInputs?: string; chats: Map<string, ReturnType<typeof settingsOf>> } = { chats: new Map() }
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
    const pending = desired.chats.filter((chat) => !Equal.equals(lastApplied.chats.get(chat.id), settingsOf(chat)))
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
          yield* server.end(session.id).pipe(Effect.orDie)
          return false
        }
        const saved = Option.getOrUndefined(SessionSettings.savedOf(session))
        const hand = ChatHand.of(chat)
        const resolved = BrainSettings.resolve(
          desired.layers,
          {
            agent: chat.agent,
            model: Option.fromNullishOr(saved?.model),
            drives: chat.drives,
            hasHand: hand.hasTools,
            hand: chat.hand,
            deviceDrives: chat.deviceDrives,
            canMove: chat.canMove,
          },
          chatModelLookup,
        )
        if (Result.isFailure(resolved)) {
          yield* Effect.logWarning(`Chat ${chat.id} keeps its settings: ${resolved.failure.message}`)
          return false
        }
        yield* gainWorkspace(server, chat.id, hand.directory, hand)
        yield* applyHandInstructions(client, server, session.id, hand, { restate: restate.has(chat.id) })
        restate.delete(chat.id)
        const next = { resolved: resolved.success, interactive: saved?.interactive ?? true }
        yield* Ref.update(pluginChats.latest, (all) => new Map([...all, [chat.id, next]]))
        if (Option.isSome(settings)) yield* settings.value.keep(chat.id, next)
        return true
      }).pipe(
        Effect.tap(() => Effect.sync(() => lastApplied.chats.set(chat.id, settingsOf(chat)))),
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
      stopping: (chat) => server.stoppingAbsent(chat),
      isStopped: (chat) => server.isStopped(chat),
      addNote: (note) =>
        mutations.withPermit(
          Effect.gen(function* () {
            const sessionID = Session.ID.make(note.sessionId)
            const id = SessionMessage.ID.make(note.id)
            if (yield* hasInput(server, sessionID, id)) return
            yield* admit(
              note.sessionId,
              (mode) =>
                server.continuing(sessionID, SessionNote.turnOf(note.note), (mayStart) =>
                  client.session
                    .synthetic({
                      sessionID,
                      id,
                      text: note.text,
                      description: note.description,
                      metadata: { source: SessionNote.source, note: note.note },
                      delivery: "steer",
                      resume: note.continues && mode.resume && mayStart,
                    })
                    .pipe(Effect.orDie),
                ),
              { restoring: false, parksArchived: true },
            )
          }),
        ),
      isWorking: (chat) =>
        Effect.gen(function* () {
          const unfinished = yield* server.unfinished
          const active = yield* server.sessions.active
          return (yield* treeOf(server, chat)).some((id) => active.has(id) || unfinished.has(id))
        }),
      stop: Effect.fn("OpenCodeHarness.stop")(function* (chat) {
        const stopped = (yield* server.isLoaded(chat))
          ? yield* server
              .shells(chat, (shells) =>
                shells.list().pipe(
                  Effect.flatMap((all) =>
                    Effect.forEach(
                      all.filter((shell) => shell.status === "running"),
                      // oxlint-disable-next-line ren/no-comments -- A hand that does not answer cannot stop its commands. Before the files are packed, the hand itself looks for changes.
                      (shell) => shells.stop(shell.id, "killed").pipe(Effect.timeout("10 seconds"), Effect.ignore),
                      { concurrency: 8 },
                    ),
                  ),
                ),
              )
              .pipe(
                Effect.map((shells) => shells.length),
                Effect.orElseSucceed(() => 0),
              )
          : 0
        const active = Effect.gen(function* () {
          const tree = yield* treeOf(server, chat)
          const running = yield* server.sessions.active
          return tree.filter((id) => running.has(id))
        })
        const end = Effect.gen(function* () {
          const running = yield* active
          yield* Effect.forEach(running, (sessionID) => server.end(sessionID).pipe(Effect.ignore), {
            discard: true,
          })
          yield* Effect.forEach(running, (id) => server.sessions.wait(id).pipe(Effect.ignore), { discard: true })
          return (yield* active).length
        })
        yield* end.pipe(Effect.repeat({ until: (left) => left === 0 }))
        yield* server.unload(chat)
        return stopped
      }),
      resume: (chat) => server.resume(chat),
      unload: (chat) => server.unload(chat),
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
      // oxlint-disable-next-line ren/no-comments -- A chat that is here already is one whose restore was cut off: only its first message can be missing. That message has not run, so it runs now, unless a person stopped the chat.
      start: (input) =>
        mutations.withPermit(
          Effect.gen(function* () {
            const sessionID = Session.ID.make(input.sessionId)
            const isHere = Option.isSome(yield* findSession(client, sessionID))
            const initial = input.initialMessage
            yield* server.restoring(sessionID, { isHere }, (mayStart) =>
              Effect.gen(function* () {
                if (!isHere) {
                  yield* start(
                    client,
                    server,
                    settings,
                    {
                      ...Struct.omit(input, ["directory"]),
                      ...(input.directory && { directory: Hand.Directory.make(input.directory) }),
                    },
                    admit,
                    { restoring: true, keepQueued: !mayStart },
                  )
                  return
                }
                if (!initial || (yield* hasInput(server, sessionID, SessionMessage.ID.make(initial.messageId)))) return
                lastApplied.chats.delete(input.sessionId)
                yield* configure({})
                yield* sendInitial(server, { ...initial, sessionId: input.sessionId }, admit, {
                  restoring: true,
                  keepQueued: !mayStart,
                })
              }),
            )
          }),
        ),
      // oxlint-disable-next-line ren/no-comments -- The in-process import keeps the chat's workspace link, so its tools stay on its hand; OpenCode's import route drops it. After a restore that stopped half way, this runs again on a chat that exists, and adds only what is not there yet.
      restore: (data) =>
        mutations.withPermit(
          Effect.gen(function* () {
            const info = OpenCodeRows.session(data.session)
            const messages = (yield* Effect.forEach(data.messages, OpenCodeRows.message)).map(
              OpenCodeRows.interruptUnfinished,
            )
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
            const isOwnHand = isOnBrain(server, data.chat.id, directory, yield* ChatHand.pulled(settings, data.chat.id))
            const isLost =
              isOwnHand &&
              !(yield* Effect.promise(() =>
                stat(directory).then(
                  () => true,
                  () => false,
                ),
              ))
            if (isLost) yield* server.makeDirectory(directory)
            const isImported = Option.isSome(yield* findSession(client, info.id))
            if (!isImported) {
              // oxlint-disable-next-line ren/no-comments -- A subagent works where its parent works now. Ren knows no hand for the subagent itself.
              const location = data.chat.parentId
                ? (yield* server.sessions.get(Session.ID.make(data.chat.parentId))).location
                : Location.Ref.make({
                    directory: directory ? AbsolutePath.make(directory) : info.location.directory,
                    ...(directory && {
                      workspaceID: yield* server.workspaces.create({
                        id: RenWorkspaceDriver.workspaceId(data.chat.id),
                        provider: RenWorkspaceDriver.provider,
                      }),
                    }),
                  })
              yield* server.transfer.import({ data: { info, messages }, location })
            }
            if (data.messages.some((row) => row.type === "system" && row.data.includes(handInstructionKey)))
              restate.add(data.chat.id)
            // oxlint-disable-next-line ren/no-comments -- An opening resolves only the chats OpenCode holds; a chat imported later gets its agent, model and rules here, before any of its turns.
            lastApplied.chats.delete(data.chat.id)
            yield* configure({})
            // oxlint-disable-next-line ren/no-comments -- These prompts already went through preparation. Running the prompt hooks again changes sentAt and can resolve skills and attachments differently.
            yield* Effect.forEach(
              inbox,
              (queued) => server.inbox.admit({ sessionID: info.id, id: queued.id, item: queued.item, wake: false }),
              { discard: true },
            )
            const now = yield* Clock.currentTimeMillis
            const told = isImported
              ? (yield* server.sessions.messages({ sessionID: info.id, order: "asc" })).filter(
                  (message) => message.type === "synthetic",
                )
              : []
            const here = (yield* server.sessions.get(info.id)).location.directory
            yield* Effect.forEach(
              LostJob.unreported([...messages, ...told], yield* client.session.inbox.list({ sessionID: info.id })),
              (job) => {
                const tell = server.sessions.synthetic({ sessionID: info.id, ...LostJob.notice(job), resume: false })
                const kept = VideoJobs.keptOf(job.metadata).pipe(Option.filter((video) => VideoJobs.isOpen(video, now)))
                if (Option.isNone(kept)) return tell
                const old = info.location.directory
                const path = kept.value.path.startsWith(`${old}/`)
                  ? `${here}${kept.value.path.slice(old.length)}`
                  : kept.value.path
                return server
                  .resumeVideo(data.chat.id, { ...kept.value, path }, { isRestoredAgain: isImported })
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
            // oxlint-disable-next-line ren/no-comments -- A revert that was staged, not committed, stays staged. Its files are undone already, and the hand can be away now. Without its snapshot nobody can bring them back.
            const revert = restoredRevert(data.chat, messages, { isLost })
            if (revert) yield* server.keepRevert(info.id, revert)
          }).pipe(
            (restored) =>
              Effect.flatMap(findSession(client, Session.ID.make(data.chat.id)), (found) =>
                server.restoring(data.chat.id, { isHere: Option.isSome(found) }, () => restored),
              ),
            Effect.orDie,
          ),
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
      const stopped = yield* server.stoppedTurns
      const lastEvents = yield* server.lastEvents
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
          seq: lastEvents.get(session.id) ?? 0,
          unfinished: unfinished.has(session.id),
          isStopped: stopped.has(session.id),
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
          interrupt: server.end(session.id).pipe(Effect.orDie, Effect.asVoid),
          ended: client.experimental.session.wait({ sessionID: session.id }).pipe(Effect.orDie, Effect.asVoid),
        }
      })
    }),
  } satisfies Harness.Instance
})
