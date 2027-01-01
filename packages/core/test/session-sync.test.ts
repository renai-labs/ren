import { describe, expect } from "bun:test"
import { ForbiddenError, StaleUploadError } from "@ren/brain-api/errors"
import type { CallingBrain } from "@ren/brain-api/ren-api"
import type { Sync } from "@ren/schema/sync"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { Brain } from "@ren/schema/brain"
import { Session } from "@ren/schema/session"
import { and, asc, eq, isNotNull } from "drizzle-orm"
import { Deferred, Effect, Fiber, Layer, Schedule, Struct } from "effect"
import { SqlClient } from "effect/sql"
import { DurableRunner } from "../src/durable-runner.js"
import { SessionSync } from "../src/session-sync.js"
import { testEffect } from "./lib/effect.js"
import { Seed } from "./lib/seed.js"
import { SyncFixture } from "./lib/sync-fixture.js"

const it = testEffect(
  SessionSync.layer.pipe(Layer.provideMerge(DurableRunner.layerMemory), Layer.provideMerge(Testing.layer)),
)

const tree = Effect.fnUntraced(function* () {
  const owner = yield* Seed.owner()
  const rootId = yield* Seed.session(owner)
  return { owner, rootId, caller: SyncFixture.caller(owner.organizationId, rootId) }
})

const stored = Effect.fnUntraced(function* (sessionId: Session.ID) {
  const database = yield* Database.Service
  return {
    sessions: yield* database.db
      .select()
      .from(Database.Schema.agent_session)
      .where(eq(Database.Schema.agent_session.id, sessionId)),
    opencode: (yield* database.db
      .select()
      .from(Database.Schema.opencode_session)
      .where(eq(Database.Schema.opencode_session.session_id, sessionId))).at(0),
    messages: (yield* database.db
      .select()
      .from(Database.Schema.opencode_message)
      .where(eq(Database.Schema.opencode_message.session_id, sessionId))
      .orderBy(asc(Database.Schema.opencode_message.seq), asc(Database.Schema.opencode_message.id))).map(
      (row): Sync.OpenCodeMessageRow => Struct.omit(row, ["removed_at"]),
    ),
    removed: (yield* database.db
      .select({ id: Database.Schema.opencode_message.id })
      .from(Database.Schema.opencode_message)
      .where(
        and(
          eq(Database.Schema.opencode_message.session_id, sessionId),
          isNotNull(Database.Schema.opencode_message.removed_at),
        ),
      )).map((row) => row.id),
  }
})

const hold = Effect.fnUntraced(function* (table: string, mode: "share" | "access exclusive") {
  const sql = yield* SqlClient.SqlClient
  const locked = yield* Deferred.make<void>()
  const release = yield* Deferred.make<void>()
  const holder = yield* Effect.forkChild(
    sql.withTransaction(
      sql
        .unsafe(`lock table ${table} in ${mode} mode`)
        .pipe(Effect.andThen(Deferred.succeed(locked, undefined)), Effect.andThen(Deferred.await(release))),
    ),
  )
  yield* Deferred.await(locked)
  return Deferred.succeed(release, undefined).pipe(Effect.andThen(Fiber.join(holder)), Effect.orDie)
})

const blocked = (count: number) =>
  SqlClient.SqlClient.pipe(
    Effect.flatMap(
      (sql) => sql<{ readonly waiting: number }>`
        select count(*)::int as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`,
    ),
    Effect.repeat({ until: (rows) => (rows.at(0)?.waiting ?? 0) >= count, schedule: Schedule.spaced("5 millis") }),
    Effect.orDie,
    Effect.asVoid,
  )

const pages = (
  caller: CallingBrain["Service"],
  sessionId: Session.ID,
  after?: SessionSync.Cursor,
): Effect.Effect<ReadonlyArray<Sync.OpenCodeMessageRow>, ForbiddenError, SessionSync.Service> =>
  SessionSync.Service.pipe(
    Effect.flatMap((sync) => sync.messages(caller, sessionId, { after, limit: 2 })),
    Effect.flatMap((page) =>
      page.next
        ? pages(caller, sessionId, page.next).pipe(Effect.map((rest) => [...page.messages, ...rest]))
        : Effect.succeed(page.messages),
    ),
  )

describe("SessionSync", () => {
  it.live("a pass replaces the Ren copy, so edited rows change and rows it did not send are marked removed", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { caller, rootId } = yield* tree()
      const prompt = SyncFixture.message(rootId, "msg_1", 2)
      const reply = SyncFixture.message(rootId, "msg_2", 3)
      const idle = SyncFixture.message(rootId, "msg_3", 34)
      yield* SyncFixture.pass(caller, SyncFixture.session(rootId, { time_suspended: SyncFixture.now }), 5, [
        prompt,
        reply,
        idle,
      ])
      const edited = SyncFixture.message(rootId, prompt.id, prompt.seq, { data: JSON.stringify({ text: "edited" }) })
      const row = SyncFixture.session(rootId, {
        title: "Fix the build",
        idle_outcome: "completed",
        time_updated: SyncFixture.now + 9,
      })
      yield* SyncFixture.pass(caller, row, 40, [edited, idle])
      expect(yield* stored(rootId)).toMatchObject({ messages: [edited, reply, idle], removed: [reply.id] })
      expect((yield* sync.restore(caller, rootId)).map((chat) => chat.session)).toEqual([row])
    }),
  )

  it.live("a batch or a commit with an old upload number is stale", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { caller, rootId } = yield* tree()
      const old = yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null })
      const current = yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null })
      const late = SyncFixture.message(rootId, "msg_late", 2)
      expect(yield* Effect.flip(sync.uploadMessages(caller, rootId, old, [late]))).toBeInstanceOf(StaleUploadError)
      expect(
        yield* Effect.flip(
          sync.commit(caller, rootId, old, { session: SyncFixture.session(rootId), seq: 2, ids: [late.id] }),
        ),
      ).toBeInstanceOf(StaleUploadError)
      const kept = SyncFixture.message(rootId, "msg_kept", 3)
      yield* sync.uploadMessages(caller, rootId, current, [kept])
      yield* sync.commit(caller, rootId, current, { session: SyncFixture.session(rootId), seq: 3, ids: [kept.id] })
      expect((yield* stored(rootId)).messages).toEqual([kept])
    }),
  )

  it.live("retiring a generation rejects late uploads and commits even after caller authentication succeeded", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { caller, rootId } = yield* tree()
      const upload = yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null })
      const kept = SyncFixture.message(rootId, "msg_kept", 2)
      yield* sync.uploadMessages(caller, rootId, upload, [kept])
      yield* Seed.updateMachine(caller.brainId, { generation: caller.generation + 1 })
      const late = SyncFixture.message(rootId, "msg_late", 3)
      expect(yield* sync.uploadMessages(caller, rootId, upload, [late]).pipe(Effect.flip)).toBeInstanceOf(
        ForbiddenError,
      )
      expect(
        yield* sync
          .commit(caller, rootId, upload, {
            session: SyncFixture.session(rootId),
            seq: 3,
            ids: [late.id],
          })
          .pipe(Effect.flip),
      ).toBeInstanceOf(ForbiddenError)
      expect(
        yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null }).pipe(Effect.flip),
      ).toBeInstanceOf(ForbiddenError)
      expect((yield* stored(rootId)).messages).toEqual([kept])
      const current = { ...caller, generation: caller.generation + 1 }
      yield* SyncFixture.pass(current, SyncFixture.session(rootId), 4, [kept])
    }),
  )

  it.live("retirement waits for a sync commit already in its database transaction", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { caller, rootId } = yield* tree()
      const upload = yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null })
      const release = yield* hold("opencode_session", "share")
      const commit = yield* sync
        .commit(caller, rootId, upload, {
          session: SyncFixture.session(rootId),
          seq: 2,
          ids: [],
        })
        .pipe(Effect.forkChild)
      yield* blocked(1)
      const retire = yield* Seed.updateMachine(caller.brainId, { generation: caller.generation + 1 }).pipe(
        Effect.forkChild,
      )
      const result = yield* Effect.raceFirst(
        blocked(2).pipe(Effect.as("waiting")),
        Fiber.join(retire).pipe(Effect.as("retired")),
      )
      yield* release
      yield* Fiber.join(commit)
      yield* Fiber.join(retire)
      expect(result).toBe("waiting")
      expect(
        yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null }).pipe(Effect.flip),
      ).toBeInstanceOf(ForbiddenError)
    }),
  )

  it.live("a commit closes its upload, so a late batch or a second copy of the commit is stale", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { caller, rootId } = yield* tree()
      const upload = yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null })
      const kept = SyncFixture.message(rootId, "msg_kept", 2)
      const commit = { session: SyncFixture.session(rootId), seq: 2, ids: [kept.id] }
      yield* sync.uploadMessages(caller, rootId, upload, [kept])
      yield* sync.commit(caller, rootId, upload, commit)
      expect(
        yield* Effect.flip(sync.uploadMessages(caller, rootId, upload, [SyncFixture.message(rootId, "msg_late", 3)])),
      ).toBeInstanceOf(StaleUploadError)
      expect(yield* Effect.flip(sync.commit(caller, rootId, upload, commit))).toBeInstanceOf(StaleUploadError)
      expect((yield* stored(rootId)).messages).toEqual([kept])
    }),
  )

  it.live("two uploads that start at the same time for one new child adopt it once, and only the later can write", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { caller, rootId } = yield* tree()
      const childId = Session.ID.create()
      const release = yield* hold("agent_session", "share")
      const starts = yield* Effect.forkChild(
        Effect.all(
          [0, 1].map(() => sync.startUpload(caller, childId, { harness: "opencode", parentId: rootId })),
          { concurrency: "unbounded" },
        ),
      )
      yield* blocked(2)
      yield* release
      expect((yield* Fiber.join(starts)).toSorted((left, right) => left - right)).toEqual([1, 2])
      expect((yield* stored(childId)).sessions).toHaveLength(1)
      const message = SyncFixture.message(childId, "msg_1", 2)
      expect(yield* Effect.flip(sync.uploadMessages(caller, childId, 1, [message]))).toBeInstanceOf(StaleUploadError)
      yield* sync.uploadMessages(caller, childId, 2, [message])
      expect((yield* stored(childId)).messages).toEqual([message])
    }),
  )

  it.live("a restore that starts while a commit holds the session waits for it and returns the commit", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { caller, rootId } = yield* tree()
      const upload = yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null })
      const message = SyncFixture.message(rootId, "msg_1", 2)
      yield* sync.uploadMessages(caller, rootId, upload, [message])
      const row = SyncFixture.session(rootId, { title: "Committed" })
      const release = yield* hold("opencode_session", "share")
      const commit = yield* Effect.forkChild(
        sync.commit(caller, rootId, upload, { session: row, seq: 2, ids: [message.id] }),
      )
      yield* blocked(1)
      const restore = yield* Effect.forkChild(sync.restore(caller, rootId))
      yield* Effect.raceFirst(Fiber.await(restore).pipe(Effect.asVoid), blocked(2))
      yield* release
      yield* Fiber.join(commit)
      expect((yield* Fiber.join(restore)).map((chat) => chat.session)).toEqual([row])
    }),
  )

  it.live("a commit that starts while a restore holds the session waits for it and is stale", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { caller, rootId } = yield* tree()
      const upload = yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null })
      const message = SyncFixture.message(rootId, "msg_1", 2)
      yield* sync.uploadMessages(caller, rootId, upload, [message])
      const release = yield* hold("opencode_session", "access exclusive")
      const restore = yield* Effect.forkChild(sync.restore(caller, rootId))
      yield* blocked(1)
      const commit = yield* Effect.forkChild(
        Effect.flip(
          sync.commit(caller, rootId, upload, { session: SyncFixture.session(rootId), seq: 2, ids: [message.id] }),
        ),
      )
      yield* Effect.raceFirst(Fiber.await(commit).pipe(Effect.asVoid), blocked(2))
      yield* release
      expect((yield* Fiber.join(restore)).map((chat) => chat.session)).toEqual([null])
      expect(yield* Fiber.join(commit)).toBeInstanceOf(StaleUploadError)
      expect((yield* stored(rootId)).opencode).toBeUndefined()
    }),
  )

  it.live(
    "a child and a grandchild keep their parent and take the root, organization, space and creator from it, before the parent commits",
    () =>
      Effect.gen(function* () {
        const sync = yield* SessionSync.Service
        const { owner, caller, rootId } = yield* tree()
        const childId = Session.ID.create()
        const grandchildId = Session.ID.create()
        yield* sync.startUpload(caller, childId, { harness: "opencode", parentId: rootId })
        yield* sync.startUpload(caller, grandchildId, { harness: "opencode", parentId: childId })
        const adopted = {
          root_id: rootId,
          organization_id: owner.organizationId,
          space_id: owner.spaceId,
          created_by: owner.createdBy,
          harness: "opencode",
          start_input: null,
        }
        expect((yield* stored(childId)).sessions).toMatchObject([{ id: childId, parent_id: rootId, ...adopted }])
        expect((yield* stored(grandchildId)).sessions).toMatchObject([
          { id: grandchildId, parent_id: childId, ...adopted },
        ])
      }),
  )

  it.live("a caller cannot start an upload of, restore or read a session outside its root and organization", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { owner, caller, rootId } = yield* tree()
      const otherRoot = yield* Seed.session(owner)
      const otherOrganization = SyncFixture.caller(yield* Seed.organization(), rootId)
      const unknownChild = Session.ID.create()
      const attempts: ReadonlyArray<Effect.Effect<unknown, ForbiddenError | StaleUploadError>> = [
        sync.startUpload(caller, Session.ID.create(), { harness: "opencode", parentId: null }),
        sync.startUpload(caller, unknownChild, { harness: "opencode", parentId: Session.ID.create() }),
        sync.startUpload(caller, otherRoot, { harness: "opencode", parentId: null }),
        sync.startUpload(caller, unknownChild, { harness: "opencode", parentId: otherRoot }),
        sync.startUpload(otherOrganization, rootId, { harness: "opencode", parentId: null }),
        sync.restore(caller, otherRoot),
        sync.messages(caller, otherRoot, { limit: 10 }),
      ]
      for (const attempt of attempts) expect(yield* Effect.flip(attempt)).toBeInstanceOf(ForbiddenError)
      expect((yield* stored(unknownChild)).sessions).toEqual([])
      expect((yield* stored(otherRoot)).sessions).toMatchObject([{ sync_upload: 0, sync_upload_open: false }])
    }),
  )

  it.live("a row of another session in a batch or a commit is forbidden, and Ren writes nothing", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { owner, caller, rootId } = yield* tree()
      const otherRoot = yield* Seed.session(owner)
      const upload = yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null })
      const attempts = [
        sync.uploadMessages(caller, rootId, upload, [
          SyncFixture.message(rootId, "msg_own", 2),
          SyncFixture.message(otherRoot, "msg_other", 3),
        ]),
        sync.commit(caller, rootId, upload, { session: SyncFixture.session(otherRoot), seq: 2, ids: [] }),
      ]
      for (const attempt of attempts) expect(yield* Effect.flip(attempt)).toBeInstanceOf(ForbiddenError)
      const own = yield* stored(rootId)
      const other = yield* stored(otherRoot)
      expect([own.opencode, other.opencode]).toEqual([undefined, undefined])
      expect([...own.messages, ...other.messages]).toEqual([])
      expect(own.sessions).toMatchObject([{ sync_seq: null, sync_upload: upload, sync_upload_open: true }])
    }),
  )

  it.live("restore closes the open upload and clears the checkpoint of each session of the tree", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { caller, rootId } = yield* tree()
      yield* SyncFixture.pass(caller, SyncFixture.session(rootId), 5, [SyncFixture.message(rootId, "msg_1", 2)])
      yield* SyncFixture.pass(caller, SyncFixture.session(Session.ID.create(), { parent_id: rootId }), 3, [])
      const open = yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null })
      yield* sync.restore(caller, rootId)
      expect(
        yield* Effect.flip(sync.uploadMessages(caller, rootId, open, [SyncFixture.message(rootId, "msg_late", 6)])),
      ).toBeInstanceOf(StaleUploadError)
      expect((yield* sync.checkpoints(caller)).map((checkpoint) => checkpoint.syncSeq)).toEqual([null, null])
    }),
  )

  it.live("restore pages messages in (seq, id) order with no gaps, also when rows share a seq", () =>
    Effect.gen(function* () {
      const { caller, rootId } = yield* tree()
      const messages = [
        SyncFixture.message(rootId, "msg_e", 3),
        SyncFixture.message(rootId, "msg_c", 2),
        SyncFixture.message(rootId, "msg_a", 1),
        SyncFixture.message(rootId, "msg_d", 2),
        SyncFixture.message(rootId, "msg_b", 2),
      ]
      yield* SyncFixture.pass(caller, SyncFixture.session(rootId), 3, messages)
      expect((yield* pages(caller, rootId)).map((message) => message.id)).toEqual([
        "msg_a",
        "msg_b",
        "msg_c",
        "msg_d",
        "msg_e",
      ])
    }),
  )

  it.live("after a pass that stopped halfway after an import, restore pages follow the transcript", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { caller, rootId } = yield* tree()
      const transcript = [
        SyncFixture.message(rootId, "msg_z", 2),
        SyncFixture.message(rootId, "msg_y", 3),
        SyncFixture.message(rootId, "msg_x", 34),
        SyncFixture.message(rootId, "msg_w", 40),
      ]
      yield* SyncFixture.pass(caller, SyncFixture.session(rootId), 40, transcript)
      const upload = yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null })
      yield* sync.uploadMessages(
        caller,
        rootId,
        upload,
        transcript.slice(0, 2).map((message, index) => SyncFixture.message(rootId, message.id, index + 1)),
      )
      yield* sync.restore(caller, rootId)
      expect((yield* pages(caller, rootId)).map((message) => message.id)).toEqual(
        transcript.map((message) => message.id),
      )
    }),
  )

  it.live(
    "checkpoints of a space brain list every chat of that brain with sync_seq and the Ren time_suspended, and none of another brain",
    () =>
      Effect.gen(function* () {
        const sync = yield* SessionSync.Service
        const owner = yield* Seed.owner()
        const brainId = Brain.ID.create()
        const first = yield* Seed.session({ ...owner, brainId })
        const second = yield* Seed.session({ ...owner, brainId })
        const elsewhere = yield* Seed.session(owner)
        const caller = { brainId, organizationId: owner.organizationId, spaceId: owner.spaceId, generation: 1 }
        yield* SyncFixture.pass(caller, SyncFixture.session(first, { time_suspended: SyncFixture.now + 1 }), 4, [])
        yield* SyncFixture.pass(caller, SyncFixture.session(second), 5, [])
        expect(
          yield* Effect.flip(sync.startUpload(caller, elsewhere, { harness: "opencode", parentId: null })),
        ).toBeInstanceOf(ForbiddenError)
        expect(
          Object.fromEntries(
            (yield* sync.checkpoints(caller)).map((checkpoint) => [
              checkpoint.id,
              [checkpoint.syncSeq, checkpoint.timeSuspended],
            ]),
          ),
        ).toEqual({ [first]: [4, SyncFixture.now + 1], [second]: [5, null] })
      }),
  )

  it.live(
    "restore of one chat of a space brain returns its group only, parents first, and leaves another chat's checkpoint",
    () =>
      Effect.gen(function* () {
        const sync = yield* SessionSync.Service
        const owner = yield* Seed.owner()
        const brainId = Brain.ID.create()
        const first = yield* Seed.session({ ...owner, brainId })
        const second = yield* Seed.session({ ...owner, brainId })
        const child = Session.ID.create()
        const caller = { brainId, organizationId: owner.organizationId, spaceId: owner.spaceId, generation: 1 }
        yield* SyncFixture.pass(caller, SyncFixture.session(first), 4, [])
        yield* SyncFixture.pass(caller, SyncFixture.session(child, { parent_id: first }), 3, [])
        yield* SyncFixture.pass(caller, SyncFixture.session(second), 5, [])
        expect((yield* sync.restore(caller, child)).map((row) => row.id)).toEqual([first, child])
        expect(
          Object.fromEntries(
            (yield* sync.checkpoints(caller)).map((checkpoint) => [checkpoint.id, checkpoint.syncSeq]),
          ),
        ).toEqual({ [first]: null, [child]: null, [second]: 5 })
      }),
  )

  it.live("a commit with the deleted messages marks only these removed, also when its list has fewer", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { caller, rootId } = yield* tree()
      const messages = [1, 2, 3].map((seq) => SyncFixture.message(rootId, `msg_${seq}`, seq))
      yield* SyncFixture.pass(caller, SyncFixture.session(rootId), 3, messages)
      const commit = Effect.fnUntraced(function* (
        input: { readonly ids?: ReadonlyArray<string>; readonly deletedIds?: ReadonlyArray<string> },
        seq: number,
      ) {
        const upload = yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null })
        yield* sync.commit(caller, rootId, upload, { session: SyncFixture.session(rootId), seq, ...input })
        return (yield* stored(rootId)).removed
      })
      expect(yield* commit({ deletedIds: ["msg_2"], ids: ["msg_1"] }, 4)).toEqual(["msg_2"])
      expect(yield* commit({ deletedIds: [] }, 5)).toEqual(["msg_2"])
      expect(yield* commit({}, 6)).toEqual(["msg_2"])
    }),
  )

  it.live("a list of all messages from a brain whose disk is older than Ren's copy is stale and removes nothing", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { caller, rootId } = yield* tree()
      const messages = [1, 2].map((seq) => SyncFixture.message(rootId, `msg_${seq}`, seq))
      yield* SyncFixture.pass(caller, SyncFixture.session(rootId), 9, messages)
      expect(
        yield* Effect.flip(SyncFixture.pass(caller, SyncFixture.session(rootId), 8, messages.slice(0, 1))),
      ).toBeInstanceOf(StaleUploadError)
      expect((yield* stored(rootId)).removed).toEqual([])
      yield* sync.restore(caller, rootId)
      yield* SyncFixture.pass(caller, SyncFixture.session(rootId), 2, messages)
    }),
  )

  it.live("an older incremental commit cannot rewind the checkpoint or replace the queue", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const chat = yield* tree()
      const session = SyncFixture.session(chat.rootId)
      const start = sync.startUpload(chat.caller, chat.rootId, { harness: "opencode", parentId: null })
      const inbox = [
        {
          id: "msg_waiting",
          session_id: chat.rootId,
          type: "user",
          delivery: "queue",
          payload: JSON.stringify({ text: "keep me" }),
          enqueued_seq: 9,
          time_created: SyncFixture.now,
        },
      ]
      yield* sync.commit(chat.caller, chat.rootId, yield* start, {
        session,
        seq: 9,
        ids: [],
        inbox,
        isAnnounced: true,
      })
      const attempt = sync.commit(chat.caller, chat.rootId, yield* start, {
        session,
        seq: 8,
        deletedIds: [],
        inbox: [],
      })
      expect(yield* Effect.flip(attempt)).toBeInstanceOf(StaleUploadError)
      expect((yield* sync.checkpoints(chat.caller))[0]?.syncSeq).toBe(9)
      expect((yield* sync.restore(chat.caller, chat.rootId))[0]).toMatchObject({ inbox, savedUpload: 1 })
      expect((yield* sync.checkpoints(chat.caller))[0]).toMatchObject({ syncSeq: null, savedUpload: 1 })
    }),
  )

  for (const base of [
    { from: "an older save, with an event number that caught up", upload: 0, seq: 20 },
    { from: "an older event number", upload: 1, seq: 8 },
  ])
    it.live(`a save that started from ${base.from} is refused before it changes a message`, () =>
      Effect.gen(function* () {
        const sync = yield* SessionSync.Service
        const { caller, rootId } = yield* tree()
        const session = SyncFixture.session(rootId)
        const saved = SyncFixture.message(rootId, "msg_1", 2, { data: JSON.stringify({ text: "newer" }) })
        const start = (from: { readonly upload: number; readonly seq: number }) =>
          sync.startUpload(caller, rootId, { harness: "opencode", parentId: null, base: from })
        const commit = { session, seq: 20, deletedIds: [], isAnnounced: true }
        const first = yield* start({ upload: 0, seq: 9 })
        yield* sync.uploadMessages(caller, rootId, first, [saved])
        yield* sync.commit(caller, rootId, first, { ...commit, seq: 9 })
        const current = yield* start({ upload: first, seq: 9 })
        const refused = yield* start(base).pipe(
          Effect.tap((upload) =>
            sync.uploadMessages(caller, rootId, upload, [
              SyncFixture.message(rootId, saved.id, saved.seq, { data: JSON.stringify({ text: "older" }) }),
            ]),
          ),
          Effect.flatMap((upload) => sync.commit(caller, rootId, upload, { ...commit, seq: base.seq })),
          Effect.flip,
        )
        expect((yield* stored(rootId)).messages).toEqual([saved])
        expect(refused).toBeInstanceOf(StaleUploadError)
        yield* sync.commit(caller, rootId, current, commit)
      }),
    )

  it.live("the files of a staged revert come back with the chat, but not after a save that does not know them", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const database = yield* Database.Service
      const { caller, rootId } = yield* tree()
      const revert = { snapshot: "refs/ren/1", files: [{ file: "notes.txt", isKept: false }] }
      const save = Effect.fnUntraced(function* (fields: { readonly revert?: Sync.StagedRevert }, updated: number) {
        const upload = yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null })
        yield* sync.commit(caller, rootId, upload, {
          session: SyncFixture.session(rootId, { time_updated: SyncFixture.now + updated }),
          seq: updated,
          ids: [],
          revertMessageId: "msg_1",
          ...fields,
        })
      })
      const restored = Effect.map(sync.restore(caller, rootId), (chats) => chats[0]?.revert)
      yield* save({ revert }, 1)
      expect(yield* restored).toEqual(revert)
      yield* save({}, 2)
      expect(yield* restored).toBeUndefined()
      yield* save({ revert }, 3)
      // oxlint-disable-next-line ren/no-comments -- A Ren from before the column saves the chat and leaves the column as it is.
      yield* database.db
        .update(Database.Schema.opencode_session)
        .set({ time_updated: SyncFixture.now + 4 })
        .where(eq(Database.Schema.opencode_session.session_id, rootId))
      expect(yield* restored).toBeUndefined()
    }),
  )

  it.live("a commit of a brain that did not write its upload down leaves no upload to compare a disk with", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { caller, rootId } = yield* tree()
      const save = Effect.fnUntraced(function* (seq: number, options: { readonly isAnnounced?: boolean }) {
        const upload = yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null })
        yield* sync.commit(caller, rootId, upload, {
          session: SyncFixture.session(rootId),
          seq,
          ids: [],
          ...options,
        })
        return (yield* sync.checkpoints(caller)).map((checkpoint) => [checkpoint.syncSeq, checkpoint.savedUpload])
      })
      expect(yield* save(4, { isAnnounced: true })).toEqual([[4, 1]])
      expect(yield* save(5, {})).toEqual([[5, null]])
    }),
  )

  it.live(
    "a commit without a message marks it removed and keeps its row; restore skips it; a later upload brings it back",
    () =>
      Effect.gen(function* () {
        const { caller, rootId } = yield* tree()
        const kept = SyncFixture.message(rootId, "msg_1", 2)
        const dropped = SyncFixture.message(rootId, "msg_2", 3)
        yield* SyncFixture.pass(caller, SyncFixture.session(rootId), 5, [kept, dropped])
        yield* SyncFixture.pass(caller, SyncFixture.session(rootId), 6, [kept])
        expect(yield* stored(rootId)).toMatchObject({ messages: [kept, dropped], removed: ["msg_2"] })
        expect((yield* pages(caller, rootId)).map((row) => row.id)).toEqual(["msg_1"])
        yield* SyncFixture.pass(caller, SyncFixture.session(rootId), 7, [kept, dropped])
        expect(yield* stored(rootId)).toMatchObject({ messages: [kept, dropped], removed: [] })
        expect((yield* pages(caller, rootId)).map((row) => row.id)).toEqual(["msg_1", "msg_2"])
      }),
  )

  it.live("a row is the same after an upload and a restore read: JSON text, bigint times and real values", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { caller, rootId } = yield* tree()
      const json = JSON.stringify({
        output: "tool output with \u0000, a lone \ud800 and ünïcode",
        nested: { b: 1, a: [2, 1] },
      })
      const row = SyncFixture.session(rootId, {
        metadata: json,
        cost: Number.MAX_VALUE / 3,
        tokens_input: 2 ** 53 - 1,
        time_created: SyncFixture.now,
        time_suspended: 8_640_000_000_000_000,
      })
      const message = SyncFixture.message(rootId, "msg_1", 2 ** 40, { data: json })
      yield* SyncFixture.pass(caller, row, 2 ** 40, [message])
      expect((yield* sync.restore(caller, rootId)).map((chat) => chat.session)).toEqual([row])
      expect(yield* pages(caller, rootId)).toEqual([message])
    }),
  )

  it.live("a chat is saved when the result of a background command has a zero byte or half an emoji", () =>
    Effect.gen(function* () {
      const sync = yield* SessionSync.Service
      const { caller, rootId } = yield* tree()
      const result = JSON.stringify({ text: "zero \u0000 and half \ud83d", metadata: { source: "background" } })
      const message = SyncFixture.message(rootId, "msg_1", 1, { type: "synthetic", data: result })
      const queued = {
        id: "msg_2",
        session_id: rootId,
        type: "synthetic",
        payload: result,
        delivery: "steer",
        enqueued_seq: 2,
        time_created: SyncFixture.now,
      }
      const upload = yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null })
      yield* sync.uploadMessages(caller, rootId, upload, [message])
      yield* sync.commit(caller, rootId, upload, {
        session: SyncFixture.session(rootId),
        seq: 2,
        ids: [message.id],
        inbox: [queued],
      })
      expect((yield* sync.restore(caller, rootId)).map((chat) => chat.inbox)).toEqual([[queued]])
      expect(yield* pages(caller, rootId)).toEqual([message])
    }),
  )

  it.live("a notice of Ren that the files are gone is found in any spacing, and not in a result that quotes it", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const sync = yield* SessionSync.Service
      const resetAt = Effect.fnUntraced(function* (place: "delivered" | "queued", data: string) {
        const { caller, rootId } = yield* tree()
        const message = SyncFixture.message(rootId, "msg_1", 1, { type: "synthetic", data })
        const queued = {
          id: "msg_1",
          session_id: rootId,
          type: "synthetic",
          payload: data,
          delivery: "steer",
          enqueued_seq: 1,
          time_created: 1_700_000_000_000,
        }
        const upload = yield* sync.startUpload(caller, rootId, { harness: "opencode", parentId: null })
        if (place === "delivered") yield* sync.uploadMessages(caller, rootId, upload, [message])
        yield* sync.commit(caller, rootId, upload, {
          session: SyncFixture.session(rootId),
          seq: 1,
          ids: place === "delivered" ? [message.id] : [],
          inbox: place === "queued" ? [queued] : [],
        })
        const rows = yield* database.db
          .select({ at: Database.Schema.agent_session.files_reset_at })
          .from(Database.Schema.agent_session)
          .where(eq(Database.Schema.agent_session.id, rootId))
        return rows.at(0)?.at?.getTime() ?? null
      })
      const notice = String.raw`{ "text": "zero \u0000 and half \uD83D", "metadata": { "source": "ren.files-reset" }, "time": { "created": 1700000000000 } }`
      const quoted = String.raw`{"text":"zero \u0000","result":{"metadata":{"source":"ren.files-reset"}},"time":{"created":1700000000000}}`
      expect([yield* resetAt("delivered", notice), yield* resetAt("queued", notice)]).toEqual([
        1_700_000_000_000, 1_700_000_000_000,
      ])
      expect([yield* resetAt("delivered", quoted), yield* resetAt("queued", quoted)]).toEqual([null, null])
    }),
  )

  it.live(
    "restore returns the tree with each parent before its children, also when a child was adopted in an older transaction",
    () =>
      Effect.gen(function* () {
        const sync = yield* SessionSync.Service
        const database = yield* Database.Service
        const { caller, rootId } = yield* tree()
        const root = SyncFixture.session(rootId)
        const child = SyncFixture.session(Session.ID.create(), { parent_id: rootId })
        const grandchild = SyncFixture.session(Session.ID.create(), { parent_id: child.id })
        yield* Effect.forEach([root, child, grandchild], (row) => SyncFixture.pass(caller, row, 2, []))
        yield* Effect.forEach([grandchild, child], (row, index) =>
          database.db
            .update(Database.Schema.agent_session)
            .set({ created_at: new Date(index * 1000) })
            .where(eq(Database.Schema.agent_session.id, row.id)),
        )
        expect((yield* sync.restore(caller, rootId)).map((chat) => chat.session)).toEqual([root, child, grandchild])
      }),
  )
})
