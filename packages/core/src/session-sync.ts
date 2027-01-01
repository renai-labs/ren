export * as SessionSync from "./session-sync.js"

import { ForbiddenError, StaleUploadError } from "@ren/brain-api/errors"
import type { CallingBrain } from "@ren/brain-api/ren-api"
import { Sync } from "@ren/schema/sync"
import { Database } from "@ren/db/database"
import { Session } from "@ren/schema/session"
import { and, asc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm"
import { Clock, Context, Effect, Layer, Option, Schema } from "effect"
import { WorkflowEngine } from "effect/workflow"
import { DeviceWaits } from "./device-waits.js"
import { OpenCodeStore } from "./session/opencode-store.js"
import { SessionNotes } from "./session-notes.js"
import { TurnEnd } from "./turn-end.js"

export { ForbiddenError, StaleUploadError } from "@ren/brain-api/errors"

export type Caller = CallingBrain["Service"]

export type Cursor = OpenCodeStore.Cursor

export interface Page {
  readonly messages: ReadonlyArray<Sync.OpenCodeMessageRow>
  readonly next: Cursor | null
}

export interface StartUpload {
  readonly harness: Session.Harness
  readonly parentId: Session.ID | null
  readonly base?: Sync.Base
}

export interface Interface {
  readonly checkpoints: (caller: Caller) => Effect.Effect<ReadonlyArray<Sync.Checkpoint>>
  readonly startUpload: (
    caller: Caller,
    sessionId: Session.ID,
    input: StartUpload,
  ) => Effect.Effect<number, ForbiddenError | StaleUploadError>
  readonly uploadMessages: (
    caller: Caller,
    sessionId: Session.ID,
    upload: number,
    messages: ReadonlyArray<Sync.OpenCodeMessageRow>,
  ) => Effect.Effect<void, ForbiddenError | StaleUploadError>
  readonly commit: (
    caller: Caller,
    sessionId: Session.ID,
    upload: number,
    input: {
      readonly session: Sync.OpenCodeSessionRow
      readonly seq: number
      readonly ids?: ReadonlyArray<string>
      readonly deletedIds?: ReadonlyArray<string>
      readonly inbox?: ReadonlyArray<Sync.OpenCodeInboxRow>
      readonly revertMessageId?: string | null
      readonly revert?: Sync.StagedRevert
      readonly isAnnounced?: boolean
    },
  ) => Effect.Effect<void, ForbiddenError | StaleUploadError>
  readonly restore: <E = never>(
    caller: Caller,
    sessionId: Session.ID,
    directoryOf?: (chat: Session.ID) => Effect.Effect<Option.Option<string>, E>,
  ) => Effect.Effect<ReadonlyArray<Sync.RestoredChat>, ForbiddenError | E>
  readonly messages: (
    caller: Caller,
    sessionId: Session.ID,
    input: { readonly after?: Cursor | undefined; readonly limit: number },
  ) => Effect.Effect<Page, ForbiddenError>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/SessionSync") {}

const forbidden = new ForbiddenError({ message: "The session is not on the brain of the brain token" })

// oxlint-disable-next-line ren/no-comments -- Half the body limit: the reply carries each row's JSON text inside JSON, so escapes make it larger than the rows.
const restorePageBytes = Sync.maxBodyBytes / 2

const stale = new StaleUploadError({ message: "The upload is not the current open upload of the session" })

const inScope = (caller: Caller) =>
  and(
    eq(Database.Schema.agent_session.brain_id, caller.brainId),
    eq(Database.Schema.agent_session.organization_id, caller.organizationId),
  )

// oxlint-disable-next-line ren/no-comments -- Caller authentication precedes this transaction. Hold the generation's row until the write commits, so retirement cannot race a late old-generation upload. A machine that Ren is replacing is retired already: a turn that its brain saves then would start again on the next one. The brain's row is locked first, in the order of every write of a machine.
const lockGeneration = Effect.fnUntraced(function* (transaction: Database.Transaction, caller: Caller) {
  const current = yield* transaction
    .select({ id: Database.Schema.brain.id })
    .from(Database.Schema.brain)
    .innerJoin(Database.Schema.machine, eq(Database.Schema.machine.id, Database.Schema.brain.machine_id))
    .where(
      and(
        eq(Database.Schema.brain.id, caller.brainId),
        eq(Database.Schema.brain.organization_id, caller.organizationId),
        eq(Database.Schema.machine.generation, caller.generation),
        ne(Database.Schema.machine.phase, "replacing"),
      ),
    )
    .for("share")
  if (current.length === 0) return yield* forbidden
})

// oxlint-disable-next-line ren/no-comments -- One transaction for each chat that has a higher number, so this never holds two chats while a restore takes a tree.
export const recordHeld = Effect.fn("SessionSync.recordHeld")(function* (
  database: Database.Interface,
  caller: Caller,
  sessions: ReadonlyArray<{ readonly id: Session.ID; readonly seq: number }>,
) {
  if (sessions.length === 0) return
  const chats = Database.Schema.agent_session
  const ids = sessions.map((session) => session.id)
  const known = yield* database.db
    .select({ id: chats.id, held: sql<number>`coalesce(${chats.held_seq}, -1)`.mapWith(Number) })
    .from(chats)
    .where(and(inScope(caller), inArray(chats.id, ids)))
    .pipe(Effect.orDie)
  const held = new Map(known.map((chat) => [chat.id, chat.held]))
  yield* Effect.forEach(
    sessions.filter((session) => session.seq > (held.get(session.id) ?? Number.POSITIVE_INFINITY)),
    (session) =>
      database.transaction((transaction) =>
        Effect.gen(function* () {
          yield* lockGeneration(transaction, caller)
          yield* transaction
            .update(chats)
            .set({ held_seq: session.seq })
            .where(
              and(
                eq(chats.id, session.id),
                inScope(caller),
                or(isNull(chats.held_seq), lt(chats.held_seq, session.seq)),
              ),
            )
        }),
      ),
    { discard: true },
  )
})

const lock = Effect.fnUntraced(function* (transaction: Database.Transaction, caller: Caller, sessionId: Session.ID) {
  yield* lockGeneration(transaction, caller)
  const row = (yield* transaction
    .select()
    .from(Database.Schema.agent_session)
    .where(and(eq(Database.Schema.agent_session.id, sessionId), inScope(caller)))
    .for("update")).at(0)
  if (!row) return yield* forbidden
  return row
})

const open = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  caller: Caller,
  sessionId: Session.ID,
  upload: number,
) {
  const row = yield* lock(transaction, caller, sessionId)
  if (row.sync_upload !== upload || !row.sync_upload_open) return yield* stale
  return row
})

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const engine = yield* WorkflowEngine.WorkflowEngine

    return Service.of({
      checkpoints: Effect.fn("SessionSync.checkpoints")(function* (caller: Caller) {
        return yield* database.transaction((transaction) =>
          transaction
            .select({
              id: Database.Schema.agent_session.id,
              syncSeq: Database.Schema.agent_session.sync_seq,
              timeSuspended: OpenCodeStore.state.timeSuspended,
              savedUpload: Database.Schema.agent_session.saved_upload,
            })
            .from(Database.Schema.agent_session)
            .leftJoin(OpenCodeStore.chat, OpenCodeStore.join)
            .where(inScope(caller))
            .orderBy(asc(Database.Schema.agent_session.created_at), asc(Database.Schema.agent_session.id)),
        )
      }),
      startUpload: Effect.fn("SessionSync.startUpload")(function* (
        caller: Caller,
        sessionId: Session.ID,
        input: StartUpload,
      ) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            yield* lockGeneration(transaction, caller)
            const existing = yield* transaction
              .select({ id: Database.Schema.agent_session.id })
              .from(Database.Schema.agent_session)
              .where(eq(Database.Schema.agent_session.id, sessionId))
              .for("update")
            if (existing.length === 0) {
              if (!input.parentId) return yield* forbidden
              const parent = (yield* transaction
                .select()
                .from(Database.Schema.agent_session)
                .where(and(eq(Database.Schema.agent_session.id, input.parentId), inScope(caller)))).at(0)
              if (!parent) return yield* forbidden
              yield* transaction
                .insert(Database.Schema.agent_session)
                .values({
                  id: sessionId,
                  organization_id: parent.organization_id,
                  space_id: parent.space_id,
                  created_by: parent.created_by,
                  origin: parent.origin,
                  parent_id: parent.id,
                  root_id: parent.root_id,
                  brain_id: parent.brain_id,
                  harness: input.harness,
                })
                .onConflictDoNothing()
            }
            const opened = (yield* transaction
              .update(Database.Schema.agent_session)
              .set({ sync_upload: sql`${Database.Schema.agent_session.sync_upload} + 1`, sync_upload_open: true })
              .where(and(eq(Database.Schema.agent_session.id, sessionId), inScope(caller)))
              .returning({
                upload: Database.Schema.agent_session.sync_upload,
                syncSeq: Database.Schema.agent_session.sync_seq,
                savedUpload: Database.Schema.agent_session.saved_upload,
              })).at(0)
            if (!opened) return yield* forbidden
            // oxlint-disable-next-line ren/no-comments -- Batches write into the saved chat, so a brain whose copy is old must stop here. The refusal also takes the new number back, so an upload that is open stays the current one.
            if (input.base && Sync.isBehind(input.base, opened)) return yield* stale
            return opened.upload
          }),
        )
      }),
      uploadMessages: Effect.fn("SessionSync.uploadMessages")(function* (
        caller: Caller,
        sessionId: Session.ID,
        upload: number,
        messages: ReadonlyArray<Sync.OpenCodeMessageRow>,
      ) {
        yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            yield* open(transaction, caller, sessionId, upload)
            if (messages.some((message) => message.session_id !== sessionId)) return yield* forbidden
            yield* OpenCodeStore.writeMessages(transaction, messages)
          }),
        )
      }),
      commit: Effect.fn("SessionSync.commit")(function* (
        caller: Caller,
        sessionId: Session.ID,
        upload: number,
        input: {
          readonly session: Sync.OpenCodeSessionRow
          readonly seq: number
          readonly ids?: ReadonlyArray<string>
          readonly deletedIds?: ReadonlyArray<string>
          readonly inbox?: ReadonlyArray<Sync.OpenCodeInboxRow>
          readonly revertMessageId?: string | null
          readonly revert?: Sync.StagedRevert
          readonly harnessVersion?: string
          readonly isAnnounced?: boolean
        },
      ) {
        const owed = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const row = yield* open(transaction, caller, sessionId, upload)
            if (input.session.id !== sessionId) return yield* forbidden
            // oxlint-disable-next-line ren/no-comments -- A brain whose disk is older than Ren's copy does not know the newer messages, so its list must not remove them.
            if (input.seq < (row.sync_seq ?? 0)) return yield* stale
            const owed = yield* TurnEnd.record(transaction, row, input.session).pipe(
              Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
            )
            yield* OpenCodeStore.writeSession(transaction, input.session)
            if (input.deletedIds) yield* OpenCodeStore.removeMessages(transaction, sessionId, input.deletedIds)
            else if (input.ids) yield* OpenCodeStore.keepMessages(transaction, sessionId, input.ids)
            if (input.inbox) {
              if (input.inbox.some((row) => row.session_id !== sessionId)) return yield* forbidden
              yield* OpenCodeStore.keepInbox(transaction, sessionId, input.inbox)
            }
            yield* SessionNotes.acknowledge(transaction, sessionId)
            yield* DeviceWaits.mark(transaction, sessionId)
            const reset = yield* OpenCodeStore.filesResetAt(transaction, sessionId)
            yield* transaction
              .update(Database.Schema.agent_session)
              .set({
                sync_seq: input.seq,
                saved_upload: input.isAnnounced ? upload : null,
                saved_at: new Date(yield* Clock.currentTimeMillis),
                sync_upload_open: false,
                ...Option.match(reset, { onNone: () => ({}), onSome: (at) => ({ files_reset_at: at }) }),
                ...(input.harnessVersion && { harness_version: input.harnessVersion }),
                // ast-grep-ignore: no-nullish-comparison, -- null clears the revert; undefined is a brain that does not send it
                ...(input.revertMessageId !== undefined && { revert_message_id: input.revertMessageId }),
                staged_revert: input.revert
                  ? {
                      snapshot: input.revert.snapshot,
                      files: input.revert.files,
                      updatedAt: input.session.time_updated,
                    }
                  : null,
              })
              .where(eq(Database.Schema.agent_session.id, sessionId))
            return owed
          }),
        )
        // oxlint-disable-next-line ren/no-comments -- The runs are stored. A server sees them only after the transaction, so this wakes it instead of waiting for its next look.
        yield* Effect.all(owed, { discard: true }).pipe(
          Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
          Effect.catchCause((cause) =>
            Effect.logWarning("The end of a turn waits for the next look at the runs", cause),
          ),
        )
      }),
      restore: Effect.fn("SessionSync.restore")(function* <E>(
        caller: Caller,
        sessionId: Session.ID,
        directoryOf: (chat: Session.ID) => Effect.Effect<Option.Option<string>, E> = () => Effect.succeedNone,
      ) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const chat = yield* lock(transaction, caller, sessionId)
            const tree = yield* transaction
              .update(Database.Schema.agent_session)
              .set({ sync_seq: null, sync_upload_open: false, held_seq: null })
              .where(and(eq(Database.Schema.agent_session.root_id, chat.root_id), inScope(caller)))
              .returning({
                id: Database.Schema.agent_session.id,
                parentId: Database.Schema.agent_session.parent_id,
                harness: Database.Schema.agent_session.harness,
                harnessVersion: Database.Schema.agent_session.harness_version,
                revertMessageId: Database.Schema.agent_session.revert_message_id,
                stagedRevert: Database.Schema.agent_session.staged_revert,
                savedUpload: Database.Schema.agent_session.saved_upload,
                startInput: Database.Schema.agent_session.start_input,
                createdAt: Database.Schema.agent_session.created_at,
              })
            const parents = new Map(tree.map((chat) => [chat.id, chat.parentId]))
            const depth = (id: Session.ID | null): number => (id ? depth(parents.get(id) ?? null) + 1 : 0)
            const queued = yield* OpenCodeStore.inbox(
              transaction,
              tree.map((chat) => chat.id),
            )
            const rows = new Map(
              (yield* OpenCodeStore.sessions(
                transaction,
                tree.map((chat) => chat.id),
              )).map((row) => [row.id, row]),
            )
            return yield* Effect.forEach(
              tree.toSorted(
                (left, right) =>
                  depth(left.id) - depth(right.id) ||
                  left.createdAt.getTime() - right.createdAt.getTime() ||
                  (left.id < right.id ? -1 : 1),
              ),
              (chat) =>
                Effect.gen(function* () {
                  const session = rows.get(chat.id) ?? null
                  const restored = {
                    id: chat.id,
                    harness: chat.harness,
                    harnessVersion: chat.harnessVersion,
                    parentId: chat.parentId,
                    revertMessageId: chat.revertMessageId,
                    ...(chat.stagedRevert &&
                      chat.stagedRevert.updatedAt === session?.time_updated && {
                        revert: { snapshot: chat.stagedRevert.snapshot, files: chat.stagedRevert.files },
                      }),
                    savedUpload: chat.savedUpload,
                    session,
                    inbox: queued.filter((row) => row.session_id === chat.id),
                  }
                  // oxlint-disable-next-line ren/no-comments -- A top chat gets its folder on the hand its brain applied, also when it had none before: it then gets a workspace there. A subagent's chat uses its parent's.
                  const directory = chat.parentId ? Option.none<string>() : yield* directoryOf(chat.id)
                  const located = Option.match(directory, {
                    onNone: () => restored,
                    onSome: (found) => ({ ...restored, directory: found }),
                  })
                  if (session || !chat.startInput) return located satisfies Sync.RestoredChat
                  const start = yield* Schema.decodeUnknownEffect(Session.StartInput)(chat.startInput).pipe(
                    Effect.orDie,
                  )
                  return { ...located, start } satisfies Sync.RestoredChat
                }),
            )
          }),
        )
      }),
      messages: Effect.fn("SessionSync.messages")(function* (
        caller: Caller,
        sessionId: Session.ID,
        input: { readonly after?: Cursor | undefined; readonly limit: number },
      ) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const visible = yield* transaction
              .select({ id: Database.Schema.agent_session.id })
              .from(Database.Schema.agent_session)
              .where(and(eq(Database.Schema.agent_session.id, sessionId), inScope(caller)))
            if (visible.length === 0) return yield* forbidden
            const page = yield* OpenCodeStore.messages(transaction, sessionId, {
              after: input.after,
              limit: input.limit,
              maxBytes: restorePageBytes,
            })
            const last = page.rows.at(-1)
            return { messages: page.rows, next: last && page.hasMore ? { seq: last.seq, id: last.id } : null }
          }),
        )
      }),
    })
  }),
)
