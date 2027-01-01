import { describe, expect } from "bun:test"
import { Database } from "bun:sqlite"
import { OpenCodeSync } from "@ren/opencode-transcript/opencode-sync"
import { SqliteStore } from "@ren/opencode-transcript/sqlite-store"
import { SyncClient } from "@ren/brain/testing"
import { BrainToken } from "@ren/brain-api/brain-token"
import { Sync } from "@ren/schema/sync"
import { Seed } from "@ren/core/testing"
import { Brain } from "@ren/schema/brain"
import { Deferred, Duration, Effect, Fiber, Layer, Option, Schema, Struct } from "effect"
import { TestClock } from "effect/testing"
import { join } from "node:path"
import { OpenCodeSyncTest } from "./lib/opencode-sync.js"
import { SyncTest } from "./lib/sync.js"

const it = { live: SyncTest.live }

describe("OpenCodeSync", () => {
  it.live("a revert while sync is late marks the reverted messages removed in Postgres", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      yield* host.turn(host.root)
      yield* host.turn(host.root)
      yield* sync.step()
      const before = yield* host.expectEqual
      const second = before.messages.filter((message) => message.type === "user")[1]
      if (!second) return yield* Effect.die(new Error("The second user message is missing"))
      yield* host.driver.revert(host.root, second.id)
      yield* sync.step()
      const after = yield* host.expectEqual
      expect(after.messages.map((message) => message.id)).not.toContain(second.id)
    }),
  )

  it.live("a second step with no change sends no request except checkpoints", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      yield* host.turn(host.root)
      yield* sync.step()
      host.proxy.clear()
      expect(yield* sync.step()).toEqual({ drained: true })
      expect(OpenCodeSyncTest.paths(host.proxy.requests)).toEqual([OpenCodeSyncTest.checkpoints])
    }),
  )

  it.live("a disk from before the index of its changes gets it, and sends nothing again", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      yield* host.turn(host.root)
      yield* sync.step()
      host.db.run("drop index ren_change_session")
      host.proxy.clear()
      expect(yield* sync.step()).toEqual({ drained: true })
      expect(OpenCodeSyncTest.paths(host.proxy.requests)).toEqual([OpenCodeSyncTest.checkpoints])
      expect(
        host.db.query("select name from sqlite_master where type = 'index' and tbl_name = 'ren_change'").all(),
      ).toEqual([{ name: "ren_change_session" }])
    }),
  )

  it.live("a claim that changes only time_suspended makes Ren show busy. A release makes Ren show idle", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      yield* host.turn(host.root)
      yield* sync.step()
      const suspend = (at: number | null) =>
        host.db.run("update session_v2 set time_suspended = ? where id = ?", [at, host.root])
      suspend(Date.now())
      yield* sync.step()
      expect(yield* SyncTest.status(host.root)).toBe("busy")
      suspend(null)
      yield* sync.step()
      expect(yield* SyncTest.status(host.root)).toBe("idle")
      yield* host.expectEqual
    }),
  )

  it.live(
    "Ren applies the commit, and the reply is lost. The next step commits again and sends no message again, and the one after it nothing",
    () =>
      Effect.gen(function* () {
        const host = yield* OpenCodeSyncTest.setup()
        const sync = yield* host.sync()
        yield* host.turn(host.root)
        host.proxy.once({ match: OpenCodeSyncTest.isCommit(host.root), fault: "lose" })
        expect(yield* sync.step()).toEqual({ drained: false, failed: true })
        host.proxy.clear()
        expect(yield* sync.step()).toEqual({ drained: true })
        expect(OpenCodeSyncTest.uploadedIds(host.proxy.requests, host.root)).toEqual([])
        expect(host.proxy.requests.filter(OpenCodeSyncTest.isCommit(host.root))).toHaveLength(1)
        host.proxy.clear()
        expect(yield* sync.step()).toEqual({ drained: true })
        expect(OpenCodeSyncTest.paths(host.proxy.requests)).toEqual([OpenCodeSyncTest.checkpoints])
        yield* host.expectEqual
      }),
  )

  it.live(
    "a message that OpenCode writes between the read of E and the read of L is in Postgres after the next step",
    () =>
      Effect.gen(function* () {
        const host = yield* OpenCodeSyncTest.setup()
        yield* host.turn(host.root)
        const written: { id: string | null } = { id: null }
        const columns = host.db
          .query<{ name: string }, []>("pragma table_info(session_message)")
          .all()
          .map((column) => column.name)
        const write = () => {
          const last = host.db
            .query<{ id: string; seq: number }, [string]>(
              "select id, seq from session_message where session_id = ? order by seq desc limit 1",
            )
            .get(host.root)
          if (!last) return
          const id = `msg_between_${last.seq}`
          const copied = columns.map((column) => (column === "id" || column === "seq" ? "?" : column)).join(", ")
          host.db.transaction(() => {
            host.db.run(
              `insert into session_message (${columns.join(", ")}) select ${copied} from session_message where id = ?`,
              [
                ...columns.flatMap((column): Array<string | number> => {
                  if (column === "id") return [id]
                  return column === "seq" ? [last.seq + 1] : []
                }),
                last.id,
              ],
            )
            host.db.run("update event_sequence set seq = ? where aggregate_id = ?", [last.seq + 1, host.root])
          })()
          written.id = id
        }
        const sync = yield* host.sync({
          store: {
            write: host.store.write,
            read: (read) =>
              host.store.read((query) =>
                read((sql, ...bindings) => {
                  const rows = [...query(sql, ...bindings)]
                  if (written.id === null && sql.includes("from event_sequence where")) write()
                  return rows
                }),
              ),
          },
        })
        yield* sync.step()
        const id = written.id
        if (id === null) return yield* Effect.die(new Error("The reader did not read E"))
        yield* sync.step()
        const synced = yield* host.expectEqual
        expect(synced.messages.map((message) => message.id)).toContain(id)
      }),
  )

  it.live("a prompt or a part written during commit keeps a flush from declaring the disk safe to clear", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      yield* host.turn(host.root)
      host.proxy.once({
        match: OpenCodeSyncTest.isCommit(host.root),
        before: () => Effect.runPromise(host.driver.prompt(host.root, "still waiting", { resume: false })),
      })
      expect((yield* sync.step()).drained).toBe(false)
      host.proxy.once({
        match: OpenCodeSyncTest.isCommit(host.root),
        before: async () => host.db.run("update session_part set data = json_set(data, '$.text', 'last edit')"),
      })
      expect((yield* sync.step()).drained).toBe(false)
      expect(yield* sync.step()).toEqual({ drained: true })
      expect((yield* SyncTest.inbox(host.root))[0]?.payload).toContain("still waiting")
      expect(JSON.stringify((yield* host.expectEqual).messages)).toContain("last edit")
    }),
  )

  it.live("a turn that ends during a save reaches Ren together with its last message, not before it", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      const script = OpenCodeSyncTest.stub.script({ hold: true, reply: "the last message" })
      yield* host.driver.prompt(host.root, script.marker)
      yield* Effect.promise(() => script.called())
      host.proxy.once({
        match: OpenCodeSyncTest.isBatch(host.root),
        before: () => {
          script.release()
          return Effect.runPromise(host.driver.wait(host.root))
        },
      })
      yield* sync.step()
      expect(yield* SyncTest.status(host.root)).toBe("busy")
      yield* sync.step()
      expect(yield* SyncTest.status(host.root)).toBe("idle")
      expect(JSON.stringify((yield* host.expectEqual).messages)).toContain("the last message")
    }),
  )

  it.live("a title change during a pass is in Postgres after the next step", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      yield* host.turn(host.root)
      host.proxy.once({
        match: OpenCodeSyncTest.isCommit(host.root),
        before: () => Effect.runPromise(host.driver.rename(host.root, "Renamed during the pass")),
      })
      yield* sync.step()
      yield* sync.step()
      const synced = yield* host.expectEqual
      expect(synced.sessions.map((session) => session.title)).toEqual(["Renamed during the pass"])
    }),
  )

  it.live("a raw NUL in a title reaches Postgres as U+FFFD, and the pass commits", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      yield* host.driver.rename(host.root, "a\u0000b")
      expect(yield* sync.step()).toEqual({ drained: true })
      expect((yield* SyncTest.remote(host.brain.id)).sessions.map((session) => session.title)).toEqual(["a\uFFFDb"])
    }),
  )

  it.live(
    "after a turn, a subagent and a shell command, each OpenCode table with rows is one that sync reads or one that Ren keeps out on purpose",
    () =>
      Effect.gen(function* () {
        const host = yield* OpenCodeSyncTest.setup()
        const child = OpenCodeSyncTest.stub.script()
        yield* host.turn(
          host.root,
          OpenCodeSyncTest.stub.script({
            reasoning: "Planning",
            tool: {
              name: "subagent",
              input: { agent: "general", description: "Look", prompt: `${child.marker} look` },
            },
          }),
        )
        yield* host.driver.shell(host.root, "echo shell")
        yield* host.driver.wait(host.root)
        const known = new Set([
          "session_v2",
          "session_message",
          "session_inbox",
          "event_sequence",
          "migration",
          "project",
          "worktree",
          "instruction_blob",
          "instruction_state",
          "kv",
          "space",
          "session_part",
        ])
        const filled = host.db
          .query<{ name: string }, []>("select name from sqlite_master where type = 'table'")
          .all()
          .map((table) => table.name)
          .filter((name) => host.db.query(`select 1 from "${name}" limit 1`).get() !== null)
        expect(filled.filter((name) => !known.has(name))).toEqual([])
        const storage = [
          {
            name: "session_v2",
            synced: Object.keys(Sync.OpenCodeSessionRow.fields),
            omitted: {
              fork_session_id: "A restored chat does not keep its fork lineage",
              fork_boundary: "A restored chat does not keep its fork lineage",
              share_url: "OpenCode sharing is not exposed by Ren",
              summary_diffs: "Whole patches are not part of the saved transcript",
              revert: "Synced separately as revertMessageId and revert",
              time_compacting: "In-flight compaction is restarted",
              time_busy: "When the running turn started belongs to the running host",
              resume_attempts: "Retry accounting belongs to the running host",
              doorbell: "A restored chat comes back quiet: its queue waits for the next prompt",
            },
          },
          {
            name: "session_message",
            synced: Object.keys(Sync.OpenCodeMessageRow.fields),
            omitted: {
              time_created: "Message times live in data",
              time_updated: "Message times live in data",
            },
          },
          {
            name: "session_inbox",
            synced: Object.keys(Sync.OpenCodeInboxRow.fields),
            omitted: { wake_on_restart: "OpenCode no longer reads it; the session's doorbell replaced it" },
          },
          {
            name: "event_sequence",
            synced: ["aggregate_id", "seq"],
            omitted: { owner_id: "The new host owns the restored aggregate" },
          },
          {
            name: "session_part",
            synced: ["message_id", "ordinal", "data"],
            omitted: {
              session_id: "Its message names the session",
              type: "The part's data has its type",
              call_id: "The part's data has its call",
              time_created: "Message times live in the message's data",
              time_updated: "Message times live in the message's data",
            },
          },
        ]
        for (const table of storage) {
          const actual = host.db
            .query<{ name: string }, []>(`pragma table_info(${table.name})`)
            .all()
            .map((column) => column.name)
            .toSorted()
          expect({ table: table.name, columns: actual }).toEqual({
            table: table.name,
            columns: [...table.synced, ...Object.keys(table.omitted)].toSorted(),
          })
        }
      }),
  )

  it.live("a message that OpenCode finishes during a pass syncs with the parts of the same moment", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      yield* host.turn(host.root)
      const message = host.db.query<{ id: string }, []>("select id from session_message where type = 'assistant'").get()
      if (!message) return yield* Effect.die(new Error("The turn has no answer"))
      const written = { count: 0 }
      const sync = yield* host.sync({
        store: {
          write: host.store.write,
          read: (evaluate) => {
            const value = host.store.read(evaluate)
            written.count += 1
            host.db.run("update session_message set data = json_set(data, '$.finish', ?) where id = ?", [
              `write ${written.count}`,
              message.id,
            ])
            host.db.run("update session_part set data = json_set(data, '$.text', ?) where message_id = ?", [
              `write ${written.count}`,
              message.id,
            ])
            return value
          },
        },
      })
      yield* sync.step()
      const synced = (yield* SyncTest.remote(host.root)).messages.find((row) => row.id === message.id)
      const data = Schema.decodeUnknownSync(
        Schema.fromJsonString(
          Schema.Struct({ finish: Schema.String, content: Schema.Array(Schema.Struct({ text: Schema.String })) }),
        ),
      )(synced?.data)
      expect(data.finish).toStartWith("write ")
      expect(data.content.map((part) => part.text)).toEqual([data.finish])
    }),
  )

  it.live("a commit records the OpenCode version that wrote the rows", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      yield* host.turn(host.root)
      const sync = yield* host.sync({ version: "2.10.0" })
      expect(yield* sync.step()).toEqual({ drained: true })
      expect(yield* SyncTest.harnessVersion(host.root)).toBe("2.10.0")
    }),
  )

  it.live("a session that OpenCode deletes during a pass does not commit, and the next step does not send it", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      const child = yield* host.create(host.root)
      host.proxy.once({
        match: OpenCodeSyncTest.isStart(child),
        before: () => Effect.runPromise(host.driver.remove(child)),
      })
      yield* sync.step()
      expect(host.proxy.requests.filter(OpenCodeSyncTest.isCommit(child))).toEqual([])
      host.proxy.clear()
      expect(yield* sync.step()).toEqual({ drained: true })
      expect(OpenCodeSyncTest.paths(host.proxy.requests).filter((path) => path.includes(child))).toEqual([])
    }),
  )

  it.live("with no OpenCode tables, the step is drained and sends no request", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const file = join(yield* OpenCodeSyncTest.folder, "empty.db")
      yield* Effect.promise(() => Bun.write(file, ""))
      const sync = yield* host.sync({ store: yield* SqliteStore.make(file) })
      expect(yield* sync.step()).toEqual({ drained: true })
      expect(host.proxy.requests).toEqual([])
    }),
  )

  it.live("a missing column stops the step before any request and logs an error. Ren gets no rows", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      yield* host.turn(host.root)
      const file = join(yield* OpenCodeSyncTest.folder, "old.db")
      host.db.run(`vacuum into '${file}'`)
      const old = new Database(file)
      old.run("alter table session_v2 drop column title")
      old.close()
      const sync = yield* host.sync({ store: yield* SqliteStore.make(file) })
      const captured = OpenCodeSyncTest.logs()
      const error = yield* Effect.flip(sync.step().pipe(Effect.provide(captured.layer)))
      expect(error.reason).toBe("incompatible")
      expect(captured.messages.filter((message) => message.includes("session_v2.title"))).toHaveLength(1)
      expect(host.proxy.requests).toEqual([])
      expect(yield* SyncTest.remote(host.brain.id)).toEqual({ sessions: [], messages: [] })
    }),
  )

  it.live(
    "a busy session gets no second pass before the O4 limit. The pass after the turn ends has no delay. After a restart, the first step does a pass at once. Use TestClock",
    () =>
      Effect.gen(function* () {
        const host = yield* OpenCodeSyncTest.setup()
        const clock = yield* Layer.build(TestClock.layer())
        const step = (sync: OpenCodeSync.Interface) => sync.step().pipe(Effect.provideContext(clock))
        const passed = Effect.fnUntraced(function* (sync: OpenCodeSync.Interface) {
          host.proxy.clear()
          const result = yield* step(sync)
          return { ...result, passed: host.proxy.requests.some(OpenCodeSyncTest.isCommit(host.root)) }
        })
        const first = yield* host.sync()
        const script = OpenCodeSyncTest.stub.script({ hold: true })
        yield* host.driver.prompt(host.root, script.marker)
        yield* Effect.promise(() => script.called())
        expect(yield* passed(first)).toEqual({ drained: true, passed: true })
        expect(yield* SyncTest.status(host.root)).toBe("busy")
        const interval = Duration.toMillis(OpenCodeSync.busyInterval)
        yield* host.driver.rename(host.root, "One")
        expect(yield* passed(first)).toEqual({ drained: false, throttledUntil: interval, passed: false })
        expect(OpenCodeSyncTest.paths(host.proxy.requests)).toEqual([OpenCodeSyncTest.checkpoints])
        yield* TestClock.adjust(OpenCodeSync.busyInterval).pipe(Effect.provideContext(clock))
        expect(yield* passed(first)).toEqual({ drained: true, passed: true })
        yield* host.driver.rename(host.root, "Two")
        expect(yield* passed(first)).toEqual({ drained: false, throttledUntil: 2 * interval, passed: false })
        const restarted = yield* host.sync()
        expect(yield* passed(restarted)).toEqual({ drained: true, passed: true })
        script.release()
        yield* host.driver.wait(host.root)
        expect(yield* passed(restarted)).toEqual({ drained: true, passed: true })
        expect(yield* SyncTest.status(host.root)).toBe("idle")
        yield* host.expectEqual
      }),
    60_000,
  )

  it.live(
    "Ren refuses an unknown root. The host logs it one time and does not send it or its children again in that process",
    () =>
      Effect.gen(function* () {
        const host = yield* OpenCodeSyncTest.setup()
        const sync = yield* host.sync()
        const unknown = yield* host.create()
        const child = yield* host.create(unknown)
        const captured = OpenCodeSyncTest.logs()
        expect(yield* sync.step().pipe(Effect.provide(captured.layer))).toEqual({ drained: true })
        yield* host.driver.rename(unknown, "Changed")
        yield* host.driver.rename(child, "Changed")
        expect(yield* sync.step().pipe(Effect.provide(captured.layer))).toEqual({ drained: true })
        expect(captured.messages.filter((message) => message.includes(unknown))).toHaveLength(1)
        expect(OpenCodeSyncTest.paths(host.proxy.requests).filter((path) => path.includes(unknown))).toEqual([
          OpenCodeSyncTest.uploads(unknown),
        ])
        expect(OpenCodeSyncTest.paths(host.proxy.requests).filter((path) => path.includes(child))).toEqual([])
      }),
  )

  it.live(
    "Ren refuses a child because the pass of its parent failed. The next step sends the child again, and Ren adopts it",
    () =>
      Effect.gen(function* () {
        const host = yield* OpenCodeSyncTest.setup()
        const sync = yield* host.sync()
        const child = yield* host.create(host.root)
        const grandchild = yield* host.create(child)
        host.proxy.once({ match: OpenCodeSyncTest.isStart(child), fault: "fail" })
        expect(yield* sync.step()).toEqual({ drained: false, failed: true })
        expect(host.proxy.requests.filter(OpenCodeSyncTest.isStart(grandchild))).toHaveLength(1)
        expect(host.proxy.requests.filter(OpenCodeSyncTest.isCommit(grandchild))).toEqual([])
        expect(yield* sync.step()).toEqual({ drained: true })
        const synced = yield* host.expectEqual
        expect(synced.sessions.map((session) => String(session.id)).toSorted()).toEqual(
          [host.root, child, grandchild].map(String).toSorted(),
        )
      }),
  )

  it.live(
    "one step syncs a root, a child, and a grandchild that Ren does not have, with each parent before its children",
    () =>
      Effect.gen(function* () {
        const host = yield* OpenCodeSyncTest.setup()
        const sync = yield* host.sync()
        const child = yield* host.create(host.root)
        const grandchild = yield* host.create(child)
        yield* host.turn(grandchild)
        yield* host.turn(child)
        expect(yield* sync.step()).toEqual({ drained: true })
        expect(
          OpenCodeSyncTest.paths(host.proxy.requests).filter((path) =>
            [host.root, child, grandchild].some((id) => path === OpenCodeSyncTest.uploads(id)),
          ),
        ).toEqual([
          OpenCodeSyncTest.uploads(host.root),
          OpenCodeSyncTest.uploads(child),
          OpenCodeSyncTest.uploads(grandchild),
        ])
        yield* host.expectEqual
      }),
  )

  it.live("a step during the load of a chat does not save it before its queue is back", () =>
    Effect.gen(function* () {
      const source = yield* OpenCodeSyncTest.setup()
      yield* source.turn(source.root)
      yield* source.driver.prompt(source.root, "Queued", { resume: false })
      const saved = yield* source.sync()
      expect(yield* saved.step()).toEqual({ drained: true })
      const queued = yield* SyncTest.inbox(source.root)
      const target = yield* source.replacement
      const sync = yield* target.sync()
      const imported = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const load = yield* sync
        .restore({
          sessionId: source.root,
          exists: target.brain.transcript.has,
          start: () => Effect.void,
          import: (data) =>
            target.brain.transcript
              .restore(Struct.assign(data, { chat: Struct.assign(data.chat, { inbox: [] }) }))
              .pipe(
                Effect.andThen(Deferred.succeed(imported, undefined)),
                Effect.andThen(Deferred.await(release)),
                Effect.andThen(target.brain.transcript.restore(data)),
              ),
        })
        .pipe(Effect.forkChild)
      yield* Deferred.await(imported)
      source.proxy.clear()
      expect((yield* sync.step()).drained).toBe(false)
      expect(source.proxy.requests.filter(OpenCodeSyncTest.isStart(source.root))).toEqual([])
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(load)
      expect(yield* sync.step()).toEqual({ drained: true })
      expect((yield* SyncTest.inbox(source.root)).map((row) => row.id)).toEqual(queued.map((row) => row.id))
    }),
  )

  it.live(
    "a brain token that expires during a pass stops the pass. The next step with a new token gives an equal result",
    () =>
      Effect.gen(function* () {
        const host = yield* OpenCodeSyncTest.setup()
        const sync = yield* host.sync()
        yield* host.turn(host.root)
        const expired = yield* OpenCodeSyncTest.tokenFor(
          host.brain.id,
          host.owner.organizationId,
          -(BrainToken.toleranceSeconds + 60),
        )
        host.proxy.once({
          match: OpenCodeSyncTest.isBatch(host.root),
          before: () => Promise.resolve((host.token.value = expired)),
        })
        expect(yield* sync.step()).toEqual({ drained: false, failed: true })
        expect(host.proxy.requests.filter(OpenCodeSyncTest.isCommit(host.root))).toHaveLength(1)
        expect((yield* SyncTest.remote(host.brain.id)).sessions).toEqual([])
        host.token.value = yield* OpenCodeSyncTest.tokenFor(host.brain.id, host.owner.organizationId, 600)
        expect(yield* sync.step()).toEqual({ drained: true })
        yield* host.expectEqual
      }),
  )

  it.live(
    "after the deadline of a step, a pass that started finishes, no new pass starts, and the step is not drained",
    () =>
      Effect.gen(function* () {
        const host = yield* OpenCodeSyncTest.setup()
        const sync = yield* host.sync()
        const child = yield* host.create(host.root)
        const clock = yield* Layer.build(TestClock.layer())
        const reached = Promise.withResolvers<void>()
        const release = Promise.withResolvers<void>()
        host.proxy.once({
          match: OpenCodeSyncTest.isCommit(host.root),
          before: () => {
            reached.resolve()
            return release.promise
          },
        })
        const step = yield* sync.step({ deadline: 1000 }).pipe(Effect.provideContext(clock), Effect.forkChild)
        yield* Effect.promise(() => reached.promise)
        yield* TestClock.adjust("2 seconds").pipe(Effect.provideContext(clock))
        release.resolve()
        expect(yield* Fiber.join(step)).toEqual({ drained: false })
        expect(host.proxy.requests.filter(OpenCodeSyncTest.isCommit(host.root))).toHaveLength(1)
        expect(host.proxy.requests.filter(OpenCodeSyncTest.isStart(child))).toEqual([])
        expect(yield* sync.step()).toEqual({ drained: true })
        yield* host.expectEqual
      }),
  )
  it.live(
    "a crash during the restore of one chat leaves only its chats marked: the next step uploads the others and skips them",
    () =>
      Effect.gen(function* () {
        const host = yield* OpenCodeSyncTest.setup()
        const sync = yield* host.sync()
        const other = yield* host.create()
        yield* Seed.session(
          { ...host.owner, brainId: Brain.ofSession(OpenCodeSyncTest.renId(host.root)) },
          { sessionId: OpenCodeSyncTest.renId(other) },
        )
        const child = yield* host.create(host.root)
        expect(yield* sync.step()).toEqual({ drained: true })
        const restoring = yield* sync
          .restore({
            sessionId: OpenCodeSyncTest.renId(host.root),
            exists: () => Effect.succeed(false),
            start: () => Effect.void,
            import: () => Effect.die(new Error("the brain stops during the restore")),
          })
          .pipe(Effect.exit)
        expect(restoring._tag).toBe("Failure")
        expect([...host.host.restoring]).toEqual([host.root, child])
        yield* Effect.forEach([host.root, child, other], (id) => host.driver.rename(id, "Changed"))
        host.proxy.clear()
        expect((yield* sync.step()).drained).toBe(false)
        expect(host.proxy.requests.filter(OpenCodeSyncTest.isStart(other))).toHaveLength(1)
        expect(host.proxy.requests.filter(OpenCodeSyncTest.isStart(host.root))).toEqual([])
        expect(host.proxy.requests.filter(OpenCodeSyncTest.isStart(child))).toEqual([])
      }),
  )

  it.live("an edit of one message sends that message and no other", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      yield* host.turn(host.root)
      yield* host.turn(host.root)
      expect(yield* sync.step()).toEqual({ drained: true })
      const edited = (yield* host.expectEqual).messages.find((message) => message.type === "assistant")
      if (!edited) return yield* Effect.die(new Error("The turn has no answer"))
      host.db.run("update session_part set data = json_set(data, '$.text', 'edited') where message_id = ?", [edited.id])
      yield* host.driver.rename(host.root, "Edited")
      host.proxy.clear()
      expect(yield* sync.step()).toEqual({ drained: true })
      expect(OpenCodeSyncTest.uploadedIds(host.proxy.requests, host.root)).toEqual([edited.id])
      expect(JSON.stringify((yield* host.expectEqual).messages)).toContain("edited")
    }),
  )

  it.live(
    "a person's message that waits during a turn is saved at the next step, before the limit of a busy chat",
    () =>
      Effect.gen(function* () {
        const host = yield* OpenCodeSyncTest.setup()
        const sync = yield* host.sync()
        const script = OpenCodeSyncTest.stub.script({ hold: true })
        yield* Effect.addFinalizer(() => Effect.sync(script.release))
        yield* host.driver.prompt(host.root, script.marker)
        yield* Effect.promise(() => script.called())
        expect(yield* sync.step()).toEqual({ drained: true })
        yield* host.driver.prompt(host.root, "Also this", { delivery: "queue" })
        expect(yield* sync.step()).toEqual({ drained: true })
        expect((yield* SyncTest.inbox(host.root)).map((row) => row.payload)).toEqual([
          expect.stringContaining("Also this"),
        ])
      }),
  )

  it.live("a save that hangs does not hold up the load of another chat", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      const other = OpenCodeSyncTest.renId(yield* host.create())
      yield* Seed.session({ ...host.owner, brainId: Brain.ofSession(host.root) }, { sessionId: other })
      yield* host.turn(other)
      yield* host.driver.prompt(other, "waiting on disk", { resume: false })
      expect(yield* sync.step()).toEqual({ drained: true })
      const before = yield* SyncTest.remote(other)
      yield* host.driver.remove(other)
      yield* host.turn(host.root)
      const reached = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      yield* Effect.addFinalizer(() => Effect.sync(release.resolve))
      host.proxy.once({
        match: OpenCodeSyncTest.isCommit(host.root),
        before: () => {
          reached.resolve()
          return release.promise
        },
      })
      const step = yield* sync.step().pipe(Effect.forkChild)
      yield* Effect.promise(() => reached.promise)
      const loaded = yield* sync.afterMigration.pipe(
        Effect.andThen(
          sync.restore({
            sessionId: other,
            exists: host.brain.transcript.has,
            start: host.brain.transcript.start,
            import: host.brain.transcript.restore,
          }),
        ),
        Effect.timeoutOption("2 seconds"),
      )
      expect(Option.isSome(loaded)).toBe(true)
      expect(yield* host.brain.transcript.has(other)).toBe(true)
      release.resolve()
      yield* Fiber.join(step)
      expect(yield* sync.step()).toEqual({ drained: true })
      expect((yield* SyncTest.remote(other)).messages.map((row) => row.id)).toEqual(
        before.messages.map((row) => row.id),
      )
      expect((yield* SyncTest.inbox(other))[0]?.payload).toContain("waiting on disk")
    }),
  )

  it.live(
    "a brain that dies between the import of a chat and its queue has the queued messages after the next load",
    () =>
      Effect.gen(function* () {
        const source = yield* OpenCodeSyncTest.setup()
        const saved = yield* source.sync()
        yield* source.turn(source.root)
        yield* source.driver.prompt(source.root, "Queued", { resume: false })
        expect(yield* saved.step()).toEqual({ drained: true })
        const queued = yield* SyncTest.inbox(source.root)
        expect(queued).toHaveLength(1)
        const target = yield* source.replacement
        const sync = yield* target.sync()
        const load = (restore: typeof target.brain.transcript.restore) =>
          sync.restore({
            sessionId: source.root,
            exists: target.brain.transcript.has,
            start: () => Effect.void,
            import: restore,
          })
        const died = yield* load((data) =>
          target.brain.transcript
            .restore(Struct.assign(data, { chat: Struct.assign(data.chat, { inbox: [] }) }))
            .pipe(Effect.andThen(Effect.die(new Error("the brain dies before the queue is back")))),
        ).pipe(Effect.exit)
        expect(died._tag).toBe("Failure")
        yield* load(target.brain.transcript.restore)
        expect(yield* sync.step()).toEqual({ drained: true })
        expect((yield* SyncTest.inbox(source.root)).map((row) => row.id)).toEqual(queued.map((row) => row.id))
      }),
  )

  it.live("a save that hangs ends at its limit, and the chats beside it are saved before that", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      const other = OpenCodeSyncTest.renId(yield* host.create())
      yield* Seed.session({ ...host.owner, brainId: Brain.ofSession(host.root) }, { sessionId: other })
      const clock = yield* Layer.build(TestClock.layer())
      const reached = Promise.withResolvers<void>()
      const saved = Promise.withResolvers<void>()
      const answered = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      yield* Effect.addFinalizer(() => Effect.sync(release.resolve))
      host.proxy.once({
        match: OpenCodeSyncTest.isCommit(host.root),
        after: () => answered.resolve(),
        before: () => {
          reached.resolve()
          return release.promise
        },
      })
      host.proxy.once({ match: OpenCodeSyncTest.isCommit(other), after: () => saved.resolve() })
      const step = yield* sync.step().pipe(Effect.provideContext(clock), Effect.forkChild)
      yield* Effect.promise(() => Promise.all([reached.promise, saved.promise]))
      yield* TestClock.adjust(SyncClient.renAnswersWithin).pipe(Effect.provideContext(clock))
      expect(yield* Fiber.join(step)).toEqual({ drained: false, failed: true })
      release.resolve()
      yield* Effect.promise(() => answered.promise)
      expect(yield* sync.step()).toEqual({ drained: true })
      yield* host.expectEqual
    }),
  )

  it.live("a first save of many batches on a slow line ends, although each step has a limit", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      yield* host.turn(host.root)
      const answer = host.db.query<{ id: string }, []>("select id from session_message where type = 'assistant'").get()
      if (!answer) return yield* Effect.die(new Error("The turn has no answer"))
      host.db.run("update session_part set data = json_set(data, '$.text', ?)", ["a".repeat(600_000)])
      const copies = Array.from({ length: 5 }, (_, index) => `msg_copy_${index}`)
      OpenCodeSyncTest.copyMessage(host.db, answer.id, copies)
      const clock = yield* Layer.build(TestClock.layer())
      const slow = (): void =>
        host.proxy.once({
          match: OpenCodeSyncTest.isBatch(host.root),
          before: () => {
            slow()
            return Effect.runPromise(TestClock.adjust("18 seconds").pipe(Effect.provideContext(clock)))
          },
        })
      slow()
      const steps = yield* Effect.forEach(Array.from({ length: 5 }), () =>
        sync.step().pipe(
          Effect.catchTag("OpenCodeSync.SyncError", () => Effect.succeed({ drained: false, failed: true })),
          Effect.provideContext(clock),
        ),
      )
      expect(steps.at(-1)).toEqual({ drained: true })
      expect(steps.filter((step) => step.failed)).toEqual([])
      expect((yield* host.expectEqual).messages.map((message) => message.id)).toContain("msg_copy_4")
      const sent = OpenCodeSyncTest.uploadedIds(host.proxy.requests, host.root)
      expect(sent).toHaveLength(new Set(sent).size)
    }),
  )

  it.live("a new prompt in another chat reaches Ren while a previous save is stalled", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      const other = yield* host.create()
      yield* Seed.session({ ...host.owner, brainId: Brain.ofSession(host.root) }, { sessionId: other })
      expect(yield* sync.step()).toEqual({ drained: true })
      yield* host.driver.rename(host.root, "Waiting")
      const entered = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      yield* Effect.addFinalizer(() => Effect.sync(release.resolve))
      host.proxy.once({
        match: OpenCodeSyncTest.isCommit(host.root),
        before: () => {
          entered.resolve()
          return release.promise
        },
      })
      const first = yield* sync.step().pipe(Effect.forkChild)
      yield* Effect.promise(() => entered.promise)
      yield* host.driver.prompt(other, "Save now", { resume: false })
      const sent = yield* sync.step({ sessionId: other }).pipe(Effect.timeoutOption("2 seconds"))
      expect(sent).toEqual(Option.some({ drained: true }))
      expect((yield* SyncTest.inbox(other)).map((row) => row.payload)).toEqual([expect.stringContaining("Save now")])
      release.resolve()
      expect(yield* Fiber.join(first)).toEqual({ drained: false })
      expect(yield* sync.step()).toEqual({ drained: true })
    }),
  )

  const rebuild = (
    host: Effect.Success<ReturnType<typeof OpenCodeSyncTest.setup>>,
    table: string,
    options: { readonly keepsOld?: boolean; readonly cascades?: boolean } = {},
  ) => {
    const created = host.db.query<{ sql: string }, [string]>("select sql from sqlite_master where name = ?").get(table)
    if (!created) throw new Error(`OpenCode has no table ${table}`)
    host.db.run(`pragma foreign_keys = ${options.cascades ? "on" : "off"}`)
    host.db.transaction(() => {
      host.db.run(created.sql.replace(table, `new_${table}`))
      host.db.run(`insert into new_${table} select * from ${table}`)
      host.db.run(options.keepsOld ? `alter table ${table} rename to old_${table}` : `drop table ${table}`)
      host.db.run(`alter table new_${table} rename to ${table}`)
    })()
  }

  it.live("a delete and its cascade remove only that message from Ren's copy, and send no other", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      yield* host.turn(host.root)
      yield* host.turn(host.root)
      expect(yield* sync.step()).toEqual({ drained: true })
      const answer = (yield* host.expectEqual).messages.find((message) => message.type === "assistant")
      host.db.run("pragma foreign_keys = on")
      host.db.run("delete from session_message where id = ?", [answer?.id ?? ""])
      host.proxy.clear()
      expect(yield* sync.step()).toEqual({ drained: true })
      yield* host.expectEqual
      expect(OpenCodeSyncTest.uploadedIds(host.proxy.requests, host.root)).toEqual([])
    }),
  )

  for (const options of [{}, { keepsOld: true }])
    it.live(
      `edits and deletes after a table was rebuilt${options.keepsOld ? ", with the old one kept beside it," : ""} reach Ren, although its triggers are gone`,
      () =>
        Effect.gen(function* () {
          const host = yield* OpenCodeSyncTest.setup()
          const sync = yield* host.sync()
          yield* host.turn(host.root)
          yield* host.turn(host.root)
          expect(yield* sync.step()).toEqual({ drained: true })
          const [first, second] = (yield* host.expectEqual).messages.filter((message) => message.type === "assistant")
          rebuild(host, "session_message", options)
          rebuild(host, "session_part", options)
          host.db.run("update session_message set data = json_set(data, '$.finish', 'edited') where id = ?", [
            first?.id ?? "",
          ])
          host.db.run("delete from session_part where message_id = ?", [second?.id ?? ""])
          host.db.run("delete from session_message where id = ?", [second?.id ?? ""])
          expect(yield* sync.step()).toEqual({ drained: true })
          yield* host.expectEqual
          host.db.run("update session_message set data = json_set(data, '$.finish', 'again') where id = ?", [
            first?.id ?? "",
          ])
          expect(yield* sync.step()).toEqual({ drained: true })
          expect(JSON.stringify((yield* host.expectEqual).messages)).toContain("again")
        }),
    )

  for (const table of ["session_message", "session_part", "session_v2", "session_inbox"])
    it.live(`rebuilding ${table} preserves unsaved messages, parts and queued prompts across a restart`, () =>
      Effect.gen(function* () {
        const host = yield* OpenCodeSyncTest.setup()
        const sync = yield* host.sync()
        yield* host.turn(host.root)
        yield* host.driver.prompt(host.root, "Queued", { resume: false })
        expect(yield* sync.step()).toEqual({ drained: true })
        const before = yield* SyncTest.remote(host.root)
        yield* host.driver.prompt(host.root, "Not saved yet", { resume: false })
        host.db.run("update session_part set data = json_set(data, '$.text', 'unsaved answer')")
        const snapshot = () =>
          ["session_message", "session_part", "session_inbox"].map((name) =>
            host.db.query(`select * from ${name} order by rowid`).all(),
          )
        const unsaved = snapshot()
        yield* sync.beforeMigration
        rebuild(host, table, { cascades: true })
        host.proxy.clear()
        expect(yield* sync.step()).toEqual({ drained: false })
        expect(host.proxy.requests).toEqual([])
        const restarted = yield* host.sync()
        yield* restarted.beforeMigration
        yield* restarted.afterMigration
        expect(snapshot()).toEqual(unsaved)
        expect((yield* SyncTest.remote(host.root)).messages).toEqual(before.messages)
        expect(yield* restarted.step()).toEqual({ drained: true })
        const after = yield* host.expectEqual
        expect(after.messages.map((message) => message.id)).toEqual(before.messages.map((message) => message.id))
        expect(JSON.stringify(after.messages)).toContain("unsaved answer")
        expect((yield* SyncTest.inbox(host.root)).map((row) => row.payload)).toEqual([
          expect.stringContaining("Queued"),
          expect.stringContaining("Not saved yet"),
        ])
      }),
    )

  it.live("repair after a cascade copies compatible columns and retains the backup until a retry can succeed", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      yield* host.turn(host.root)
      yield* sync.beforeMigration
      rebuild(host, "session_message", { cascades: true })
      host.db.run("drop index if exists session_part_call_id_idx")
      host.db.run("alter table session_part drop column call_id")
      host.db.run("alter table session_part add column missing text not null")
      expect((yield* sync.afterMigration.pipe(Effect.exit))._tag).toBe("Failure")
      expect(yield* sync.step()).toEqual({ drained: false })
      expect(host.db.query("select data from ren_held_session_part").all()).toHaveLength(1)
      host.db.run("alter table session_part drop column missing")
      const restarted = yield* host.sync()
      yield* restarted.afterMigration
      expect(yield* restarted.step()).toEqual({ drained: true })
      expect(JSON.stringify((yield* host.expectEqual).messages)).toContain("stub reply")
    }),
  )

  it.live("a brain that dies between any two steps of a save saves the same after it starts again", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      yield* host.turn(host.root)
      yield* host.turn(host.root)
      yield* (yield* host.sync()).step()
      const answers = (yield* host.expectEqual).messages.filter((message) => message.type === "assistant")
      const deaths = [
        { match: OpenCodeSyncTest.isStart(host.root), fault: "fail" as const },
        { match: OpenCodeSyncTest.isStart(host.root), fault: "lose" as const },
        { match: OpenCodeSyncTest.isBatch(host.root), fault: "fail" as const },
        { match: OpenCodeSyncTest.isBatch(host.root), fault: "lose" as const },
        { match: OpenCodeSyncTest.isCommit(host.root), fault: "fail" as const },
        { match: OpenCodeSyncTest.isCommit(host.root), fault: "lose" as const },
      ]
      yield* Effect.forEach(
        deaths,
        (death, index) =>
          Effect.gen(function* () {
            const removed = index === 0 ? answers[0]?.id : `msg_step_${index - 1}`
            if (!removed) return yield* Effect.die(new Error("There is no message to remove"))
            host.db.transaction(() => {
              host.db.run("delete from session_message where id = ?", [removed])
              host.db.run("update session_message set data = json_set(data, '$.finish', ?) where id = ?", [
                `death ${index}`,
                answers[1]?.id ?? "",
              ])
            })()
            OpenCodeSyncTest.copyMessage(host.db, answers[1]?.id ?? "", [`msg_step_${index}`])
            host.proxy.once(death)
            expect(yield* (yield* host.sync()).step()).toEqual({ drained: false, failed: true })
            expect(yield* (yield* host.sync()).step()).toEqual({ drained: true })
            yield* host.expectEqual
          }),
        { discard: true },
      )
    }),
  )

  it.live("two saves of a chat at the same time, with a change between them, leave Ren's copy equal", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const [one, two] = [yield* host.sync(), yield* host.sync()]
      yield* host.turn(host.root)
      const answer = host.db.query<{ id: string }, []>("select id from session_message where type = 'assistant'").get()
      if (!answer) return yield* Effect.die(new Error("The turn has no answer"))
      const edit = (text: string) =>
        host.db.run("update session_part set data = json_set(data, '$.text', ?) where message_id = ?", [
          text,
          answer.id,
        ])
      yield* one.step()
      edit("first")
      const reached = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      yield* Effect.addFinalizer(() => Effect.sync(release.resolve))
      host.proxy.once({
        match: OpenCodeSyncTest.isCommit(host.root),
        before: () => {
          reached.resolve()
          return release.promise
        },
      })
      const late = yield* one.step().pipe(Effect.forkChild)
      yield* Effect.promise(() => reached.promise)
      edit("second")
      expect(yield* two.step()).toEqual({ drained: true })
      yield* host.expectEqual
      edit("third")
      release.resolve()
      expect(yield* Fiber.join(late)).toEqual({ drained: false, failed: true })
      expect(yield* one.step()).toEqual({ drained: true })
      expect(JSON.stringify((yield* host.expectEqual).messages)).toContain("third")
    }),
  )

  it.live("an incremental commit includes the complete list an older server needs for deletions", () =>
    Effect.gen(function* () {
      const host = yield* OpenCodeSyncTest.setup()
      const sync = yield* host.sync()
      yield* host.turn(host.root)
      yield* host.turn(host.root)
      yield* sync.step()
      const answer = (yield* host.expectEqual).messages.find((message) => message.type === "assistant")
      if (!answer) return yield* Effect.die(new Error("The turn has no answer"))
      host.db.run("delete from session_message where id = ?", [answer.id])
      host.proxy.clear()
      expect(yield* sync.step()).toEqual({ drained: true })
      const after = yield* host.expectEqual
      const commit = host.proxy.requests.find(OpenCodeSyncTest.isCommit(host.root))
      const body = Schema.fromJsonString(
        Schema.Struct({ ids: Schema.Array(Schema.String), deletedIds: Schema.Array(Schema.String) }),
      )
      expect(Schema.decodeUnknownSync(body)(new TextDecoder().decode(commit?.body))).toEqual({
        ids: after.messages.map((message) => message.id),
        deletedIds: [answer.id],
      })
    }),
  )

  it.live("Ren keeps a message that a brain could not load, also when the brain has to send its list again", () =>
    Effect.gen(function* () {
      const source = yield* OpenCodeSyncTest.setup()
      yield* source.turn(source.root)
      yield* source.turn(source.root)
      yield* (yield* source.sync()).step()
      const before = yield* source.expectEqual
      const lost = before.messages.find((message) => message.type === "assistant")
      if (!lost) return yield* Effect.die(new Error("The turn has no answer"))
      const target = yield* source.replacement
      const sync = yield* target.sync()
      yield* sync.restore({
        sessionId: source.root,
        exists: target.brain.transcript.has,
        start: () => Effect.void,
        import: (data) =>
          target.brain.transcript.restore({
            ...data,
            messages: data.messages.filter((message) => message.id !== lost.id),
          }),
      })
      const ids = Effect.map(SyncTest.remote(source.root), (rows) =>
        rows.messages.map((message) => message.id).toSorted(),
      )
      const all = before.messages.map((message) => message.id).toSorted()
      expect(yield* sync.step()).toEqual({ drained: true })
      expect(yield* ids).toEqual(all)
      target.db.run("drop trigger ren_change_message_delete")
      expect(yield* sync.step()).toEqual({ drained: true })
      expect(yield* ids).toEqual(all)
      const last = all.find((id) => id !== lost.id)
      target.db.run("delete from session_message where id = ?", [last ?? ""])
      expect(yield* sync.step()).toEqual({ drained: true })
      expect(yield* ids).toEqual(all.filter((id) => id !== last))
    }),
  )

  it.live("losing the first commit and the disk does not erase batches that reached Ren", () =>
    Effect.gen(function* () {
      const source = yield* OpenCodeSyncTest.setup()
      yield* source.turn(source.root)
      const original = yield* source.sync()
      source.proxy.once({ match: OpenCodeSyncTest.isCommit(source.root), fault: "fail" })
      expect(yield* original.step()).toEqual({ drained: false, failed: true })
      const saved = yield* SyncTest.remote(source.root)
      expect(saved.messages.length).toBeGreaterThan(0)
      expect(saved.sessions).toHaveLength(0)
      const target = yield* source.replacement
      const replacement = yield* target.sync()
      yield* replacement.restore({
        sessionId: source.root,
        exists: target.brain.transcript.has,
        start: target.brain.transcript.start,
        import: target.brain.transcript.restore,
      })
      expect(yield* replacement.step()).toEqual({ drained: true })
      expect((yield* SyncTest.remote(source.root)).messages).toEqual(saved.messages)
    }),
  )
})
