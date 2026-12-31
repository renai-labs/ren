import { Database } from "bun:sqlite"
import { expect } from "bun:test"
import { SessionID } from "@opencode/schema/session-id"
import { testEffect } from "@ren/executor/testing"
import { SqliteStore } from "@ren/opencode-transcript/sqlite-store"
import { Session } from "@ren/schema/session"
import { SessionFiles } from "@ren/schema/session-files"
import { SessionMessage } from "@ren/schema/session/message"
import { Deferred, type Duration, Effect, Fiber, Layer, Option, Schedule, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { RenAddress } from "../src/ren-address.js"
import { Sync } from "../src/sync.js"
import { BrainTest } from "./lib/brain.js"
import { Shared } from "./lib/shared.js"
import { StubModel } from "./lib/stub-model.js"

const it = testEffect(Layer.empty)

const limit = 30_000

const question = {
  name: "question",
  input: { questions: [{ question: "Which one?", header: "Pick", options: [{ label: "A", description: "a" }] }] },
}

// oxlint-disable-next-line ren/no-comments -- A brain that dies leaves its database as it is at that moment: `crash` copies it during the turn, and `restart` opens a second brain on the copy.
const crashing = Effect.gen(function* () {
  const folder = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "ren-cut-off-"))),
    (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
  )
  const stored = new Map<string, string>()
  const id = Session.ID.create()
  const first = join(folder, "first.db")
  const copy = join(folder, "copy.db")
  const brain = yield* BrainTest.make({ database: first, id, stored })
  yield* brain.start()
  const sessionID = SessionID.make(id)
  return {
    brain,
    folder,
    sessionID,
    // oxlint-disable-next-line ren/no-comments -- The copy has a stop from just before its waiting message, and the turn had not ended yet.
    stopBeforeWaiting: () => {
      const database = new Database(copy)
      const stop = database
        .query(
          `select time_suspended as claimed, min(enqueued_seq) - 1 as seq from session_v2 s
          join session_inbox i on i.session_id = s.id`,
        )
        .get()
      database.close()
      stored.set(`ren:stop:${id}`, JSON.stringify({ ...Object(stop), keepsSteers: true }))
    },
    stored,
    crash: (change = "") =>
      Effect.sync(() => {
        const source = new Database(first)
        source.run(`vacuum into '${copy}'`)
        source.close()
        if (!change) return
        const database = new Database(copy)
        database.run(change)
        database.close()
      }),
    restart: (
      archived: ReadonlyArray<string> = [],
      options: {
        readonly cold?: boolean
        readonly opening?: Effect.Effect<void>
        readonly restoring?: Effect.Effect<void>
        readonly saves?: boolean
      } = {},
    ) =>
      BrainTest.make({
        database: copy,
        id,
        stored,
        archived,
        ...options,
        // oxlint-disable-next-line ren/no-comments -- No Ren answers there.
        ...(options.saves && {
          sync: Sync.layer(SqliteStore.make(copy), { url: "http://127.0.0.1:1", generation: 1 }).pipe(
            Layer.provide(RenAddress.layerFixed("http://127.0.0.1:1")),
          ),
        }),
      }),
  }
})

const continued = (marker: string) =>
  Effect.promise(() =>
    Shared.stub().waitFor((call) => {
      const messages = JSON.stringify(call.body.messages)
      return messages.includes(marker) && messages.includes(StubModel.restarted)
    }),
  )

const kinds = Effect.fnUntraced(function* (brain: BrainTest.Service["Service"], sessionID: SessionID) {
  return (yield* brain.opencode.message.list({ sessionID, order: "asc" })).data.map((message) =>
    message.type === "idle" ? `idle:${message.outcome}` : message.type,
  )
})

const tools = Effect.fnUntraced(function* (brain: BrainTest.Service["Service"], sessionID: SessionID) {
  return (yield* brain.opencode.message.list({ sessionID, order: "asc" })).data.flatMap((message) =>
    message.type === "assistant" ? message.content.flatMap((part) => (part.type === "tool" ? [part] : [])) : [],
  )
})

const ended = (brain: BrainTest.Service["Service"]) =>
  brain.checkUp.pipe(
    Effect.andThen(brain.state),
    Effect.repeat({ until: (state) => !state.isOpen, schedule: Schedule.spaced("20 millis") }),
  )

it.effect(
  "a stop stuck restoring a missing chat times out and another chat can recover",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const script = Shared.stub().script({ hold: true })
      yield* chat.brain.send(script.marker)
      yield* Effect.promise(() => script.called())
      yield* chat.crash()
      script.set({ reply: "continued" })
      const entered = yield* Deferred.make<void>()
      const gate = yield* Deferred.make<void>()
      const cancelled = yield* Deferred.make<void>()
      const restarted = yield* chat.restart([], {
        cold: true,
        restoring: Deferred.succeed(entered, undefined).pipe(
          Effect.andThen(Deferred.await(gate)),
          Effect.onInterrupt(() => Deferred.succeed(cancelled, undefined)),
        ),
      })
      const stopping = yield* Effect.forkChild(
        restarted.chat.session["session.interrupt"]({
          params: { sessionID: Session.ID.create() },
          query: {},
        }).pipe(Effect.result),
      )
      yield* Deferred.await(entered)
      yield* restarted.checkUp
      expect(script.calls).toHaveLength(1)
      yield* TestClock.adjust("30 seconds")
      const timedOut = yield* Deferred.isDone(cancelled)
      yield* Deferred.succeed(gate, undefined)
      expect(timedOut).toBe(true)
      expect(yield* Fiber.join(stopping)).toMatchObject({ _tag: "Failure", failure: { _tag: "UnavailableError" } })
      yield* restarted.checkUp
      yield* continued(script.marker)
      yield* restarted.opencode.experimental.session.wait({ sessionID: chat.sessionID })
      expect((yield* kinds(restarted, chat.sessionID)).at(-1)).toBe("idle:succeeded")
    }),
  limit,
)

// oxlint-disable-next-line ren/no-comments -- Ren has the first message of the chat and no transcript. `cutOff` ends a request between the creation of the chat and its first message, as when the brain dies there.
const unsaved = Effect.gen(function* () {
  const folder = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "ren-initial-"))),
    (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
  )
  const database = join(folder, "opencode.db")
  const stored = new Map<string, string>()
  const id = Session.ID.create()
  const sessionID = SessionID.make(id)
  const messageId = Session.MessageID.create()
  const script = Shared.stub().script()
  const start = {
    sessionId: id,
    harness: "opencode" as const,
    interactive: true,
    title: "Original",
    initialMessage: { messageId, prompt: { text: script.marker }, sender: { userId: "user_1" } },
  }
  const ren = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: (request) => {
          const path = new URL(request.url).pathname
          if (path === `/host/sync/sessions/${id}/messages`) return Response.json({ messages: [], next: null })
          if (path === "/host/sync/checkpoints")
            return Response.json({ sessions: [{ id, syncSeq: null, timeSuspended: null, savedUpload: null }] })
          if (path !== "/host/sync/restore") return new Response(null, { status: 404 })
          return Response.json({
            chats: [
              {
                id,
                harness: "opencode",
                harnessVersion: null,
                parentId: null,
                revertMessageId: null,
                session: null,
                start,
                inbox: [],
              },
            ],
          })
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  )
  const open = BrainTest.make({
    database,
    directory: folder,
    id,
    stored,
    sync: Sync.layer(SqliteStore.make(database), { url: ren.url.origin, generation: 1 }).pipe(
      Layer.provide(RenAddress.layerFixed(ren.url.origin)),
    ),
  })
  const copies = Effect.fnUntraced(function* (brain: BrainTest.Service["Service"]) {
    const inbox = yield* brain.opencode.session.inbox.list({ sessionID })
    const history = (yield* brain.opencode.message.list({ sessionID })).data
    return {
      inbox: inbox.map((message) => String(message.id)).filter((each) => each === messageId),
      history: history.map((message) => String(message.id)).filter((each) => each === messageId),
    }
  })
  return {
    id,
    sessionID,
    messageId,
    script,
    start,
    open,
    copies,
    cutOff: (
      request: (brain: BrainTest.Service["Service"]) => Effect.Effect<unknown, unknown>,
      limit: Duration.Input,
    ) =>
      Effect.scoped(
        Effect.gen(function* () {
          const first = yield* open
          const connected = yield* Deferred.make<void>()
          const created = yield* first.opencode.event.subscribe().pipe(
            Stream.tap((event) =>
              event.type === "server.connected" ? Deferred.succeed(connected, undefined) : Effect.void,
            ),
            Stream.filter((event) => event.type === "session.created" && event.data.sessionID === sessionID),
            Stream.runHead,
            Effect.forkChild,
          )
          yield* Deferred.await(connected)
          yield* first.fence.dispatch(
            Effect.gen(function* () {
              const asked = yield* Effect.forkChild(request(first).pipe(Effect.result))
              yield* Fiber.join(created)
              yield* TestClock.adjust(limit)
              expect(yield* Fiber.join(asked)).toMatchObject({
                _tag: "Failure",
                failure: { _tag: "UnavailableError" },
              })
            }),
          )
          expect(yield* copies(first)).toEqual({ inbox: [], history: [] })
          expect(stored.get("ren:restoring")).toContain(id)
          yield* first.opencode.session.update({ sessionID, title: "Local title" })
        }),
      ),
  }
})

it.effect(
  "a stop interrupted between creation and enqueue restores the original input once after restart",
  () =>
    Effect.gen(function* () {
      const chat = yield* unsaved
      yield* chat.cutOff(
        (brain) => brain.chat.session["session.interrupt"]({ params: { sessionID: chat.id }, query: {} }),
        "30 seconds",
      )
      const restarted = yield* chat.open
      const read = restarted.chat.session["session.get"]({ params: { sessionID: chat.id } })
      yield* read
      expect(yield* chat.copies(restarted)).toEqual({ inbox: [chat.messageId], history: [] })
      expect((yield* read).title).toBe("Local title")
      yield* restarted.transcript.start(chat.start)
      expect(yield* chat.copies(restarted)).toEqual({ inbox: [chat.messageId], history: [] })
      expect(chat.script.calls).toHaveLength(0)
      const next = Shared.stub().script()
      yield* restarted.driver.prompt(chat.id, next.marker)
      yield* restarted.driver.wait(chat.id)
      yield* restarted.transcript.start(chat.start)
      expect(yield* chat.copies(restarted)).toEqual({ inbox: [], history: [chat.messageId] })
      expect((yield* read).title).toBe("Local title")
    }),
  limit,
)

it.effect(
  "a first message whose restore was cut off before the message was there runs once at the next read",
  () =>
    Effect.gen(function* () {
      const chat = yield* unsaved
      yield* chat.cutOff((brain) => brain.chat.session["session.get"]({ params: { sessionID: chat.id } }), "2 minutes")
      const restarted = yield* chat.open
      const read = restarted.chat.session["session.get"]({ params: { sessionID: chat.id } })
      expect((yield* read).title).toBe("Local title")
      yield* restarted.driver.wait(chat.id)
      expect(yield* chat.copies(restarted)).toEqual({ inbox: [], history: [chat.messageId] })
      expect(yield* kinds(restarted, chat.sessionID)).toEqual(["user", "assistant", "idle:succeeded"])
      yield* read
      yield* restarted.transcript.start(chat.start)
      yield* restarted.driver.wait(chat.id)
      expect(chat.script.calls).toHaveLength(1)
    }),
  limit,
)

it.live(
  "a shutdown after session creation keeps the restored initial message paused across a restart",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const sessionId = Session.ID.create()
      const sessionID = SessionID.make(sessionId)
      const messageId = Session.MessageID.create()
      const script = Shared.stub().script()
      const input = {
        sessionId,
        harness: "opencode" as const,
        interactive: true,
        initialMessage: { messageId, prompt: { text: script.marker }, sender: { userId: "user_1" } },
      }
      const connected = yield* Deferred.make<void>()
      const created = yield* chat.brain.opencode.event.subscribe().pipe(
        Stream.tap((event) =>
          event.type === "server.connected" ? Deferred.succeed(connected, undefined) : Effect.void,
        ),
        Stream.filter((event) => event.type === "session.created" && event.data.sessionID === sessionID),
        Stream.runHead,
        Effect.forkChild,
      )
      yield* Deferred.await(connected)
      const starting = yield* chat.brain.fence.dispatch(
        Effect.gen(function* () {
          const restoring = yield* Effect.forkScoped(Effect.result(chat.brain.transcript.start(input)))
          yield* Fiber.join(created)
          yield* Effect.forkScoped(chat.brain.fence.close("shutting down"), { startImmediately: true })
          return restoring
        }),
      )
      expect(yield* Fiber.join(starting)).toMatchObject({ _tag: "Success" })
      yield* chat.crash()
      const restarted = yield* chat.restart()
      const inbox = restarted.opencode.session.inbox.list({ sessionID })
      expect(yield* inbox).toMatchObject([{ id: messageId, payload: { text: script.marker } }])
      yield* restarted.transcript.start(input)
      yield* restarted.checkUp
      expect((yield* inbox).map((entry) => String(entry.id))).toEqual([String(messageId)])
      expect(script.calls).toHaveLength(0)
      const next = Shared.stub().script()
      yield* restarted.driver.prompt(sessionId, next.marker)
      yield* restarted.driver.wait(sessionId)
      expect(yield* inbox).toEqual([])
      expect(
        (yield* restarted.opencode.message.list({ sessionID })).data.filter(
          (message) => String(message.id) === messageId,
        ),
      ).toHaveLength(1)
    }),
  limit,
)

it.live(
  "a stop as the first request after a crash records the stop before any attempt to recover",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const script = Shared.stub().script({ hold: true })
      yield* chat.brain.send(script.marker)
      yield* Effect.promise(() => script.called())
      yield* chat.crash()
      script.set({ reply: "should not resume" })
      const restarted = yield* chat.restart([], { cold: true })
      const client = yield* restarted.chatAs({ sid: chat.brain.id, sub: "user_1" })
      yield* client.session["session.interrupt"]({ params: { sessionID: chat.brain.id }, query: {} })
      yield* ended(restarted)
      expect(yield* kinds(restarted, chat.sessionID)).toEqual(["user", "idle:interrupted"])
      expect(script.calls).toHaveLength(1)
    }),
  limit,
)

it.live(
  "a stop as the first request after a crash ends the old turn, and the message that waited to steer it runs once",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const script = Shared.stub().script({ hold: true })
      yield* chat.brain.send(script.marker)
      yield* Effect.promise(() => script.called())
      const waiting = Shared.stub().script({ hold: true })
      yield* chat.brain.send(waiting.marker, { delivery: "steer" })
      yield* chat.crash()
      const restarted = yield* chat.restart([], { cold: true })
      yield* restarted.chat.session["session.interrupt"]({
        params: { sessionID: chat.brain.id },
        query: { resume: true },
      })
      yield* Effect.promise(() => waiting.called())
      waiting.release()
      yield* restarted.opencode.experimental.session.wait({ sessionID: chat.sessionID })
      expect((yield* kinds(restarted, chat.sessionID)).filter((kind) => kind !== "system")).toEqual([
        "user",
        "idle:interrupted",
        "user",
        "assistant",
        "idle:succeeded",
      ])
      expect(script.calls).toHaveLength(1)
      expect(waiting.calls).toHaveLength(1)
    }),
  limit,
)

it.live(
  "a check-up that finds a stop opening the harness cannot recover that turn first",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const script = Shared.stub().script({ hold: true })
      yield* chat.brain.send(script.marker)
      yield* Effect.promise(() => script.called())
      yield* chat.crash()
      script.set({ reply: "should not resume" })
      const opening = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const restarted = yield* chat.restart([], {
        cold: true,
        opening: Deferred.succeed(opening, undefined).pipe(Effect.andThen(Deferred.await(release))),
      })
      const stop = yield* Effect.forkChild(
        restarted.chat.session["session.interrupt"]({ params: { sessionID: chat.brain.id }, query: {} }),
      )
      yield* Deferred.await(opening)
      const checking = yield* Effect.forkChild(restarted.checkUp, { startImmediately: true })
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(stop)
      yield* Fiber.join(checking)
      yield* ended(restarted)
      expect(yield* kinds(restarted, chat.sessionID)).toEqual(["user", "idle:interrupted"])
      expect(script.calls).toHaveLength(1)
    }),
  limit,
)

it.live(
  "a turn that the user stopped is not continued, also when the brain dies before the turn ended",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const script = Shared.stub().script({ hold: true })
      yield* chat.brain.send(`go ${script.marker}`)
      yield* Effect.promise(() => script.called())
      yield* chat.crash()
      yield* chat.brain.chat.session["session.interrupt"]({ params: { sessionID: chat.brain.id }, query: {} })
      const restarted = yield* chat.restart()
      yield* ended(restarted)
      expect(yield* kinds(restarted, chat.sessionID)).toEqual(["user", "idle:interrupted"])
      expect(script.calls).toHaveLength(1)
      const next = Shared.stub().script({ reply: "next" })
      yield* restarted.send(`more ${next.marker}`)
      yield* restarted.opencode.experimental.session.wait({ sessionID: chat.sessionID })
      expect(next.calls).toHaveLength(1)
    }),
  limit,
)

it.live(
  "a stop that keeps waiting steers ends its own turn when the brain dies first, then runs the steer once",
  () =>
    Effect.gen(function* () {
      for (const isSteered of [false, true]) {
        const chat = yield* crashing
        const script = Shared.stub().script({ hold: true })
        yield* chat.brain.send(`go ${script.marker}`)
        yield* Effect.promise(() => script.called())
        const waiting = Shared.stub().script()
        const waitingId = Session.MessageID.create()
        yield* chat.brain.send(waiting.marker, {
          delivery: isSteered ? "steer" : "queue",
          messageId: waitingId,
        })
        yield* chat.crash()
        yield* chat.brain.chat.session["session.interrupt"]({
          params: { sessionID: chat.brain.id },
          query: { resume: true },
        })
        yield* chat.brain.opencode.experimental.session.wait({ sessionID: chat.sessionID })
        const before = waiting.calls.length
        script.set({ reply: "unexpected restart" })
        const restarted = yield* chat.restart()
        yield* ended(restarted)
        yield* restarted.opencode.experimental.session.wait({ sessionID: chat.sessionID })
        expect(script.calls).toHaveLength(1)
        expect(waiting.calls.length - before).toBe(isSteered ? 1 : 0)
        expect((yield* kinds(restarted, chat.sessionID)).filter((kind) => kind !== "system")).toEqual(
          isSteered
            ? ["user", "idle:interrupted", "user", "assistant", "idle:succeeded"]
            : ["user", "idle:interrupted"],
        )
        expect(
          (yield* restarted.opencode.session.inbox.list({ sessionID: chat.sessionID })).map((item) => String(item.id)),
        ).toEqual(isSteered ? [] : [waitingId])
      }
    }),
  limit,
)

it.live(
  "a message that a person wrote right after a stop runs when the brain dies before the turn ended",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const script = Shared.stub().script({ hold: true })
      yield* chat.brain.send(script.marker)
      yield* Effect.promise(() => script.called())
      const next = Shared.stub().script({ reply: "next" })
      yield* chat.brain.send(next.marker, { delivery: "queue" })
      yield* chat.crash()
      chat.stopBeforeWaiting()
      script.set({ reply: "unexpected restart" })
      const restarted = yield* chat.restart()
      yield* ended(restarted)
      yield* restarted.opencode.experimental.session.wait({ sessionID: chat.sessionID })
      expect(script.calls).toHaveLength(1)
      expect(next.calls).toHaveLength(1)
    }),
  limit,
)

it.live(
  "a stop holds for a message whose turn had not begun when the brain died",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const accepted = Shared.stub().script()
      yield* chat.brain.opencode.session.prompt({ sessionID: chat.sessionID, text: accepted.marker, resume: false })
      yield* chat.crash("update session_v2 set doorbell = 1")
      yield* chat.brain.chat.session["session.interrupt"]({ params: { sessionID: chat.brain.id }, query: {} })
      const restarted = yield* chat.restart()
      yield* ended(restarted)
      yield* restarted.opencode.experimental.session.wait({ sessionID: chat.sessionID })
      expect(accepted.calls).toHaveLength(0)
      expect(yield* restarted.opencode.session.inbox.list({ sessionID: chat.sessionID })).toHaveLength(1)
    }),
  limit,
)

const savedClaim = Schema.Struct({
  session: Schema.Struct({ time_suspended: Schema.NullOr(Schema.Number) }),
  seq: Schema.Number,
})

// oxlint-disable-next-line ren/no-comments -- A Ren that has the start of the chats and takes their saves. `hold` keeps back the saves of one chat until `release`, and a chat in `refused` gets none. `claims` has what Ren holds of the turn of each chat: a number while it runs.
const saving = Effect.gen(function* () {
  const folder = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "ren-stop-saved-"))),
    (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
  )
  const id = Session.ID.create()
  const claims = new Map<string, number | null>()
  const seqs = new Map<string, number>()
  const held = new Map<string, PromiseWithResolvers<void>>()
  const refused = new Set<string>()
  const answer = async (request: Request) => {
    const path = new URL(request.url).pathname
    const chat = path.split("/").at(4) ?? ""
    if (path === "/host/sync/checkpoints")
      return Response.json({
        sessions: [...claims].map(([sessionId, timeSuspended]) => ({
          id: sessionId,
          syncSeq: seqs.get(sessionId) ?? null,
          timeSuspended,
          savedUpload: 1,
        })),
      })
    if (path === "/host/sync/restore") {
      const asked = Schema.decodeUnknownSync(Schema.Struct({ sessionId: Schema.String }))(await request.json())
      const chatOfRen = {
        id: asked.sessionId,
        harness: "opencode",
        harnessVersion: null,
        parentId: null,
        revertMessageId: null,
        session: null,
        inbox: [],
      }
      return Response.json({ chats: [chatOfRen] })
    }
    if (path.endsWith("/uploads")) return Response.json({ upload: 1 })
    if (request.method === "GET") return Response.json({ messages: [], next: null })
    if (path.endsWith("/commit")) {
      const body = Schema.decodeUnknownSync(savedClaim)(await request.json())
      if (refused.has(chat)) return new Response(null, { status: 503 })
      await held.get(chat)?.promise
      claims.set(chat, body.session.time_suspended)
      seqs.set(chat, body.seq)
    }
    return new Response(null, { status: 204 })
  }
  const ren = yield* Effect.acquireRelease(
    Effect.sync(() => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: answer })),
    (server) =>
      Effect.promise(() => {
        for (const each of held.values()) each.resolve()
        return server.stop(true)
      }),
  )
  const database = join(folder, "opencode.db")
  const brain = yield* BrainTest.make({
    database,
    directory: folder,
    id,
    sync: Sync.layer(SqliteStore.make(database), { url: ren.url.origin, generation: 1 }).pipe(
      Layer.provide(RenAddress.layerFixed(ren.url.origin)),
    ),
  })
  yield* brain.start()
  return {
    brain,
    id,
    claims,
    refused,
    hold: (chat: string) => held.set(chat, Promise.withResolvers<void>()),
    release: (chat: string) => {
      held.get(chat)?.resolve()
      held.delete(chat)
    },
    // oxlint-disable-next-line ren/no-comments -- Ren holds the turn of the chat as running.
    running: Effect.fnUntraced(function* (chat: Session.ID) {
      const script = Shared.stub().script({ hold: true })
      yield* brain.driver.prompt(chat, script.marker)
      yield* Effect.promise(() => script.called())
      yield* brain.sync.saveSoon(chat)
      yield* Effect.sync(() => claims.get(chat)).pipe(
        Effect.repeat({ until: (claim) => typeof claim === "number", schedule: Schedule.spaced("20 millis") }),
        Effect.timeout("10 seconds"),
      )
      return script
    }),
  }
})

it.live(
  "the answer to a stop comes when Ren has the end of the turn, and does not wait for another chat",
  () =>
    Effect.gen(function* () {
      const ren = yield* saving
      const other = Session.ID.create()
      yield* ren.brain.start({ sessionId: other })
      yield* ren.running(other)
      yield* ren.running(ren.id)
      ren.hold(other)
      yield* ren.brain.driver.prompt(other, "One more thing.")
      yield* ren.brain.chat.session["session.interrupt"]({
        params: { sessionID: ren.id },
        query: { resume: true },
      }).pipe(Effect.timeout("4 seconds"))
      expect(ren.claims.get(ren.id)).toBeNull()
      expect(ren.claims.get(other)).toBeNumber()
    }),
  limit,
)

it.live(
  "a stop that Ren does not get says so, and the next stop saves it",
  () =>
    Effect.gen(function* () {
      const ren = yield* saving
      yield* ren.running(ren.id)
      ren.hold(ren.id)
      const stop = ren.brain.chat.session["session.interrupt"]({
        params: { sessionID: ren.id },
        query: { resume: true },
      })
      expect(yield* stop.pipe(Effect.result)).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "UnavailableError" },
      })
      expect(ren.claims.get(ren.id)).toBeNumber()
      ren.release(ren.id)
      yield* stop
      expect(ren.claims.get(ren.id)).toBeNull()
    }),
  limit,
)

it.live(
  "a stop says so when Ren has the chat as idle, but from an earlier turn",
  () =>
    Effect.gen(function* () {
      const ren = yield* saving
      const stop = ren.brain.chat.session["session.interrupt"]({ params: { sessionID: ren.id }, query: {} })
      yield* ren.running(ren.id)
      yield* stop
      expect(ren.claims.get(ren.id)).toBeNull()
      ren.refused.add(ren.id)
      const second = Shared.stub().script({ hold: true })
      yield* ren.brain.driver.prompt(ren.id, second.marker)
      yield* Effect.promise(() => second.called())
      expect(yield* stop.pipe(Effect.result)).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "UnavailableError" },
      })
      ren.refused.delete(ren.id)
      yield* stop
    }),
  limit,
)

it.live(
  "a stop that waits while a note starts its turn ends this turn, also when the brain dies first",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const script = Shared.stub().script({ hold: true })
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const note = yield* chat.brain
        .continuing(chat.brain.id, Option.none(), () =>
          Effect.gen(function* () {
            yield* Deferred.succeed(entered, undefined)
            yield* Deferred.await(release)
            yield* chat.brain.driver.prompt(chat.brain.id, script.marker)
            yield* Effect.promise(() => script.called())
            yield* chat.crash()
          }).pipe(Effect.orDie),
        )
        .pipe(Effect.forkChild)
      yield* Deferred.await(entered)
      const stop = yield* chat.brain.chat.session["session.interrupt"]({
        params: { sessionID: chat.brain.id },
        query: { resume: true },
      }).pipe(Effect.forkChild({ startImmediately: true }))
      // oxlint-disable-next-line ren/no-comments -- Reads that take the path of the stop, so the stop is at its lock when they are done.
      yield* Effect.repeat(chat.brain.chat.session["session.get"]({ params: { sessionID: chat.brain.id } }), {
        times: 20,
      })
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(note)
      yield* Fiber.join(stop)
      script.set({ reply: "unexpected restart" })
      const restarted = yield* chat.restart()
      yield* ended(restarted)
      expect(script.calls).toHaveLength(1)
      expect((yield* kinds(restarted, chat.sessionID)).at(-1)).toBe("idle:interrupted")
    }),
  limit,
)

it.live(
  "a move of a brain that died continues a turn only when no person stopped it",
  () =>
    Effect.gen(function* () {
      const moved = Effect.fnUntraced(function* (options: { readonly isStopped: boolean; readonly isOpen: boolean }) {
        const chat = yield* crashing
        const script = Shared.stub().script({ hold: true })
        yield* chat.brain.send(script.marker)
        yield* Effect.promise(() => script.called())
        yield* chat.crash()
        if (options.isStopped)
          yield* chat.brain.chat.session["session.interrupt"]({ params: { sessionID: chat.brain.id }, query: {} })
        const restarted = yield* chat.restart([], { cold: true, saves: true })
        if (options.isOpen) yield* restarted.opened.get
        // oxlint-disable-next-line ren/no-comments -- A note that would continue the chat, and came after the stop.
        if (options.isStopped)
          yield* restarted.keepNotes([
            {
              sessionId: chat.brain.id,
              id: SessionMessage.ID.create(),
              text: "Check first.",
              description: "Ren replaced the device",
              note: { type: "brainReplaced", stoppedSubagents: [], isFilesLost: true },
              continues: true,
            },
          ])
        const answer = yield* restarted.client.brain["brain.stop"]({ query: { reason: "move" } })
        return answer.interrupted?.map((id) => (id === chat.brain.id ? "the chat" : id))
      })
      // oxlint-disable-next-line ren/no-comments -- Ren itself ends the turn for a move, and the brain dies before the turn ended. The list of the chats is gone too, as with a brain of an older version.
      const endedByRen = Effect.fnUntraced(function* (options: { readonly isOpen: boolean }) {
        const chat = yield* crashing
        const script = Shared.stub().script({ hold: true })
        yield* chat.brain.send(script.marker)
        yield* Effect.promise(() => script.called())
        yield* chat.crash()
        yield* chat.brain.client.brain["brain.stop"]({ query: { reason: "move" } })
        expect(chat.stored.has(`ren:stopped-turn:${chat.brain.id}`)).toBe(true)
        chat.stored.delete("ren:cut-off-by-move")
        const restarted = yield* chat.restart([], { cold: true, saves: true })
        if (options.isOpen) yield* restarted.opened.get
        const answer = yield* restarted.client.brain["brain.stop"]({ query: { reason: "move" } })
        return answer.interrupted?.map((id) => (id === chat.brain.id ? "the chat" : id))
      })
      expect({
        endedByRen: yield* endedByRen({ isOpen: false }),
        endedByRenOpen: yield* endedByRen({ isOpen: true }),
        cold: yield* moved({ isStopped: false, isOpen: false }),
        coldStopped: yield* moved({ isStopped: true, isOpen: false }),
        open: yield* moved({ isStopped: false, isOpen: true }),
        openStopped: yield* moved({ isStopped: true, isOpen: true }),
      }).toEqual({
        endedByRen: ["the chat"],
        endedByRenOpen: ["the chat"],
        cold: ["the chat"],
        coldStopped: [],
        open: ["the chat"],
        openStopped: [],
      })
    }),
  limit,
)

it.live(
  "a brain that died after it named a turn for a move looks again whether that turn still waits",
  () =>
    Effect.gen(function* () {
      const asked = Effect.fnUntraced(function* (
        between: (
          brain: BrainTest.Service["Service"],
          chat: Session.ID,
          marker: string,
        ) => Effect.Effect<unknown, unknown>,
        // oxlint-disable-next-line ren/no-comments -- A turn goes on only while the brain can save it.
        options = { saves: true },
      ) {
        const chat = yield* crashing
        const script = Shared.stub().script({ hold: true })
        yield* chat.brain.send(script.marker)
        yield* Effect.promise(() => script.called())
        yield* chat.crash()
        chat.stored.set("ren:cut-off-by-move", JSON.stringify([chat.brain.id]))
        const restarted = yield* chat.restart([], { cold: true, ...options })
        yield* between(restarted, chat.brain.id, script.marker)
        const answer = yield* restarted.client.brain["brain.stop"]({ query: { reason: "move" } })
        return answer.interrupted?.map((id) => (id === chat.brain.id ? "the chat" : id))
      })
      // oxlint-disable-next-line ren/no-comments -- No Ren takes the save, so the stop says so. It holds all the same.
      const stop = (brain: BrainTest.Service["Service"], sessionID: Session.ID) =>
        brain.chat.session["session.interrupt"]({ params: { sessionID }, query: {} }).pipe(
          Effect.catchTag("UnavailableError", () => Effect.void),
        )
      const named = yield* Effect.all(
        {
          waiting: asked(() => Effect.void),
          goesOn: asked((brain, _id, marker) => Effect.andThen(brain.checkUp, continued(marker)), { saves: false }),
          stoppedFirst: asked(stop),
          stoppedLater: asked(
            (brain, id, marker) =>
              brain.checkUp.pipe(
                Effect.andThen(continued(marker)),
                Effect.andThen(stop(brain, id)),
                Effect.andThen(brain.opencode.experimental.session.wait({ sessionID: SessionID.make(id) })),
              ),
            { saves: false },
          ),
          namedBefore: asked((brain) => brain.client.brain["brain.stop"]({ query: { reason: "move" } })),
        },
        { concurrency: "unbounded" },
      )
      expect(named).toEqual({
        waiting: ["the chat"],
        goesOn: ["the chat"],
        stoppedFirst: [],
        stoppedLater: [],
        namedBefore: ["the chat"],
      })
    }),
  limit,
)

it.live(
  "two stops at once both survive a crash before OpenCode settles either turn",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const other = Session.ID.create()
      yield* chat.brain.start({ sessionId: other })
      const chats = [chat.brain.id, other]
      const scripts = yield* Effect.forEach(chats, (id) =>
        Effect.gen(function* () {
          const script = Shared.stub().script({ hold: true })
          yield* chat.brain.driver.prompt(id, script.marker)
          yield* Effect.promise(() => script.called())
          return script
        }),
      )
      yield* chat.crash()
      yield* Effect.forEach(
        chats,
        (sessionID) => chat.brain.chat.session["session.interrupt"]({ params: { sessionID }, query: {} }),
        { concurrency: "unbounded" },
      )
      for (const script of scripts) script.set({ reply: "unexpected restart" })
      const restarted = yield* chat.restart()
      yield* ended(restarted)
      for (const id of chats) expect((yield* kinds(restarted, SessionID.make(id))).at(-1)).toBe("idle:interrupted")
      expect(scripts.map((script) => script.calls.length)).toEqual([1, 1])
    }),
  limit,
)

// oxlint-disable-next-line ren/no-comments -- A chat whose subagent works on a held request while the chat itself answers a second message.
const withSubagent = Effect.fnUntraced(function* (chat: Effect.Success<typeof crashing>) {
  const own = Shared.stub().script({ hold: true })
  const first = Shared.stub().script({
    tool: { name: "subagent", input: { agent: "general", description: "Look", prompt: `${own.marker} look` } },
  })
  yield* chat.brain.send(first.marker)
  yield* Effect.promise(() => own.called())
  const child = (yield* chat.brain.opencode.session.list({ parentID: chat.sessionID })).data.at(0)
  if (!child) return yield* Effect.die(new Error("The subagent did not start"))
  yield* chat.brain.opencode.experimental.session.wait({ sessionID: chat.sessionID })
  const held = Shared.stub().script({ hold: true })
  yield* chat.brain.send(held.marker)
  yield* Effect.promise(() => held.called())
  return { own, held, child: child.id }
})

it.live(
  "a stop also ends the subagents of the chat, and none starts again or wakes the chat, also when the brain dies first",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const work = yield* withSubagent(chat)
      yield* chat.crash()
      yield* chat.brain.chat.session["session.interrupt"]({
        params: { sessionID: chat.brain.id },
        query: { resume: true },
      })
      work.own.set({ reply: "unexpected restart" })
      work.held.set({ reply: "unexpected restart" })
      const restarted = yield* chat.restart()
      for (const brain of [chat.brain, restarted]) {
        yield* ended(brain)
        expect((yield* kinds(brain, chat.sessionID)).at(-1)).toBe("idle:interrupted")
        expect((yield* kinds(brain, work.child)).at(-1)).toBe("idle:interrupted")
      }
      expect([work.own.calls.length, work.held.calls.length]).toEqual([1, 1])
    }),
  limit,
)

it.live(
  "a subagent that a person wrote to after the stop goes on after a crash",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const work = yield* withSubagent(chat)
      yield* chat.brain.chat.session["session.interrupt"]({ params: { sessionID: chat.brain.id }, query: {} })
      const next = Shared.stub().script({ hold: true })
      yield* chat.brain.driver.prompt(Session.ID.make(work.child), next.marker)
      yield* Effect.promise(() => next.called())
      yield* chat.crash()
      next.set({ reply: "continued" })
      work.held.set({ reply: "told" })
      const restarted = yield* chat.restart()
      yield* continued(next.marker)
      yield* ended(restarted)
      expect((yield* kinds(restarted, work.child)).at(-1)).toBe("idle:succeeded")
    }),
  limit,
)

it.live(
  "a report of a subagent that waits for the running turn does not start the chat again after a stop",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const work = yield* withSubagent(chat)
      work.own.release()
      yield* chat.brain.opencode.session.inbox
        .list({ sessionID: chat.sessionID })
        .pipe(Effect.repeat({ until: (waiting) => waiting.length > 0, schedule: Schedule.spaced("20 millis") }))
      yield* chat.brain.chat.session["session.interrupt"]({
        params: { sessionID: chat.brain.id },
        query: { resume: true },
      })
      yield* ended(chat.brain)
      expect((yield* kinds(chat.brain, chat.sessionID)).at(-1)).toBe("idle:interrupted")
      expect(work.held.calls).toHaveLength(1)
    }),
  limit,
)

it.live(
  "a stop counts only for its own turn: a later turn that is cut off continues",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const first = Shared.stub().script({ hold: true })
      yield* chat.brain.send(`first ${first.marker}`)
      yield* Effect.promise(() => first.called())
      yield* chat.brain.chat.session["session.interrupt"]({ params: { sessionID: chat.brain.id }, query: {} })
      yield* chat.brain.opencode.experimental.session.wait({ sessionID: chat.sessionID })
      const second = Shared.stub().script({ hold: true })
      yield* chat.brain.send(`second ${second.marker}`)
      yield* Effect.promise(() => second.called())
      yield* chat.crash()
      second.set({ reply: "continued" })
      const restarted = yield* chat.restart()
      yield* continued(second.marker)
      yield* ended(restarted)
      expect((yield* kinds(restarted, chat.sessionID)).at(-1)).toBe("idle:succeeded")
    }),
  limit,
)

it.live(
  "the turn of an archived chat is not continued, and neither is its subagent’s",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const own = Shared.stub().script({ hold: true })
      const root = Shared.stub().script({
        tool: { name: "subagent", input: { agent: "general", description: "Look", prompt: `${own.marker} look` } },
      })
      yield* chat.brain.send(`root ${root.marker}`)
      yield* Effect.promise(() => own.called())
      const child = (yield* chat.brain.opencode.session.list({ parentID: chat.sessionID })).data.at(0)
      if (!child) return yield* Effect.die(new Error("The subagent did not start"))
      yield* chat.brain.opencode.experimental.session.wait({ sessionID: chat.sessionID })
      const held = Shared.stub().script({ hold: true })
      yield* chat.brain.send(held.marker)
      yield* Effect.promise(() => held.called())
      const queued = Shared.stub().script()
      yield* chat.brain.send(`later ${queued.marker}`, { delivery: "queue" })
      yield* chat.crash()
      own.set({ reply: "unexpected restart" })
      held.set({ reply: "unexpected restart" })
      const restarted = yield* chat.restart([chat.sessionID])
      yield* ended(restarted)
      expect(queued.calls).toHaveLength(0)
      expect(yield* restarted.opencode.session.inbox.list({ sessionID: chat.sessionID })).toHaveLength(1)
      expect((yield* kinds(restarted, chat.sessionID)).at(-1)).toBe("idle:interrupted")
      expect((yield* kinds(restarted, child.id)).at(-1)).toBe("idle:interrupted")
      expect([held.calls.length, own.calls.length]).toEqual([1, 1])
    }),
  limit,
)

it.live(
  "an archived chat with an accepted prompt still waiting for execution does not wake on restart",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const queued = Shared.stub().script()
      yield* chat.brain.opencode.session.prompt({
        sessionID: chat.sessionID,
        text: queued.marker,
        resume: false,
      })
      yield* chat.crash("update session_v2 set doorbell = 1")
      const restarted = yield* chat.restart([chat.sessionID])
      yield* ended(restarted)
      yield* restarted.opencode.experimental.session.wait({ sessionID: chat.sessionID })
      expect(yield* restarted.opencode.session.inbox.list({ sessionID: chat.sessionID })).toHaveLength(1)
      expect(queued.calls).toHaveLength(0)
    }),
  limit,
)

it.live(
  "OpenCode still transfers an older inbox wake to the doorbell, except for an archived chat",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const other = Session.ID.create()
      yield* chat.brain.start({ sessionId: other })
      const archived = Shared.stub().script()
      const open = Shared.stub().script()
      yield* chat.brain.opencode.session.prompt({ sessionID: chat.sessionID, text: archived.marker, resume: false })
      yield* chat.brain.opencode.session.prompt({ sessionID: SessionID.make(other), text: open.marker, resume: false })
      yield* chat.crash("update session_inbox set wake_on_restart = 1")
      const restarted = yield* chat.restart([chat.sessionID])
      yield* Effect.promise(() => open.called())
      yield* ended(restarted)
      expect(archived.calls).toHaveLength(0)
      expect(yield* restarted.opencode.session.inbox.list({ sessionID: chat.sessionID })).toHaveLength(1)
    }),
  limit,
)

it.live(
  "a question that waits when the brain dies is asked again, and its answer continues the turn",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const script = Shared.stub().script({ tool: question })
      const forms = (brain: BrainTest.Service["Service"]) =>
        brain.opencode.session.form
          .list({ sessionID: chat.sessionID })
          .pipe(Effect.repeat({ until: (all) => all.length > 0, schedule: Schedule.spaced("20 millis") }))
      yield* chat.brain.send(`ask ${script.marker}`)
      const before = yield* forms(chat.brain)
      yield* chat.crash()
      const restarted = yield* chat.restart()
      const again = (yield* forms(restarted)).at(0)
      expect(again?.fields).toEqual(before.at(0)?.fields)
      expect(again?.metadata).toEqual(before.at(0)?.metadata)
      expect(script.calls).toHaveLength(1)
      if (!again) return
      yield* restarted.opencode.session.form.reply({
        sessionID: chat.sessionID,
        formID: again.id,
        answer: { q0: "A" },
      })
      const call = yield* continued(script.marker)
      expect(JSON.stringify(call.body.messages.filter((message) => message.role === "tool"))).toContain("Which one?")
      yield* ended(restarted)
      expect((yield* tools(restarted, chat.sessionID)).map((tool) => tool.state.status)).toEqual(["completed"])
      expect((yield* kinds(restarted, chat.sessionID)).at(-1)).toBe("idle:succeeded")
    }),
  limit,
)

it.live(
  "an answer whose result cannot be written is not accepted",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const script = Shared.stub().script({ tool: question })
      const params = { sessionID: chat.brain.id }
      yield* chat.brain.send(`ask ${script.marker}`)
      const forms = yield* chat.brain.chat.session["session.form.list"]({ params }).pipe(
        Effect.repeat({ until: (all) => all.length > 0, schedule: Schedule.spaced("20 millis") }),
      )
      const form = forms.at(0)
      if (!form) return yield* Effect.die(new Error("No question"))
      const database = new Database(join(chat.folder, "first.db"))
      database.run(
        `create trigger full_disk before update on session_part when new.data like '%Violet%'
         begin select raise(abort, 'the disk is full'); end`,
      )
      database.close()
      const reply = chat.brain.chat.session["session.form.reply"]({
        params: { ...params, formID: form.id },
        payload: { answer: { q0: "Violet" } },
      })
      expect(yield* Effect.result(reply)).toMatchObject({ _tag: "Failure" })
    }),
  limit,
)

it.live(
  "a stop while a question is asked again ends the turn and the question",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const script = Shared.stub().script({ tool: question })
      const asked = (brain: BrainTest.Service["Service"]) =>
        brain.opencode.session.form
          .list({ sessionID: chat.sessionID })
          .pipe(Effect.repeat({ until: (all) => all.length > 0, schedule: Schedule.spaced("20 millis") }))
      yield* chat.brain.send(`ask ${script.marker}`)
      yield* asked(chat.brain)
      yield* chat.crash()
      const restarted = yield* chat.restart()
      yield* asked(restarted)
      yield* restarted.chat.session["session.interrupt"]({ params: { sessionID: chat.brain.id }, query: {} })
      yield* ended(restarted)
      expect((yield* tools(restarted, chat.sessionID)).map((tool) => tool.state.status)).toEqual(["error"])
      expect((yield* kinds(restarted, chat.sessionID)).at(-1)).toBe("idle:interrupted")
      expect(script.calls).toHaveLength(1)
    }),
  limit,
)

it.live(
  "a call that ran when the brain died fails with the text that it may have run, and the turn continues",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const script = Shared.stub().script({ tool: question })
      yield* chat.brain.send(`run ${script.marker}`)
      yield* chat.brain.opencode.event.subscribe().pipe(
        Stream.filter((event) => event.type === "form.created"),
        Stream.runHead,
        Effect.raceFirst(
          chat.brain.opencode.session.form
            .list({ sessionID: chat.sessionID })
            .pipe(Effect.repeat({ until: (all) => all.length > 0, schedule: Schedule.spaced("20 millis") })),
        ),
      )
      yield* chat.crash(
        `update session_part set data = json_set(data, '$.name', 'shell', '$.state.input', json('{"command":"bun test"}')) where type = 'tool'`,
      )
      const restarted = yield* chat.restart()
      const call = yield* continued(script.marker)
      const told = JSON.stringify(call.body.messages.filter((message) => message.role === "tool"))
      expect(told).toContain(
        "Ren restarted while the command ran. The command may have run. Check before you run it again.",
      )
      yield* ended(restarted)
      expect((yield* kinds(restarted, chat.sessionID)).at(-1)).toBe("idle:succeeded")
    }),
  limit,
)

it.live(
  "after 10 tries a turn ends with an error and one note, and the next message starts a new turn",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const script = Shared.stub().script({ hold: true })
      yield* chat.brain.send(`go ${script.marker}`)
      yield* Effect.promise(() => script.called())
      const queued = Shared.stub().script()
      const messageId = Session.MessageID.create()
      yield* chat.brain.send(`later ${queued.marker}`, { delivery: "queue", messageId })
      yield* chat.crash("update session_v2 set resume_attempts = 10")
      const inbox = (brain: BrainTest.Service["Service"]) =>
        brain.opencode.session.inbox
          .list({ sessionID: chat.sessionID })
          .pipe(Effect.map((items) => items.map((prompt) => String(prompt.id))))
      yield* Effect.scoped(
        Effect.gen(function* () {
          const first = yield* chat.restart()
          yield* ended(first)
          expect(yield* inbox(first)).toEqual([messageId])
        }),
      )
      const restarted = yield* chat.restart()
      yield* ended(restarted)
      expect(yield* inbox(restarted)).toEqual([messageId])
      expect(script.calls).toHaveLength(1)
      expect(queued.calls).toHaveLength(0)
      const shown = (yield* restarted.chat.session["session.messages"]({
        params: { sessionID: chat.brain.id },
        query: {},
      })).items.toReversed()
      const text = "This turn was interrupted too many times. Ren stopped it."
      expect(
        shown.filter((message) => message.type === "synthetic" && message.metadata?.source === "ren.note"),
      ).toHaveLength(1)
      expect(shown.slice(-2)).toMatchObject([
        {
          type: "synthetic",
          description: text,
          metadata: { source: "ren.note", note: { type: "turnStopped", reason: "tooManyTries" } },
        },
        { type: "idle", outcome: "failed", error: { message: text } },
      ])
      const next = Shared.stub().script({ reply: "next" })
      yield* restarted.send(`Continue. ${next.marker}`)
      yield* restarted.opencode.experimental.session.wait({ sessionID: chat.sessionID })
      expect(next.calls).toHaveLength(1)
      expect(yield* inbox(restarted)).toEqual([])
      const messages = yield* restarted.opencode.message.list({ sessionID: chat.sessionID, order: "asc" })
      expect(messages.data.filter((message) => String(message.id) === messageId)).toHaveLength(1)
    }),
  limit,
)

it.live(
  "a cut-off turn that no process continues is continued by the next check-up",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const script = Shared.stub().script({ reply: "resumed" })
      yield* chat.brain.send(`go ${script.marker}`)
      yield* chat.brain.opencode.experimental.session.wait({ sessionID: chat.sessionID })
      const database = new Database(join(chat.folder, "first.db"))
      database.run("update session_v2 set time_suspended = 1")
      database.close()
      yield* chat.brain.checkUp
      yield* continued(script.marker)
      yield* ended(chat.brain)
    }),
  limit,
)

it.live(
  "a brain that died while its chat moved does not continue the chat, and continues it once when Ren gives it back",
  () =>
    Effect.gen(function* () {
      const chat = yield* crashing
      const script = Shared.stub().script({ hold: true })
      yield* chat.brain.send(script.marker)
      yield* Effect.promise(() => script.called())
      yield* chat.crash()
      const params = { id: chat.brain.id }
      const moveId = SessionFiles.MoveID.create()
      const first = yield* chat.brain.client.brain["brain.holdSession"]({
        params,
        payload: { moveId, forMs: 600_000 },
      })
      expect(first.wasRunning).toBe(true)
      script.set({ reply: "continued" })
      const restarted = yield* chat.restart()
      yield* restarted.checkUp
      expect(yield* restarted.opencode.session.active()).toEqual({})
      const second = yield* restarted.client.brain["brain.holdSession"]({ params, payload: { moveId, forMs: 600_000 } })
      expect(second.heldSince).toEqual(first.heldSince)
      expect(second.wasRunning).toBe(true)
      expect(script.calls).toHaveLength(1)
      yield* restarted.client.brain["brain.releaseSession"]({ params, payload: { moveId, note: null } })
      yield* Effect.promise(() => script.called(2))
      yield* restarted.opencode.experimental.session.wait({ sessionID: chat.sessionID })
      yield* restarted.checkUp
      expect(script.calls).toHaveLength(2)
      expect((yield* kinds(restarted, chat.sessionID)).at(-1)).toBe("idle:succeeded")
    }),
  limit,
)
