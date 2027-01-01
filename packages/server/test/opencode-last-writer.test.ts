import { expect } from "bun:test"
import type { Database as Sqlite } from "bun:sqlite"
import { Seed } from "@ren/core/testing"
import { Brain } from "@ren/schema/brain"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { Effect, Exit, Fiber, Struct } from "effect"
import { OpenCodeSyncTest } from "./lib/opencode-sync.js"
import { SyncTest } from "./lib/sync.js"

type Disk = Pick<Effect.Success<ReturnType<typeof OpenCodeSyncTest.setup>>, "brain">

const requestOf = (disk: Disk, sessionId: Session.ID) => ({
  sessionId,
  exists: disk.brain.transcript.has,
  start: disk.brain.transcript.start,
  import: disk.brain.transcript.restore,
})

const ids = (rows: ReadonlyArray<{ readonly id: string }>) => rows.map((row) => row.id).toSorted()

const messagesOn = (db: Sqlite) => ids(db.query<{ id: string }, []>("select id from session_message").all())

const queueOn = (db: Sqlite) =>
  ids(db.query<{ id: string }, []>("select id from session_inbox where type = 'user'").all())

const aside = (db: Sqlite, table: string) =>
  db
    .query<{ name: string }, [string]>("select name from sqlite_master where name like 'ren_aside_%' || ?")
    .all(table)
    .flatMap((found) => db.query<Record<string, unknown>, []>(`select * from ${found.name}`).all())

// oxlint-disable-next-line ren/no-comments -- Two disks with the same chat, and the second one starts as a later generation. Both saved nothing since the copy.
const twoDisks = Effect.fnUntraced(function* (options: { readonly queued?: boolean } = {}) {
  const source = yield* OpenCodeSyncTest.setup()
  const root = source.root
  const first = yield* source.sync()
  yield* source.turn(root)
  if (options.queued) yield* source.driver.prompt(root, "held", { delivery: "queue", resume: false })
  expect(yield* first.step()).toEqual({ drained: true })
  const disk = yield* source.copy
  const sync = yield* disk.sync({ generation: 2 })
  const remote = Effect.all({ rows: SyncTest.remote(root), queue: SyncTest.inbox(root) })
  const works = Effect.gen(function* () {
    const model = OpenCodeSyncTest.stub.script()
    yield* disk.brain.driver.prompt(root, model.marker)
    yield* Effect.promise(() => model.called()).pipe(Effect.timeout("5 seconds"))
    yield* disk.brain.driver.wait(root)
    expect(yield* sync.step()).toEqual({ drained: true })
    expect(JSON.stringify((yield* remote).rows.messages)).toContain(model.marker)
  })
  return { source, root, first, disk, sync, remote, works, request: requestOf(disk, root) }
})

for (const edit of ["nothing", "a message", "the title", "the queue"])
  SyncTest.live(
    `an old disk with ${edit} changed takes Ren's copy, keeps its own aside, and works again`,
    () =>
      Effect.gen(function* () {
        const test = yield* twoDisks({ queued: true })
        const db = test.disk.db
        const held = yield* Effect.fromNullishOr((yield* test.remote).queue.at(0))
        if (edit === "a message") {
          db.run("update session_part set data = json_set(data, '$.text', 'edited here') where type = 'text'")
          test.source.db.run(
            "update session_part set data = json_set(data, '$.text', 'edited there') where type = 'text'",
          )
        }
        if (edit === "the title") yield* test.disk.brain.driver.rename(test.root, "Named here")
        if (edit === "the queue")
          yield* test.disk.brain.chat.session["session.inbox.cancel"]({
            params: { sessionID: test.root, inboxID: SessionMessage.ID.make(held.id) },
          })
        yield* test.source.driver.rename(test.root, "Named there")
        yield* test.source.driver.prompt(test.root, "also held", { delivery: "queue", resume: false })
        yield* test.first.step()
        const saved = yield* test.remote
        yield* test.sync.step()
        expect(yield* test.remote).toEqual(saved)
        yield* test.sync.restore(test.request)
        expect(messagesOn(db)).toEqual(ids(saved.rows.messages))
        expect(queueOn(db)).toEqual(ids(saved.queue))
        expect(db.query("select title from session_v2").all()).toEqual([{ title: "Named there" }])
        expect(aside(db, "session_v2").map((row) => [row.id, row.title])).toEqual(
          edit === "nothing" ? [] : [[test.root, edit === "the title" ? "Named here" : "Sync"]],
        )
        if (edit === "a message") expect(JSON.stringify(aside(db, "session_part"))).toContain("edited here")
        if (edit === "the queue") expect(aside(db, "session_inbox")).toEqual([])
        yield* test.works
      }),
    20_000,
  )

SyncTest.live("a queued prompt that was cancelled on the newer disk does not come back", () =>
  Effect.gen(function* () {
    const test = yield* twoDisks({ queued: true })
    const held = yield* Effect.fromNullishOr((yield* test.remote).queue.at(0))
    yield* test.source.brain.chat.session["session.inbox.cancel"]({
      params: { sessionID: test.root, inboxID: SessionMessage.ID.make(held.id) },
    })
    yield* test.first.step()
    yield* test.sync.restore(test.request)
    expect(queueOn(test.disk.db)).toEqual([])
    yield* test.works
    expect((yield* test.remote).queue).toEqual([])
  }),
)

SyncTest.live("two disks with the same event number: the one that did not save last is old", () =>
  Effect.gen(function* () {
    const test = yield* twoDisks()
    yield* test.source.driver.rename(test.root, "There")
    yield* test.disk.brain.driver.rename(test.root, "Here")
    yield* test.first.step()
    yield* test.sync.step()
    expect((yield* test.remote).rows.sessions[0]?.title).toBe("There")
    yield* test.sync.restore(test.request)
    expect(aside(test.disk.db, "session_v2").map((row) => row.title)).toEqual(["Here"])
    yield* test.works
  }),
)

for (const newer of [true, false])
  SyncTest.live(
    `a disk from before the receipt ${newer ? "is old when Ren's number is higher" : "keeps its own work"}`,
    () =>
      Effect.gen(function* () {
        const test = yield* twoDisks()
        test.disk.db.run("delete from ren_saved")
        test.disk.db.run("delete from ren_disk")
        if (newer) {
          yield* test.source.turn(test.root)
          yield* test.first.step()
        } else yield* test.disk.brain.driver.rename(test.root, "Here")
        yield* test.sync.restore(test.request)
        expect((yield* test.sync.step()).drained).toBe(true)
        expect(aside(test.disk.db, "session_v2")).toHaveLength(newer ? 1 : 0)
        expect((yield* test.remote).rows.sessions[0]?.title).toBe(newer ? "Sync" : "Here")
        yield* test.works
      }),
  )

for (const fault of ["lose", "fail"] as const)
  SyncTest.live(
    `a brain that stops at a commit that ${fault === "lose" ? "reached" : "did not reach"} Ren wrote last`,
    () =>
      Effect.gen(function* () {
        const test = yield* twoDisks()
        yield* test.disk.brain.driver.rename(test.root, "Saved")
        test.source.proxy.once({ match: OpenCodeSyncTest.isCommit(test.root), fault })
        expect((yield* test.sync.step()).drained).toBe(false)
        yield* test.disk.brain.driver.rename(test.root, "Not saved")
        const restarted = yield* test.disk.sync({ generation: 3 })
        yield* restarted.restore(test.request)
        expect(yield* restarted.step()).toEqual({ drained: true })
        expect((yield* test.remote).rows.sessions[0]?.title).toBe("Not saved")
        expect(aside(test.disk.db, "session_v2")).toEqual([])
      }),
  )

SyncTest.live("a new chat saves while another chat loads", () =>
  Effect.gen(function* () {
    const test = yield* twoDisks()
    const missing = yield* test.source.create(test.root)
    yield* test.source.turn(missing)
    yield* test.first.step()
    const other = yield* test.disk.brain.driver.create()
    yield* Seed.session({ ...test.source.owner, brainId: Brain.ofSession(test.root) }, { sessionId: other })
    yield* test.disk.brain.driver.rename(other, "New")
    const asked = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    yield* Effect.addFinalizer(() => Effect.sync(release.resolve))
    test.source.proxy.once({
      match: (request) => request.path.endsWith(`/${missing}/messages`),
      before: () => {
        asked.resolve()
        return release.promise
      },
    })
    const loading = yield* test.sync.restore({ ...test.request, sessionId: missing }).pipe(Effect.forkChild)
    yield* Effect.promise(() => asked.promise)
    yield* test.sync.step({ sessionId: other })
    expect((yield* SyncTest.remote(other)).sessions[0]?.title).toBe("New")
    release.resolve()
    yield* Fiber.join(loading)
    yield* test.disk.brain.driver.rename(other, "Again")
    expect(yield* test.sync.step()).toEqual({ drained: true })
    expect((yield* SyncTest.remote(other)).sessions[0]?.title).toBe("Again")
  }),
)

SyncTest.live("a child that is opened first brings back its whole old tree", () =>
  Effect.gen(function* () {
    const test = yield* twoDisks()
    const child = yield* test.source.create(test.root)
    yield* test.source.turn(child)
    yield* test.source.driver.prompt(test.root, "newer parent", { resume: false })
    yield* test.first.step()
    const saved = yield* test.remote
    yield* test.sync.restore({ ...test.request, sessionId: child })
    expect(messagesOn(test.disk.db)).toEqual(ids(saved.rows.messages))
    expect(yield* test.sync.step()).toEqual({ drained: true })
    expect(ids((yield* test.remote).queue)).toEqual(ids(saved.queue))
  }),
)

SyncTest.live("a missing child loads next to its running parent, and changes nothing in the parent", () =>
  Effect.gen(function* () {
    const test = yield* twoDisks()
    const child = yield* test.source.create(test.root)
    yield* test.first.step()
    const model = OpenCodeSyncTest.stub.script({ hold: true })
    yield* Effect.addFinalizer(() => Effect.sync(model.release))
    yield* test.disk.brain.driver.rename(test.root, "Here")
    yield* test.disk.brain.driver.prompt(test.root, model.marker)
    yield* Effect.promise(() => model.called())
    yield* test.sync.restore({ ...test.request, sessionId: child })
    expect(aside(test.disk.db, "session_v2")).toEqual([])
    model.release()
    yield* test.disk.brain.driver.wait(test.root)
    expect(yield* test.sync.step()).toEqual({ drained: true })
    const after = (yield* test.remote).rows
    expect(after.sessions.find((row) => row.id === test.root)?.title).toBe("Here")
    expect(JSON.stringify(after.messages)).toContain(model.marker)
  }),
)

SyncTest.live("while Ren cannot say whether a disk is old, a chat can be read and nothing else", () =>
  Effect.gen(function* () {
    const test = yield* twoDisks()
    yield* Effect.promise(test.source.proxy.down)
    yield* test.sync.restore({ ...test.request, isReading: true })
    expect(yield* test.sync.restore(test.request).pipe(Effect.flip)).toMatchObject({ reason: "unavailable" })
    expect(yield* test.sync.check.pipe(Effect.flip)).toMatchObject({ reason: "unavailable" })
    test.source.proxy.up()
    yield* test.sync.restore(test.request)
    yield* test.works
  }),
)

SyncTest.live("a brain that starts again on its own disk asks Ren nothing before a chat works", () =>
  Effect.gen(function* () {
    const source = yield* OpenCodeSyncTest.setup()
    yield* source.turn(source.root)
    const first = yield* source.sync()
    yield* first.step()
    yield* Effect.promise(source.proxy.down)
    const restarted = yield* source.sync()
    yield* restarted.check
    yield* restarted.restore(requestOf(source, source.root))
    source.proxy.up()
  }),
)

for (const first of ["saves", "opens a missing child"])
  SyncTest.live(`a sandbox that woke with an older disk and ${first} first takes Ren's messages and queue`, () =>
    Effect.gen(function* () {
      const test = yield* twoDisks()
      const sync = yield* test.disk.sync()
      yield* sync.check
      yield* Effect.forEach([1, 2, 3], () => test.source.turn(test.root), { discard: true })
      const child = yield* test.source.create(test.root)
      yield* test.source.driver.prompt(test.root, "held", { delivery: "queue", resume: false })
      yield* test.first.step()
      const saved = yield* test.remote
      yield* test.disk.brain.driver.rename(test.root, "Named here")
      yield* first === "saves" ? sync.step() : sync.restore({ ...test.request, sessionId: child })
      expect(yield* test.remote).toEqual(saved)
      yield* sync.restore(test.request)
      expect(messagesOn(test.disk.db)).toEqual(ids(saved.rows.messages))
      expect(queueOn(test.disk.db)).toEqual(ids(saved.queue))
      expect(aside(test.disk.db, "session_v2").map((row) => row.title)).toEqual(["Named here"])
      expect(yield* sync.step()).toEqual({ drained: true })
      expect(ids((yield* test.remote).queue)).toEqual(ids(saved.queue))
    }),
  )

SyncTest.live("a save that loses to another disk leaves nothing of it in the chat", () =>
  Effect.gen(function* () {
    const test = yield* twoDisks()
    const loser = yield* test.disk.sync()
    yield* loser.check
    yield* test.disk.brain.driver.rename(test.root, "Named here")
    OpenCodeSyncTest.copyMessage(test.disk.db, messagesOn(test.disk.db).at(0) ?? "", ["msg_only_here"])
    test.disk.db.run("update session_part set data = json_set(data, '$.text', 'edited here') where type = 'text'")
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    yield* Effect.addFinalizer(() => Effect.sync(release.resolve))
    test.source.proxy.once({
      match: OpenCodeSyncTest.isCommit(test.root),
      before: () => {
        entered.resolve()
        return release.promise
      },
    })
    const pending = yield* loser.step().pipe(Effect.forkChild)
    yield* Effect.promise(() => entered.promise)
    expect(JSON.stringify((yield* test.remote).rows.messages)).toContain("edited here")
    yield* test.source.turn(test.root)
    expect(yield* test.first.step()).toEqual({ drained: true })
    release.resolve()
    expect((yield* Fiber.join(pending)).drained).toBe(false)
    yield* test.source.expectEqual
  }),
)

SyncTest.live("a sandbox that woke with an older disk does not undo a cancel when its event number caught up", () =>
  Effect.gen(function* () {
    const test = yield* twoDisks({ queued: true })
    const sync = yield* test.disk.sync()
    yield* sync.check
    const held = yield* Effect.fromNullishOr((yield* test.remote).queue.at(0))
    yield* test.source.brain.chat.session["session.inbox.cancel"]({
      params: { sessionID: test.root, inboxID: SessionMessage.ID.make(held.id) },
    })
    yield* test.source.driver.rename(test.root, "Named there")
    yield* test.first.step()
    const saved = yield* test.remote
    expect(saved.queue).toEqual([])
    yield* Effect.forEach(["One", "Two", "Three", "Named here"], (title) =>
      test.disk.brain.driver.rename(test.root, title),
    )
    test.disk.db.run("update session_part set data = json_set(data, '$.text', 'edited here') where type = 'text'")
    yield* sync.step()
    expect(yield* test.remote).toEqual(saved)
    yield* sync.restore(test.request)
    expect(queueOn(test.disk.db)).toEqual([])
    expect(test.disk.db.query("select title from session_v2").all()).toEqual([{ title: "Named there" }])
    expect(aside(test.disk.db, "session_v2").map((row) => row.title)).toEqual(["Named here"])
    expect(JSON.stringify(aside(test.disk.db, "session_part"))).toContain("edited here")
    expect(yield* sync.step()).toEqual({ drained: true })
    expect((yield* test.remote).queue).toEqual([])
  }),
)

SyncTest.live("saves of an older brain on the same disk do not make the disk old", () =>
  Effect.gen(function* () {
    const source = yield* OpenCodeSyncTest.setup()
    const request = requestOf(source, source.root)
    yield* source.turn(source.root)
    yield* (yield* source.sync()).step()
    const receipt = source.db.query<{ upload: number }, []>("select upload from ren_saved").get()
    yield* source.driver.rename(source.root, "By the older brain")
    const older = yield* source.sync({
      remote: (remote) => ({
        ...remote,
        startUpload: (id, parentId) => remote.startUpload(id, parentId),
        commit: (upload, input) => remote.commit(upload, Struct.omit(input, ["isAnnounced"])),
      }),
    })
    yield* older.step()
    source.db.run("update ren_saved set upload = ?", [receipt?.upload ?? 0])
    yield* source.driver.prompt(source.root, "Not saved yet", { delivery: "queue", resume: false })
    const again = yield* source.sync()
    yield* again.restore(request)
    expect(yield* again.step()).toEqual({ drained: true })
    expect(aside(source.db, "session_v2")).toEqual([])
    expect(JSON.stringify(yield* SyncTest.inbox(source.root))).toContain("Not saved yet")
  }),
)

SyncTest.live("a missing child that opens first on a disk without a receipt keeps the parent's unsaved prompt", () =>
  Effect.gen(function* () {
    const test = yield* twoDisks()
    const child = yield* test.source.create(test.root)
    yield* test.first.step()
    test.disk.db.run("delete from ren_saved")
    test.disk.db.run("delete from ren_disk")
    yield* test.disk.brain.driver.prompt(test.root, "Not saved yet", { delivery: "queue", resume: false })
    yield* test.sync.restore({ ...test.request, sessionId: child })
    const restarted = yield* test.disk.sync({ generation: 3 })
    yield* restarted.restore(test.request)
    expect(yield* restarted.step()).toEqual({ drained: true })
    expect(aside(test.disk.db, "session_v2")).toEqual([])
    expect(JSON.stringify((yield* test.remote).queue)).toContain("Not saved yet")
  }),
)

SyncTest.live("a save that overlaps a load from an older Ren does not remove the loaded chat", () =>
  Effect.gen(function* () {
    const source = yield* OpenCodeSyncTest.setup()
    yield* source.turn(source.root)
    yield* source.turn(source.root)
    const first = yield* source.sync()
    yield* first.step()
    const disk = yield* source.replacement
    const sync = yield* disk.sync({
      remote: (remote) => ({
        ...remote,
        checkpoints: Effect.map(remote.checkpoints, (rows) => rows.map((row) => Struct.omit(row, ["savedUpload"]))),
        restore: (id) =>
          Effect.map(remote.restore(id), (chats) => chats.map((chat) => Struct.omit(chat, ["savedUpload"]))),
      }),
    })
    const load = Effect.runPromiseWith(yield* Effect.context())
    source.proxy.once({
      match: (request) => request.path === OpenCodeSyncTest.checkpoints,
      after: () => load(sync.restore(requestOf(disk, source.root))),
    })
    yield* sync.step()
    expect(messagesOn(disk.db)).toEqual(ids((yield* SyncTest.remote(source.root)).messages))
  }),
)

// oxlint-disable-next-line ren/no-comments -- A parent whose subagent was running, with a system message and a queued prompt after it: all that a restore adds or repeats.
const lostSubagent = Effect.gen(function* () {
  const source = yield* OpenCodeSyncTest.setup()
  const child = yield* source.create(source.root)
  yield* source.turn(source.root)
  const part = {
    type: "tool",
    id: "call_lost",
    name: "subagent",
    state: {
      status: "completed",
      input: { agent: "general", description: "Look", prompt: "look" },
      metadata: { status: "running", sessionID: child },
      content: [{ type: "text", text: "started" }],
    },
    time: { created: 1, completed: 2 },
  }
  source.db.run("update session_part set type = 'tool', data = ?", [JSON.stringify(part)])
  source.db.run(
    "insert into session_message (id, session_id, type, seq, data, time_created, time_updated) select 'msg_system', session_id, 'system', max(seq) + 1, ?, 1, 1 from session_message",
    [JSON.stringify({ text: "Its tools changed", time: { created: 1 } })],
  )
  yield* source.driver.prompt(source.root, "held", { delivery: "queue", resume: false })
  const first = yield* source.sync()
  expect(yield* first.step()).toEqual({ drained: true })
  const disk = yield* source.replacement
  return { source, child, disk, saved: yield* SyncTest.remote(source.root), queue: yield* SyncTest.inbox(source.root) }
})

for (const cut of ["at a subagent's page", "before the queue"])
  SyncTest.live(`a restore that was cut off ${cut} runs again and repeats no message and no notice`, () =>
    Effect.gen(function* () {
      const test = yield* lostSubagent
      const sync = yield* test.disk.sync()
      const request = requestOf(test.disk, test.source.root)
      if (cut === "at a subagent's page")
        test.source.proxy.once({
          match: (request) => request.path.endsWith(`/${test.child}/messages`),
          fault: "fail",
        })
      const outcome = yield* Effect.exit(
        sync.restore({
          ...request,
          import: (data) =>
            cut === "before the queue" && !data.chat.parentId
              ? request
                  .import(Struct.assign(data, { chat: Struct.assign(data.chat, { inbox: [] }) }))
                  .pipe(Effect.andThen(Effect.interrupt))
              : request.import(data),
        }),
      )
      expect(Exit.isFailure(outcome)).toBe(true)
      yield* sync.step()
      expect(yield* SyncTest.inbox(test.source.root)).toEqual(test.queue)
      const restarted = yield* test.disk.sync()
      yield* restarted.restore(request)
      expect(yield* restarted.step()).toEqual({ drained: true })
      expect(messagesOn(test.disk.db)).toEqual(ids(test.saved.messages))
      expect(queueOn(test.disk.db)).toEqual(ids(test.queue))
      expect(test.disk.db.query("select id from session_inbox where type = 'synthetic'").all()).toHaveLength(1)
    }),
  )

SyncTest.live("a start that was cut off sends its first message once", () =>
  Effect.gen(function* () {
    const source = yield* OpenCodeSyncTest.setup()
    const id = yield* source.create()
    const messageId = Session.MessageID.create()
    const model = OpenCodeSyncTest.stub.script()
    yield* Seed.session(
      { ...source.owner, brainId: Brain.ofSession(source.root) },
      {
        sessionId: id,
        initialMessage: { messageId, prompt: { text: model.marker }, sender: { userId: source.owner.createdBy } },
      },
    )
    source.host.restoring.add(id)
    const sync = yield* source.sync()
    const load = sync.restore(requestOf(source, id))
    yield* load
    expect(source.host.restoring.has(id)).toBe(false)
    yield* load
    expect(source.db.query("select id from session_inbox where session_id = ?").all(id)).toEqual([{ id: messageId }])
    expect(model.calls).toHaveLength(0)
  }),
)

SyncTest.live("a migration waits for a restore to end, and a restore waits for a migration", () =>
  Effect.gen(function* () {
    const test = yield* twoDisks()
    yield* test.source.turn(test.root)
    yield* test.first.step()
    const asked = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    yield* Effect.addFinalizer(() => Effect.sync(release.resolve))
    test.source.proxy.once({
      match: (request) => request.path.endsWith("/messages"),
      before: () => {
        asked.resolve()
        return release.promise
      },
    })
    const loading = yield* test.sync.restore(test.request).pipe(Effect.forkChild)
    yield* Effect.promise(() => asked.promise)
    const migrating = yield* test.sync.beforeMigration.pipe(Effect.forkChild({ startImmediately: true }))
    expect(migrating.pollUnsafe()).toBeUndefined()
    release.resolve()
    yield* Fiber.join(loading)
    yield* Fiber.join(migrating)
    expect(ids(test.disk.db.query<{ id: string }, []>("select id from ren_held_session_message").all())).toEqual(
      ids((yield* test.remote).rows.messages),
    )
    const restarted = yield* test.disk.sync()
    expect(Exit.isFailure(yield* Effect.exit(restarted.restore(test.request)))).toBe(true)
    yield* restarted.afterMigration
    yield* restarted.restore(test.request)
    yield* test.works
  }),
)
