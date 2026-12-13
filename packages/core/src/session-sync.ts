export * as SessionSync from "./session-sync.js"

import { ForbiddenError, StaleUploadError } from "@ren/host-api/errors"
import type { CurrentHost } from "@ren/host-api/ren-host-api"
import { Sync } from "@ren/schema/sync"
import { Database } from "@ren/db/database"
import { Session } from "@ren/schema/session"
import { and, asc, eq, sql } from "drizzle-orm"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { OpenCodeStore } from "./session/opencode-store.js"

export { ForbiddenError, StaleUploadError } from "@ren/host-api/errors"

export type Host = CurrentHost["Service"]

export type Cursor = OpenCodeStore.Cursor

export interface Checkpoint {
  readonly id: Session.ID
  readonly syncSeq: number | null
  readonly timeSuspended: number | null
}

export type Page = Sync.MessagePage

export interface Interface {
  readonly checkpoints: (host: Host) => Effect.Effect<ReadonlyArray<Checkpoint>>
  readonly startUpload: (
    host: Host,
    sessionId: Session.ID,
    input: { readonly harness: Session.Harness; readonly parentId: Session.ID | null },
  ) => Effect.Effect<number, ForbiddenError>
  readonly uploadMessages: (
    host: Host,
    sessionId: Session.ID,
    upload: number,
    messages: ReadonlyArray<Sync.OpenCodeMessageRow>,
  ) => Effect.Effect<void, ForbiddenError | StaleUploadError>
  readonly commit: (
    host: Host,
    sessionId: Session.ID,
    upload: number,
    input: {
      readonly session: Sync.OpenCodeSessionRow
      readonly seq: number
      readonly ids: ReadonlyArray<string>
      readonly inbox?: ReadonlyArray<Sync.OpenCodeInboxRow>
      readonly revertMessageId?: string | null
    },
  ) => Effect.Effect<void, ForbiddenError | StaleUploadError>
  readonly restore: (
    host: Host,
    sessionId: Session.ID,
    directoryOf?: (chat: Session.ID) => Effect.Effect<Option.Option<string>, ForbiddenError>,
  ) => Effect.Effect<ReadonlyArray<Sync.RestoredChat>, ForbiddenError>
  readonly messages: (
    host: Host,
    sessionId: Session.ID,
    input: { readonly after?: Cursor | undefined; readonly limit: number },
  ) => Effect.Effect<Page, ForbiddenError>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/SessionSync") {}

const forbidden = new ForbiddenError({ message: "The session is not on the brain of the host token" })

// oxlint-disable-next-line ren/no-comments -- Half the body limit: the reply carries each row's JSON text inside JSON, so escapes make it larger than the rows.
const restorePageBytes = Sync.maxBodyBytes / 2

const stale = new StaleUploadError({ message: "The upload is not the current open upload of the session" })

const inScope = (host: Host) =>
  and(
    eq(Database.Schema.agent_session.brain_id, host.brainId),
    eq(Database.Schema.agent_session.organization_id, host.organizationId),
  )

// oxlint-disable-next-line ren/no-comments -- Host authentication precedes this transaction. Hold the generation's row until the write commits, so retirement cannot race a late old-generation upload.
const lockGeneration = Effect.fnUntraced(function* (transaction: Database.Transaction, host: Host) {
  const current = yield* transaction
    .select({ id: Database.Schema.brain.id })
    .from(Database.Schema.brain)
    .where(
      and(
        eq(Database.Schema.brain.id, host.brainId),
        eq(Database.Schema.brain.organization_id, host.organizationId),
        eq(Database.Schema.brain.generation, host.generation),
      ),
    )
    .for("share")
  if (current.length === 0) return yield* forbidden
})

const lock = Effect.fnUntraced(function* (transaction: Database.Transaction, host: Host, sessionId: Session.ID) {
  yield* lockGeneration(transaction, host)
  const row = (yield* transaction
    .select()
    .from(Database.Schema.agent_session)
    .where(and(eq(Database.Schema.agent_session.id, sessionId), inScope(host)))
    .for("update")).at(0)
  if (!row) return yield* forbidden
  return row
})

const open = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  host: Host,
  sessionId: Session.ID,
  upload: number,
) {
  const row = yield* lock(transaction, host, sessionId)
  if (row.sync_upload !== upload || !row.sync_upload_open) return yield* stale
})

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service

    return Service.of({
      checkpoints: Effect.fn("SessionSync.checkpoints")(function* (host: Host) {
        return yield* database.transaction((transaction) =>
          transaction
            .select({
              id: Database.Schema.agent_session.id,
              syncSeq: Database.Schema.agent_session.sync_seq,
              timeSuspended: OpenCodeStore.state.timeSuspended,
            })
            .from(Database.Schema.agent_session)
            .leftJoin(OpenCodeStore.chat, OpenCodeStore.join)
            .where(inScope(host))
            .orderBy(asc(Database.Schema.agent_session.created_at), asc(Database.Schema.agent_session.id)),
        )
      }),
      startUpload: Effect.fn("SessionSync.startUpload")(function* (
        host: Host,
        sessionId: Session.ID,
        input: { readonly harness: Session.Harness; readonly parentId: Session.ID | null },
      ) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            yield* lockGeneration(transaction, host)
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
                .where(and(eq(Database.Schema.agent_session.id, input.parentId), inScope(host)))).at(0)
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
              .where(and(eq(Database.Schema.agent_session.id, sessionId), inScope(host)))
              .returning({ upload: Database.Schema.agent_session.sync_upload })).at(0)
            if (!opened) return yield* forbidden
            return opened.upload
          }),
        )
      }),
      uploadMessages: Effect.fn("SessionSync.uploadMessages")(function* (
        host: Host,
        sessionId: Session.ID,
        upload: number,
        messages: ReadonlyArray<Sync.OpenCodeMessageRow>,
      ) {
        yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            yield* open(transaction, host, sessionId, upload)
            if (messages.some((message) => message.session_id !== sessionId)) return yield* forbidden
            yield* OpenCodeStore.writeMessages(transaction, messages)
          }),
        )
      }),
      commit: Effect.fn("SessionSync.commit")(function* (
        host: Host,
        sessionId: Session.ID,
        upload: number,
        input: {
          readonly session: Sync.OpenCodeSessionRow
          readonly seq: number
          readonly ids: ReadonlyArray<string>
          readonly inbox?: ReadonlyArray<Sync.OpenCodeInboxRow>
          readonly revertMessageId?: string | null
          readonly harnessVersion?: string
        },
      ) {
        yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            yield* open(transaction, host, sessionId, upload)
            if (input.session.id !== sessionId) return yield* forbidden
            yield* OpenCodeStore.writeSession(transaction, input.session)
            yield* OpenCodeStore.keepMessages(transaction, sessionId, input.ids)
            if (input.inbox) {
              if (input.inbox.some((row) => row.session_id !== sessionId)) return yield* forbidden
              yield* OpenCodeStore.keepInbox(transaction, sessionId, input.inbox)
            }
            const reset = yield* OpenCodeStore.filesResetAt(transaction, sessionId)
            yield* transaction
              .update(Database.Schema.agent_session)
              .set({
                sync_seq: input.seq,
                sync_upload_open: false,
                ...Option.match(reset, { onNone: () => ({}), onSome: (at) => ({ files_reset_at: at }) }),
                ...(input.harnessVersion && { harness_version: input.harnessVersion }),
                // ast-grep-ignore: no-nullish-comparison, -- null clears the revert; undefined is a brain that does not send it
                ...(input.revertMessageId !== undefined && { revert_message_id: input.revertMessageId }),
              })
              .where(eq(Database.Schema.agent_session.id, sessionId))
          }),
        )
      }),
      restore: Effect.fn("SessionSync.restore")(function* (
        host: Host,
        sessionId: Session.ID,
        directoryOf: (chat: Session.ID) => Effect.Effect<Option.Option<string>, ForbiddenError> = () =>
          Effect.succeedNone,
      ) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const chat = yield* lock(transaction, host, sessionId)
            const tree = yield* transaction
              .update(Database.Schema.agent_session)
              .set({ sync_seq: null, sync_upload_open: false })
              .where(and(eq(Database.Schema.agent_session.root_id, chat.root_id), inScope(host)))
              .returning({
                id: Database.Schema.agent_session.id,
                parentId: Database.Schema.agent_session.parent_id,
                harness: Database.Schema.agent_session.harness,
                harnessVersion: Database.Schema.agent_session.harness_version,
                revertMessageId: Database.Schema.agent_session.revert_message_id,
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
            // oxlint-disable-next-line ren/no-comments -- A top chat's folder is a read of the pool, not of this transaction, so the folders of a tree's top chats are found at once instead of one after another.
            const directories = new Map(
              yield* Effect.forEach(
                tree.filter((chat) => !chat.parentId),
                (chat) => directoryOf(chat.id).pipe(Effect.map((directory) => [chat.id, directory] as const)),
                { concurrency: 4 },
              ),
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
                    session,
                    inbox: queued.filter((row) => row.session_id === chat.id),
                  }
                  // oxlint-disable-next-line ren/no-comments -- A top chat gets its folder on the hand its brain applied, also when it had none before: it then gets a workspace there. A subagent's chat uses its parent's.
                  const directory = chat.parentId ? Option.none<string>() : (directories.get(chat.id) ?? Option.none())
                  const located = Option.match(directory, {
                    onNone: () => restored,
                    onSome: (found) => ({ ...restored, directory: found }),
                  })
                  if (session && !chat.parentId) {
                    const firstPage = yield* OpenCodeStore.messages(transaction, chat.id, {
                      limit: 500,
                      maxBytes: 1024 * 1024,
                      inline: true,
                    })
                    if (firstPage.messages.length) return { ...located, firstPage } satisfies Sync.RestoredChat
                  }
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
        host: Host,
        sessionId: Session.ID,
        input: { readonly after?: Cursor | undefined; readonly limit: number },
      ) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const visible = yield* transaction
              .select({ id: Database.Schema.agent_session.id })
              .from(Database.Schema.agent_session)
              .where(and(eq(Database.Schema.agent_session.id, sessionId), inScope(host)))
            if (visible.length === 0) return yield* forbidden
            return yield* OpenCodeStore.messages(transaction, sessionId, {
              after: input.after,
              limit: input.limit,
              maxBytes: restorePageBytes,
            })
          }),
        )
      }),
    })
  }),
)
