export * as Harness from "./harness.js"

import type { StartBody } from "@ren/brain-api/brain-api"
import type { BrainRejectedError, SessionNotStartedError, SyncUnavailableError } from "@ren/brain-api/errors"
import type { PullNote } from "@ren/brain-api/ren-api"
import type { FileSystem } from "@ren/schema/file-system"
import type { Form } from "@ren/schema/form"
import type { Models } from "@ren/schema/models"
import type { Permission } from "@ren/schema/permission"
import type { Session } from "@ren/schema/session"
import type { SessionEvent } from "@ren/schema/session/event"
import type { SessionCatalog } from "@ren/schema/session/catalog"
import type { SessionInbox } from "@ren/schema/session/inbox"
import type { SessionInfo } from "@ren/schema/session/info"
import type { SessionMessage } from "@ren/schema/session/message"
import type { SessionModel } from "@ren/schema/session/model"
import type { SessionStatus } from "@ren/schema/session/status"
import type { SessionVcs } from "@ren/schema/session/vcs"
import type { Shell } from "@ren/schema/shell"
import type { Sync } from "@ren/schema/sync"
import { Context, Effect, Exit, Layer, Option, Schema, Scope, type Stream } from "effect"
import { HarnessUsers } from "../harness-users.js"
import type { Reconcile } from "../reconcile.js"
import type { HarnessConfig } from "./config.js"

interface SessionState extends Reconcile.Snapshot {
  readonly id: string
  readonly root: boolean
  readonly progress: string
  readonly background: boolean
  readonly seq: number
  // oxlint-disable-next-line ren/no-comments -- A person stopped the turn that did not end yet.
  readonly isStopped: boolean
  readonly resend: (id: string) => Effect.Effect<void>
  readonly interrupt: Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Returns when no turn of the chat runs. An interrupt returns before its turn has ended.
  readonly ended: Effect.Effect<void>
}

export type Refresh = (endpointId: string) => Effect.Effect<Option.Option<Models.ApiKey>>

export class NotFound extends Schema.TaggedError<NotFound>()("Harness.NotFound", { message: Schema.String }) {}

export class Rejected extends Schema.TaggedError<Rejected>()("Harness.Rejected", { message: Schema.String }) {}

// oxlint-disable-next-line ren/no-comments -- The harness took the change, but it is not on the disk yet. The caller can ask again.
export class Unsaved extends Schema.TaggedError<Unsaved>()("Harness.Unsaved", { message: Schema.String }) {}

export class Conflict extends Schema.TaggedError<Conflict>()("Harness.Conflict", { message: Schema.String }) {}

export interface Admission {
  readonly restoring: boolean
  readonly keepQueued?: boolean
  // oxlint-disable-next-line ren/no-comments -- An archived chat takes the input and starts no turn, instead of refusing it.
  readonly parksArchived?: boolean
}

export type Admit = <A, E>(
  chat: string,
  accept: (options: { readonly resume: boolean }) => Effect.Effect<A, E>,
  options?: Admission,
) => Effect.Effect<A, E | SyncUnavailableError>

interface Submission {
  readonly root?: string
  readonly text: string
  readonly delivery: SessionInbox.Delivery
  readonly agents?: ReadonlyArray<SessionMessage.AgentAttachment> | undefined
  readonly skills?: ReadonlyArray<{ readonly id: string; readonly mention?: SessionMessage.Mention }> | undefined
}

interface Prompt extends Submission {
  readonly id: SessionMessage.ID
  readonly resume?: boolean | undefined
  readonly files?: ReadonlyArray<Session.DriveFile> | undefined
  readonly presentation?: SessionMessage.Presentation | undefined
  readonly sender: Option.Option<Sender>
}

export interface Sender extends SessionMessage.Sender {
  readonly memberId?: string
  readonly name?: string
  readonly byAgent?: boolean
}

interface Command extends Submission {
  readonly name: string
}

export interface Chat {
  readonly events: Stream.Stream<
    SessionEvent.Event | typeof SessionEvent.Connected.Type | typeof SessionEvent.ModelsChanged.Type,
    Error
  >
  readonly active: Effect.Effect<boolean>
  readonly status: Effect.Effect<SessionStatus.Family>
  readonly models: Effect.Effect<ReadonlyArray<SessionModel.Info>>
  readonly get: (sessionId: Session.ID) => Effect.Effect<SessionInfo.Info, NotFound>
  readonly children: (sessionId: Session.ID) => Effect.Effect<ReadonlyArray<SessionInfo.Info>, NotFound>
  readonly messages: (
    sessionId: Session.ID,
    page: { readonly limit?: number; readonly cursor?: string },
  ) => Effect.Effect<SessionMessage.Page, NotFound | Rejected>
  readonly message: (
    sessionId: Session.ID,
    messageId: SessionMessage.ID,
  ) => Effect.Effect<SessionMessage.Info, NotFound>
  readonly inbox: (sessionId: Session.ID) => Effect.Effect<ReadonlyArray<SessionInbox.Info>, NotFound>
  readonly permissions: (sessionId: Session.ID) => Effect.Effect<ReadonlyArray<Permission.Request>, NotFound>
  readonly forms: (sessionId: Session.ID) => Effect.Effect<ReadonlyArray<Form.Info>, NotFound>
  readonly prompt: (
    sessionId: Session.ID,
    prompt: Prompt,
  ) => Effect.Effect<void, NotFound | Conflict | Rejected | SyncUnavailableError>
  readonly compact: (
    sessionId: Session.ID,
    id: SessionMessage.ID,
  ) => Effect.Effect<SessionInbox.Compaction, NotFound | Conflict>
  // oxlint-disable-next-line ren/no-comments -- False when the turn that a person stopped still runs.
  readonly interrupt: (sessionId: Session.ID, options: { readonly resume: boolean }) => Effect.Effect<boolean, NotFound>
  readonly background: (sessionId: Session.ID) => Effect.Effect<void, NotFound>
  readonly rename: (sessionId: Session.ID, title: string) => Effect.Effect<void, NotFound>
  readonly revert: {
    readonly stage: (
      sessionId: Session.ID,
      messageId: SessionMessage.ID,
      options: { readonly undoesAll: boolean },
    ) => Effect.Effect<SessionInfo.Revert, NotFound | Conflict>
    readonly clear: (sessionId: Session.ID) => Effect.Effect<void, NotFound | Conflict>
    readonly commit: (sessionId: Session.ID) => Effect.Effect<void, NotFound | Conflict>
  }
  readonly cancelInbox: (sessionId: Session.ID, inboxId: SessionMessage.ID) => Effect.Effect<void, NotFound | Conflict>
  readonly updateInbox: (
    sessionId: Session.ID,
    inboxId: SessionMessage.ID,
    delivery: SessionInbox.Delivery,
  ) => Effect.Effect<void, NotFound | Conflict>
  readonly command: (
    sessionId: Session.ID,
    command: Command,
  ) => Effect.Effect<void, NotFound | Rejected | SyncUnavailableError>
  readonly agents: (sessionId: Session.ID) => Effect.Effect<ReadonlyArray<SessionCatalog.Agent>, NotFound>
  readonly skills: (sessionId: Session.ID) => Effect.Effect<ReadonlyArray<SessionCatalog.Skill>, NotFound>
  readonly commands: (sessionId: Session.ID) => Effect.Effect<ReadonlyArray<SessionCatalog.Command>, NotFound>
  readonly files: (
    sessionId: Session.ID,
    search: { readonly query: string; readonly type?: FileSystem.EntryType; readonly limit?: number },
  ) => Effect.Effect<ReadonlyArray<FileSystem.Entry>, NotFound>
  readonly listFiles: (
    sessionId: Session.ID,
    path: string | undefined,
  ) => Effect.Effect<FileSystem.Page, NotFound | Rejected>
  readonly readFile: (sessionId: Session.ID, path: string) => Effect.Effect<FileSystem.Content, NotFound | Rejected>
  readonly vcs: (sessionId: Session.ID, path: string | undefined) => Effect.Effect<SessionVcs.Info, NotFound | Rejected>
  readonly vcsProjects: (sessionId: Session.ID) => Effect.Effect<ReadonlyArray<SessionVcs.Project>, NotFound | Rejected>
  readonly vcsDiff: (
    sessionId: Session.ID,
    options: { readonly mode: SessionVcs.Mode; readonly context?: number; readonly path?: string },
  ) => Effect.Effect<ReadonlyArray<SessionInfo.FileDiff>, NotFound | Rejected>
  readonly replyPermission: (
    sessionId: Session.ID,
    requestId: Permission.RequestID,
    reply: Permission.Reply,
    message?: string,
  ) => Effect.Effect<void, NotFound>
  readonly replyForm: (
    sessionId: Session.ID,
    formId: Form.ID,
    answer: Form.Answer,
  ) => Effect.Effect<void, NotFound | Conflict | Rejected | Unsaved>
  readonly cancelForm: (sessionId: Session.ID, formId: Form.ID) => Effect.Effect<void, NotFound | Conflict>
  readonly shells: (sessionId: Session.ID) => Effect.Effect<ReadonlyArray<Shell.Info>, NotFound>
  readonly createShell: (
    sessionId: Session.ID,
    input: { readonly command: string; readonly timeout?: number | undefined },
  ) => Effect.Effect<Shell.Info, NotFound | Rejected>
  readonly shell: (sessionId: Session.ID, shellId: Shell.ID) => Effect.Effect<Shell.Info, NotFound>
  readonly shellOutput: (
    sessionId: Session.ID,
    shellId: Shell.ID,
    page: { readonly cursor?: number; readonly limit?: number },
  ) => Effect.Effect<Shell.Output, NotFound>
  readonly removeShell: (sessionId: Session.ID, shellId: Shell.ID) => Effect.Effect<void, NotFound>
}

// oxlint-disable-next-line ren/no-comments -- What brain core needs from a harness to bring a chat back from Ren (piece E). Rows are the harness's own; only its adapter reads them.
interface Transcript {
  readonly has: (chat: Session.ID) => Effect.Effect<boolean>
  readonly start: (
    input: Omit<Session.StartInput, "hand"> & { readonly directory?: string },
  ) => Effect.Effect<void, BrainRejectedError | SyncUnavailableError>
  readonly restore: (data: {
    readonly chat: Sync.RestoredChat
    readonly session: Sync.OpenCodeSessionRow
    readonly messages: ReadonlyArray<Sync.OpenCodeMessageRow>
  }) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Adds a note of Ren once: the harness looks for its id among the messages and the queued ones first. A note that continues a turn starts none when a person stopped the chat or wrote again after that turn.
  readonly addNote: (note: PullNote) => Effect.Effect<void, SyncUnavailableError>
  // oxlint-disable-next-line ren/no-comments -- A person stops a chat that is not here yet. It must come before the restore, which then starts no turn, also when another process ends the restore.
  readonly stopping: (chat: Session.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Whether a person stopped the chat and wrote nothing since. A note then starts no turn.
  readonly isStopped: (chat: Session.ID) => Effect.Effect<boolean>
  readonly isWorking: (chat: Session.ID) => Effect.Effect<boolean>
  // oxlint-disable-next-line ren/no-comments -- Ends every turn and every command of a chat and its subagents, and answers when no turn runs. It gives the number of commands.
  readonly stop: (chat: Session.ID) => Effect.Effect<number>
  // oxlint-disable-next-line ren/no-comments -- Continues a stopped chat from its history. It does not wait for the turn.
  readonly resume: (chat: Session.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Ends the MCP servers that apps run on the chat’s hand. The next use starts them again.
  readonly unload: (chat: Session.ID) => Effect.Effect<void>
  readonly drop: (chat: Session.ID) => Effect.Effect<void>
  readonly removeFolder: (chat: Session.ID) => Effect.Effect<void>
}

export interface Instance {
  readonly chat: Chat
  readonly transcript: Transcript
  readonly fetch: (request: Request) => Promise<Response>
  readonly configure: (update: HarnessConfig.Update) => Effect.Effect<void>
  readonly configuration: Effect.Effect<ReadonlyArray<HarnessConfig.Observation>>
  readonly refreshModels: Effect.Effect<void>
  readonly start: (input: StartBody) => Effect.Effect<Session.Started, BrainRejectedError | SyncUnavailableError>
  readonly send: (
    input: Session.SendInput,
  ) => Effect.Effect<Session.Accepted, BrainRejectedError | SessionNotStartedError | SyncUnavailableError>
  readonly setModel: (
    sessionId: string,
    model: Option.Option<Session.Model>,
  ) => Effect.Effect<void, BrainRejectedError | SessionNotStartedError | SyncUnavailableError>
  readonly sessions: Effect.Effect<ReadonlyArray<SessionState>>
  readonly needsRecovery: boolean
  // oxlint-disable-next-line ren/no-comments -- Starts the turns that were cut off again, each at most 10 times. It does not wait for them.
  readonly continueTurns: Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- One element for each change of a chat that the harness stored.
  readonly changes: Stream.Stream<unknown>
  readonly onTurn: (hooks: {
    readonly started: (sessionId: string) => Effect.Effect<void>
    readonly ended: (sessionId: string) => Effect.Effect<void>
  }) => Effect.Effect<void>
}

export interface Interface {
  readonly get: Effect.Effect<Instance, never, Scope.Scope>
  readonly getIfOpen: Effect.Effect<Option.Option<Instance>, never, Scope.Scope>
  readonly state: Effect.Effect<{ readonly isOpen: boolean; readonly holders: number }>
  readonly close: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/Harness") {}

export const layer = (open: Effect.Effect<Instance, Error, Scope.Scope>) => {
  const users = HarnessUsers.make(
    Effect.gen(function* () {
      const scope = yield* Scope.make()
      const instance = yield* open.pipe(
        Scope.provide(scope),
        Effect.onError(() => Scope.close(scope, Exit.void)),
      )
      return { instance, scope }
    }),
    (opened) => Scope.close(opened.scope, Exit.void),
  )
  return Layer.succeed(
    Service,
    Service.of({
      get: users.acquire.pipe(
        Effect.map((opened) => opened.instance),
        Effect.orDie,
      ),
      getIfOpen: users.acquireIfOpen.pipe(Effect.map(Option.map((opened) => opened.instance)), Effect.orDie),
      state: Effect.sync(() => ({ isOpen: users.state().open, holders: users.state().count })),
      close: users.close,
    }),
  )
}
