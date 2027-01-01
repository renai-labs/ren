export * as Checkpoints from "./checkpoints.js"

import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { LinkRefusedError } from "@ren/brain-api/errors"
import type { CallingBrain, CheckpointResult, CheckpointStarted } from "@ren/brain-api/ren-api"
import { Database } from "@ren/db/database"
import type { Machine } from "@ren/schema/machine"
import type { Session } from "@ren/schema/session"
import type { SessionFiles } from "@ren/schema/session-files"
import { and, eq, inArray, isNotNull, isNull, lt, notExists, or, sql } from "drizzle-orm"
import { Clock, Context, DateTime, Duration, Effect, Layer, Option, Schedule, Schema, Stream } from "effect"
import { ObjectStorage } from "./object-storage.js"
import { SpaceQueries } from "./space/queries.js"

export interface Pinned {
  readonly key: string
  readonly repositories: ReadonlyArray<SessionFiles.Repository>
  readonly takenAt: Date | null
}

export interface Interface {
  readonly start: (
    caller: CallingBrain["Service"],
    sessionId: Session.ID,
    from?: { readonly machineId?: Machine.ID | undefined },
  ) => Effect.Effect<CheckpointStarted, LinkRefusedError>
  readonly finish: (
    caller: CallingBrain["Service"],
    sessionId: Session.ID,
    result: CheckpointResult,
  ) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- When the last usable copy of the chat's files was made. None: its owner allows none, or there is none yet.
  readonly find: (sessionId: Session.ID) => Effect.Effect<Option.Option<Date>>
  // oxlint-disable-next-line ren/no-comments -- The copy that a move takes to the next hand. Its object stays for `readWithin`, also when a newer copy replaces it.
  readonly pin: (sessionId: Session.ID) => Effect.Effect<Option.Option<Pinned>>
  // oxlint-disable-next-line ren/no-comments -- Deletes at once each copy whose chat has another hand or whose device may not send copies any more. Call it after such a change. Ren also does it every minute.
  readonly release: Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Deletes the copies of chats that are gone, that have another hand or whose device sends none, and each upload that nobody finished.
  readonly sweep: (uploadedBefore: Date) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/Checkpoints") {}

class StorageError extends Schema.TaggedError<StorageError>()("Checkpoints.StorageError", {
  cause: Schema.Defect(),
}) {}

const linkLifetime = Duration.minutes(15)

// oxlint-disable-next-line ren/no-comments -- Longer than a link and an upload together, so a cleanup of what is older deletes no upload that runs.
export const uploadsEndWithin = Duration.hours(1)

const root = "checkpoints/"

const readWithin = Duration.minutes(30)

// oxlint-disable-next-line ren/no-comments -- 1, 4, 16 and then 60 minutes, so that a computer does not send a large copy after each turn to fail again.
const waitMs = (failures: number) =>
  failures === 0 ? 0 : Math.min(60_000 * 4 ** (failures - 1), Duration.toMillis(Duration.hours(1)))

const hands = Database.Schema.session_hand
const chats = Database.Schema.agent_session
const devices = Database.Schema.device
const allowed = Database.Schema.device_space
const table = Database.Schema.session_checkpoint

// oxlint-disable-next-line ren/no-comments -- Whether the owner of the device lets Ren keep copies of this chat now. For a query with the chat and the device.
export const isAllowed = and(
  isNull(devices.removed_at),
  eq(devices.keeps_checkpoints, true),
  SpaceQueries.isOwnerMember,
  sql`exists (select 1 from ${allowed} where ${allowed.device_id} = ${devices.id} and ${allowed.space_id} = ${chats.space_id})`,
)

type Row = typeof table.$inferSelect

interface Settled {
  readonly values: Partial<typeof table.$inferInsert>
  readonly unused: string | null
}

// oxlint-disable-next-line ren/no-comments -- What the end of an upload changes, and the object that nothing needs after it. Only a complete copy replaces the one before it.
const settle = (
  before: Row,
  result: CheckpointResult,
  size: Option.Option<number>,
  options: { readonly now: Date; readonly maxBytes: number },
): Settled => {
  const taken = { taken_at: before.pending_since, failure: null, failed_at: null, failures: 0 }
  const failed = (failure: string, unused: string | null = null) => ({
    values: { failure: failure.slice(0, 300), failed_at: options.now, failures: before.failures + 1 },
    unused,
  })
  if (result.type === "failed") return failed(result.reason)
  if (result.type === "unchanged") return { values: before.storage_key ? taken : {}, unused: null }
  if (Option.isNone(size)) return failed("The upload did not arrive.")
  if (size.value > options.maxBytes) return failed("The files are too large for a copy.", result.key)
  return {
    values: {
      ...taken,
      storage_key: result.key,
      size_bytes: size.value,
      fingerprint: result.fingerprint,
      repositories: result.repositories,
    },
    unused: before.storage_key,
  }
}

export const layerWith = (options: { readonly maxBytes: number }) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const database = yield* Database.Service
      const storage = yield* ObjectStorage.Service
      const signer = yield* Effect.acquireRelease(
        Effect.sync(
          () =>
            new S3Client({
              ...storage.client,
              forcePathStyle: Option.isSome(storage.endpoint),
              requestChecksumCalculation: "WHEN_REQUIRED",
            }),
        ),
        (client) => Effect.sync(() => client.destroy()),
      )

      const send = <A>(run: (signal: AbortSignal) => Promise<A>) =>
        Effect.tryPromise({ try: run, catch: (cause) => new StorageError({ cause }) })

      const deleteObjects = Effect.fnUntraced(function* (keys: ReadonlyArray<string>) {
        if (keys.length === 0) return
        const deleted = yield* send((signal) =>
          storage.s3.send(
            new DeleteObjectsCommand({
              Bucket: storage.bucket,
              Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
            }),
            { abortSignal: signal },
          ),
        )
        if (deleted.Errors?.length) return yield* new StorageError({ cause: deleted.Errors })
      })

      const sizeOf = (key: string) =>
        send((signal) =>
          storage.s3.send(new HeadObjectCommand({ Bucket: storage.bucket, Key: key }), { abortSignal: signal }),
        ).pipe(
          Effect.map((found) => Option.fromNullishOr(found.ContentLength)),
          Effect.catchIf(
            (error) => error.cause instanceof S3ServiceException && error.cause.$metadata.httpStatusCode === 404,
            () => Effect.succeedNone,
          ),
        )

      // oxlint-disable-next-line ren/no-comments -- The hand of the chat, if it is a device that sends copies now. The lock lets only one start or finish of a chat run, and a change of its hand waits.
      const sender = Effect.fnUntraced(function* (
        transaction: Database.Transaction,
        caller: CallingBrain["Service"],
        sessionId: Session.ID,
      ) {
        return (yield* transaction
          .select({ handId: hands.id, machineId: hands.machine_id })
          .from(hands)
          .innerJoin(chats, eq(chats.id, hands.session_id))
          .innerJoin(devices, eq(devices.id, hands.device_id))
          .where(
            and(eq(chats.id, sessionId), eq(chats.brain_id, caller.brainId), eq(hands.state, "current"), isAllowed),
          )
          .for("no key update", { of: hands })).at(0)
      })

      const checkpointOf = Effect.fnUntraced(function* (transaction: Database.Transaction, sessionId: Session.ID) {
        return (yield* transaction.select().from(table).where(eq(table.session_id, sessionId)).for("update")).at(0)
      })

      const release = Effect.gen(function* () {
        const now = new Date(yield* Clock.currentTimeMillis)
        const dropped = yield* database.db
          .delete(table)
          .where(
            notExists(
              database.db
                .select({ id: hands.id })
                .from(hands)
                .innerJoin(chats, eq(chats.id, hands.session_id))
                .innerJoin(devices, eq(devices.id, hands.device_id))
                .where(and(eq(hands.id, table.hand_id), eq(hands.state, "current"), isAllowed)),
            ),
          )
          .returning()
        const ended = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const found = yield* transaction.select().from(table).where(lt(table.pinned_until, now)).for("update")
            const ids = found.map((row) => row.session_id)
            if (ids.length > 0)
              yield* transaction
                .update(table)
                .set({ pinned_key: null, pinned_until: null })
                .where(inArray(table.session_id, ids))
            return found
          }),
        )
        const keys = [
          ...dropped.flatMap((row) => [row.storage_key, row.pinned_key, row.pending_key]),
          ...ended.map((row) => (row.pinned_key === row.storage_key ? null : row.pinned_key)),
        ]
        yield* deleteObjects([...new Set(keys.flatMap((key) => (key ? [key] : [])))])
      }).pipe(
        Effect.catchCause((cause) => Effect.logWarning("Old copies stay until the next cleanup", cause)),
        Effect.withSpan("Checkpoints.release"),
      )

      yield* release.pipe(Effect.repeat(Schedule.spaced("1 minute")), Effect.withErrorReporting, Effect.forkScoped)

      return Service.of({
        release,
        find: Effect.fn("Checkpoints.find")(function* (sessionId: Session.ID) {
          const row = (yield* database.db
            .select({ takenAt: table.taken_at })
            .from(table)
            .innerJoin(hands, and(eq(hands.id, table.hand_id), eq(hands.state, "current")))
            .innerJoin(chats, eq(chats.id, hands.session_id))
            .innerJoin(devices, eq(devices.id, hands.device_id))
            .where(and(eq(table.session_id, sessionId), isNotNull(table.storage_key), isAllowed))
            .pipe(Effect.orDie)).at(0)
          return Option.fromNullishOr(row?.takenAt)
        }),
        pin: Effect.fn("Checkpoints.pin")(function* (sessionId: Session.ID) {
          const until = new Date((yield* Clock.currentTimeMillis) + Duration.toMillis(readWithin))
          const row = (yield* database.db
            .update(table)
            .set({ pinned_key: sql`${table.storage_key}`, pinned_until: until })
            .where(and(eq(table.session_id, sessionId), isNotNull(table.storage_key)))
            .returning()
            .pipe(Effect.orDie)).at(0)
          return Option.map(Option.fromNullishOr(row?.storage_key), (key) => ({
            key,
            repositories: row?.repositories ?? [],
            takenAt: row?.taken_at ?? null,
          }))
        }),
        start: Effect.fn("Checkpoints.start")(function* (
          caller: CallingBrain["Service"],
          sessionId: Session.ID,
          from: { readonly machineId?: Machine.ID | undefined } = {},
        ) {
          const now = yield* Clock.currentTimeMillis
          const key = `${root}${sessionId}/${crypto.randomUUID()}.tar.gz`
          const last = yield* database.transaction((transaction) =>
            Effect.gen(function* () {
              const hand = yield* sender(transaction, caller, sessionId)
              if (!hand || (from.machineId && from.machineId !== hand.machineId))
                return yield* new LinkRefusedError({
                  message: "The device of this chat sends no copies to Ren.",
                  reason: "notAllowed",
                })
              const before = yield* checkpointOf(transaction, sessionId)
              const pending = { hand_id: hand.handId, pending_key: key, pending_since: new Date(now) }
              if (before?.hand_id === hand.handId) {
                // oxlint-disable-next-line ren/no-comments -- An upload that still waits here never ended, because the computer closed or the brain stopped.
                const isLost = Boolean(before.pending_key)
                const failures = before.failures + (isLost ? 1 : 0)
                const failedAt = isLost ? before.pending_since : before.failed_at
                if (now - (failedAt?.getTime() ?? 0) < waitMs(failures))
                  return yield* new LinkRefusedError({
                    message: "The last copy failed. Ren takes the next one later.",
                    reason: "notAllowed",
                  })
                yield* transaction
                  .update(table)
                  .set({ ...pending, failures, failed_at: failedAt })
                  .where(eq(table.session_id, sessionId))
                return { key: before.storage_key, fingerprint: before.fingerprint }
              }
              yield* transaction.delete(table).where(eq(table.session_id, sessionId))
              yield* transaction.insert(table).values({ session_id: sessionId, ...pending })
              return { key: null, fingerprint: null }
            }),
          )
          const expiresAt = DateTime.addDuration(DateTime.makeUnsafe(now), linkLifetime)
          const linkTo = (command: PutObjectCommand | GetObjectCommand) =>
            Effect.promise(async () => ({
              url: await getSignedUrl(signer, command, { expiresIn: Duration.toSeconds(linkLifetime) }),
              headers: {},
              expiresAt,
            }))
          return {
            key,
            link: yield* linkTo(new PutObjectCommand({ Bucket: storage.bucket, Key: key })),
            unless: last.fingerprint,
            ...(last.key && {
              last: yield* linkTo(new GetObjectCommand({ Bucket: storage.bucket, Key: last.key })),
            }),
            maxBytes: options.maxBytes,
          }
        }),
        finish: Effect.fn("Checkpoints.finish")(function* (caller, sessionId, result) {
          const size = result.type === "saved" ? yield* sizeOf(result.key).pipe(Effect.orDie) : Option.none()
          const now = new Date(yield* Clock.currentTimeMillis)
          const unused = yield* database.transaction((transaction) =>
            Effect.gen(function* () {
              const hand = yield* sender(transaction, caller, sessionId)
              const before = yield* checkpointOf(transaction, sessionId)
              if (!before || before.pending_key !== result.key) {
                const isUsed = [before?.storage_key, before?.pinned_key].includes(result.key)
                return isUsed || !result.key.startsWith(`${root}${sessionId}/`) ? [] : [result.key]
              }
              const settled =
                hand?.handId === before.hand_id
                  ? settle(before, result, size, { now, maxBytes: options.maxBytes })
                  : { values: {}, unused: result.key }
              yield* transaction
                .update(table)
                .set({ ...settled.values, pending_key: null, pending_since: null })
                .where(eq(table.session_id, sessionId))
              return settled.unused && settled.unused !== before.pinned_key ? [settled.unused] : []
            }),
          )
          yield* deleteObjects(unused).pipe(
            Effect.catch((error) => Effect.logWarning("An old copy stays until the next cleanup", error.cause)),
          )
        }, Effect.orDie),
        sweep: Effect.fn("Checkpoints.sweep")(
          function* (uploadedBefore: Date) {
            yield* release
            yield* Stream.paginate("", (cursor) =>
              send((signal) =>
                storage.s3.send(
                  new ListObjectsV2Command({
                    Bucket: storage.bucket,
                    Prefix: root,
                    ...(cursor && { ContinuationToken: cursor }),
                  }),
                  { abortSignal: signal },
                ),
              ).pipe(
                Effect.map(
                  (listed) => [[listed.Contents ?? []], Option.fromNullishOr(listed.NextContinuationToken)] as const,
                ),
              ),
            ).pipe(
              Stream.runForEach((page) =>
                Effect.gen(function* () {
                  const old = page.flatMap((object) =>
                    object.Key && object.LastModified && object.LastModified < uploadedBefore ? [object.Key] : [],
                  )
                  if (old.length === 0) return
                  const kept = yield* database.db
                    .select({ stored: table.storage_key, pinned: table.pinned_key })
                    .from(table)
                    .where(or(inArray(table.storage_key, old), inArray(table.pinned_key, old)))
                    .pipe(Effect.orDie)
                  const keys = new Set(kept.flatMap((row) => [row.stored, row.pinned]))
                  yield* deleteObjects(old.filter((key) => !keys.has(key)))
                }),
              ),
            )
          },
          Effect.catchTag("Checkpoints.StorageError", (error) =>
            Effect.logWarning("Retention kept old copies of chats for the next run", error.cause),
          ),
        ),
      })
    }),
  ).pipe(Layer.provide(ObjectStorage.layer))

export const layer = layerWith({ maxBytes: 500_000_000 })
