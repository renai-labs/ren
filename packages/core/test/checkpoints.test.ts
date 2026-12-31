import { describe, expect } from "bun:test"
import { ListObjectsV2Command, PutObjectCommand } from "@aws-sdk/client-s3"
import type { CheckpointResult, CheckpointStarted } from "@ren/brain-api/ren-api"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import type { Session } from "@ren/schema/session"
import type { SessionHand } from "@ren/schema/session-hand"
import { Clock, Duration, Effect, Layer, Option, Result } from "effect"
import { SqlClient } from "effect/sql"
import { Checkpoints } from "../src/checkpoints.js"
import { HandChoices } from "../src/hand-choices.js"
import { Machines } from "../src/machines.js"
import { ObjectStorage } from "../src/object-storage.js"
import { SessionHands } from "../src/session-hands.js"
import { TestDrives } from "./lib/drives.js"
import { testEffect } from "./lib/effect.js"
import { TestProvider } from "./lib/hand-provider.js"
import { Seed } from "./lib/seed.js"

const it = testEffect(
  Layer.mergeAll(Checkpoints.layerWith({ maxBytes: 20 }), SessionHands.layer).pipe(
    Layer.provideMerge(ObjectStorage.layer),
    Layer.provideMerge(Machines.layer([Effect.map(TestProvider.make({ canColocate: true }), (made) => made.provider)])),
    Layer.provideMerge(Testing.layer),
    Layer.provide(TestDrives.layer),
  ),
)

const on = Effect.fnUntraced(function* (sessionId: Session.ID, hand: SessionHand.Choice) {
  const database = yield* Database.Service
  yield* database.transaction((transaction) => HandChoices.give(transaction, [sessionId], hand))
})

const setup = Effect.gen(function* () {
  const owner = yield* Seed.owner()
  const ada = { organizationId: owner.organizationId, userId: owner.createdBy }
  const deviceId = yield* Seed.device(ada, { name: "Ada’s MacBook", spaceIds: [owner.spaceId] })
  const sessionId = yield* Seed.session(owner)
  yield* on(sessionId, { placement: "device", deviceId })
  const caller = { brainId: Brain.ofSession(sessionId), ...owner, generation: 1 }
  return { owner, ada, deviceId, sessionId, caller }
})

const put = (started: CheckpointStarted, body: string) =>
  Effect.promise(async () => (await fetch(started.link.url, { method: "PUT", body })).status)

const saved = (started: CheckpointStarted, fingerprint: string): CheckpointResult => ({
  type: "saved",
  key: started.key,
  // oxlint-disable-next-line ren/no-comments -- Not true on purpose: Ren reads the size from its storage.
  sizeBytes: 1,
  fingerprint,
  repositories: [],
})

const stored = Effect.fnUntraced(function* (sessionId: Session.ID) {
  const storage = yield* ObjectStorage.Service
  const listed = yield* Effect.promise(() =>
    storage.s3.send(new ListObjectsV2Command({ Bucket: storage.bucket, Prefix: `checkpoints/${sessionId}/` })),
  )
  return (listed.Contents ?? []).map((object) => object.Key)
})

const copyOf = Effect.fnUntraced(function* (sessionId: Session.ID) {
  const sql = yield* SqlClient.SqlClient
  return (yield* sql`select storage_key as "key", fingerprint, failure from session_checkpoint
    where session_id = ${sessionId}`).at(0)
})

const save = Effect.fnUntraced(function* (chat: Effect.Success<typeof setup>, body: string) {
  const checkpoints = yield* Checkpoints.Service
  const started = yield* checkpoints.start(chat.caller, chat.sessionId)
  expect(yield* put(started, body)).toBe(200)
  yield* checkpoints.finish(chat.caller, chat.sessionId, saved(started, body))
  return started
})

const failedAgo = (sessionId: Session.ID, minutes: number) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`update session_checkpoint set failed_at = now() - make_interval(mins => ${minutes})
      where session_id = ${sessionId}`,
  )

describe("Checkpoints", () => {
  it.live("a complete copy replaces the one before it, and Ren keeps only the newest object", () =>
    Effect.gen(function* () {
      const checkpoints = yield* Checkpoints.Service
      const chat = yield* setup
      const first = yield* save(chat, "first")
      const second = yield* checkpoints.start(chat.caller, chat.sessionId)
      expect([first.unless, second.unless]).toEqual([null, "first"])
      expect(first.last).toBeUndefined()
      const last = second.last?.url ?? ""
      expect(yield* Effect.promise(async () => (await fetch(last)).text())).toBe("first")
      yield* put(second, "second")
      expect(yield* copyOf(chat.sessionId)).toMatchObject({ key: first.key })
      yield* checkpoints.finish(chat.caller, chat.sessionId, saved(second, "second"))
      expect(yield* copyOf(chat.sessionId)).toEqual({ key: second.key, fingerprint: "second", failure: null })
      expect(yield* stored(chat.sessionId)).toEqual([second.key])
    }),
  )

  it.live("an upload that ends after a newer one began changes nothing", () =>
    Effect.gen(function* () {
      const checkpoints = yield* Checkpoints.Service
      const chat = yield* setup
      const old = yield* checkpoints.start(chat.caller, chat.sessionId)
      yield* put(old, "old")
      const sql = yield* SqlClient.SqlClient
      yield* sql`update session_checkpoint set pending_since = now() - interval '2 minutes'
        where session_id = ${chat.sessionId}`
      const newer = yield* save(chat, "newer")
      yield* checkpoints.finish(chat.caller, chat.sessionId, saved(old, "old"))
      expect(yield* copyOf(chat.sessionId)).toMatchObject({ key: newer.key, fingerprint: "newer" })
    }),
  )

  it.live("an upload that did not arrive or is too large keeps the copy before it, and the chat says why", () =>
    Effect.gen(function* () {
      const checkpoints = yield* Checkpoints.Service
      const chat = yield* setup
      const good = yield* save(chat, "good")
      const lost = yield* checkpoints.start(chat.caller, chat.sessionId)
      yield* checkpoints.finish(chat.caller, chat.sessionId, saved(lost, "lost"))
      expect(yield* copyOf(chat.sessionId)).toEqual({
        key: good.key,
        fingerprint: "good",
        failure: "The upload did not arrive.",
      })
      yield* failedAgo(chat.sessionId, 2)
      const large = yield* checkpoints.start(chat.caller, chat.sessionId)
      yield* put(large, "more than twenty bytes")
      yield* checkpoints.finish(chat.caller, chat.sessionId, saved(large, "large"))
      expect(yield* copyOf(chat.sessionId)).toMatchObject({
        key: good.key,
        failure: expect.stringContaining("too large"),
      })
      expect(yield* stored(chat.sessionId)).toEqual([good.key])
      yield* failedAgo(chat.sessionId, 5)
      yield* save(chat, "fixed")
      expect(yield* copyOf(chat.sessionId)).toMatchObject({ fingerprint: "fixed", failure: null })
    }),
  )

  it.live("Ren gives a link only to the brain of a chat on a device whose owner allows the space and copies", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const checkpoints = yield* Checkpoints.Service
      const chat = yield* setup
      const other = yield* setup
      const refused = (effect: ReturnType<typeof checkpoints.start>) =>
        Effect.map(Effect.flip(effect), (error) => error.reason)
      const start = checkpoints.start(chat.caller, chat.sessionId)
      expect(yield* refused(checkpoints.start(other.caller, chat.sessionId))).toBe("notAllowed")
      expect(yield* refused(checkpoints.start(chat.caller, chat.sessionId, { machineId: Machine.ID.create() }))).toBe(
        "notAllowed",
      )
      const cloud = yield* Seed.session(chat.owner)
      yield* on(cloud, { placement: "colocated" })
      expect(yield* refused(checkpoints.start({ ...chat.caller, brainId: Brain.ofSession(cloud) }, cloud))).toBe(
        "notAllowed",
      )
      const running = yield* start
      yield* put(running, "secret")
      yield* sql`update device set keeps_checkpoints = false where id = ${chat.deviceId}`
      expect(yield* refused(start)).toBe("notAllowed")
      yield* checkpoints.finish(chat.caller, chat.sessionId, saved(running, "secret"))
      expect(yield* copyOf(chat.sessionId)).toMatchObject({ key: null })
      expect(yield* stored(chat.sessionId)).toEqual([])
      yield* sql`update device set keeps_checkpoints = true where id = ${chat.deviceId}`
      yield* sql`delete from device_space where device_id = ${chat.deviceId}`
      expect(yield* refused(start)).toBe("notAllowed")
    }),
  )

  it.live("a chat on its next device has no copy, and an upload of the device before it is dropped", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const checkpoints = yield* Checkpoints.Service
      const chat = yield* setup
      yield* save(chat, "old")
      const late = yield* checkpoints.start(chat.caller, chat.sessionId)
      yield* put(late, "late")
      const next = yield* Seed.device(chat.ada, { name: "Mac mini", spaceIds: [chat.owner.spaceId] })
      yield* sql`update session_hand set state = 'leaving' where session_id = ${chat.sessionId}`
      yield* on(chat.sessionId, { placement: "device", deviceId: next })
      yield* checkpoints.finish(chat.caller, chat.sessionId, saved(late, "late"))
      expect((yield* checkpoints.start(chat.caller, chat.sessionId)).unless).toBeNull()
      expect(yield* copyOf(chat.sessionId)).toMatchObject({ key: null, fingerprint: null })
    }),
  )

  it.live("each failure makes the next copy wait longer, and an upload that nobody finished is a failure", () =>
    Effect.gen(function* () {
      const checkpoints = yield* Checkpoints.Service
      const chat = yield* setup
      const start = checkpoints.start(chat.caller, chat.sessionId)
      const isRefused = Effect.map(Effect.result(start), Result.isFailure)
      const fail = Effect.flatMap(start, (started) =>
        checkpoints.finish(chat.caller, chat.sessionId, { type: "failed", key: started.key, reason: "no" }),
      )
      yield* fail
      expect(yield* isRefused).toBe(true)
      yield* failedAgo(chat.sessionId, 2)
      yield* fail
      yield* failedAgo(chat.sessionId, 2)
      expect(yield* isRefused).toBe(true)
      yield* failedAgo(chat.sessionId, 5)
      yield* start
      expect(yield* isRefused).toBe(true)
    }),
  )

  it.live("a copy that a move reads stays until the move had its time, also after a newer copy", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const checkpoints = yield* Checkpoints.Service
      const chat = yield* setup
      const read = yield* save(chat, "read")
      expect(yield* checkpoints.pin(chat.sessionId)).toMatchObject(Option.some({ key: read.key, repositories: [] }))
      const newer = yield* save(chat, "newer")
      yield* checkpoints.release
      expect(new Set(yield* stored(chat.sessionId))).toEqual(new Set([read.key, newer.key]))
      yield* sql`update session_checkpoint set pinned_until = now() - interval '1 second'`
      yield* checkpoints.release
      expect(yield* stored(chat.sessionId)).toEqual([newer.key])
    }),
  )

  it.live("a copy goes at once when its owner turns copies off, removes the device or takes the space away", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const checkpoints = yield* Checkpoints.Service
      const chats = yield* Effect.all([setup, setup, setup, setup])
      const [off, removed, unshared, kept] = chats
      yield* Effect.forEach(chats, (chat) => save(chat, "copy"))
      yield* checkpoints.pin(off.sessionId)
      yield* sql`update device set keeps_checkpoints = false where id = ${off.deviceId}`
      yield* sql`update device set removed_at = now() where id = ${removed.deviceId}`
      yield* sql`delete from device_space where device_id = ${unshared.deviceId}`
      yield* checkpoints.release
      const objects = yield* Effect.forEach(chats, (chat) => stored(chat.sessionId))
      expect(objects.map((keys) => keys.length)).toEqual([0, 0, 0, 1])
      const rows = yield* Effect.forEach(chats, (chat) => copyOf(chat.sessionId))
      expect(rows.map(Boolean)).toEqual([false, false, false, true])
      expect(yield* copyOf(kept.sessionId)).toMatchObject({ fingerprint: "copy" })
    }),
  )

  it.live("an upload that ends after its copy was dropped leaves no object", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const checkpoints = yield* Checkpoints.Service
      const chat = yield* setup
      const late = yield* checkpoints.start(chat.caller, chat.sessionId)
      yield* sql`update device set keeps_checkpoints = false where id = ${chat.deviceId}`
      yield* checkpoints.release
      yield* put(late, "late")
      yield* checkpoints.finish(chat.caller, chat.sessionId, saved(late, "late"))
      expect(yield* stored(chat.sessionId)).toEqual([])
    }),
  )

  it.live(
    "the cleanup deletes copies of deleted chats and lost uploads, and keeps a copy and an upload that runs",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const checkpoints = yield* Checkpoints.Service
        const storage = yield* ObjectStorage.Service
        const chats = yield* Effect.all([setup, setup, setup])
        const [kept, gone, off] = chats
        yield* Effect.forEach(chats, (chat) => save(chat, "copy"))
        yield* Effect.promise(() =>
          storage.s3.send(
            new PutObjectCommand({ Bucket: storage.bucket, Key: `checkpoints/${kept.sessionId}/lost`, Body: "lost" }),
          ),
        )
        yield* sql`delete from agent_session where id = ${gone.sessionId}`
        yield* sql`update device set keeps_checkpoints = false where id = ${off.deviceId}`
        const objects = Effect.map(
          Effect.forEach(chats, (chat) => stored(chat.sessionId)),
          (each) => each.map((keys) => keys.length),
        )
        const now = yield* Clock.currentTimeMillis
        yield* checkpoints.sweep(new Date(now - Duration.toMillis(Checkpoints.uploadsEndWithin)))
        expect(yield* objects).toEqual([2, 1, 0])
        yield* checkpoints.sweep(new Date(now + Duration.toMillis(Checkpoints.uploadsEndWithin)))
        expect(yield* objects).toEqual([1, 0, 0])
        expect((yield* copyOf(kept.sessionId))?.key).toEqual((yield* stored(kept.sessionId)).at(0))
      }),
  )
})
