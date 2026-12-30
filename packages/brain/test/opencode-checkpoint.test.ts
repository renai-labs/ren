import { afterAll, describe, expect } from "bun:test"
import { Database } from "bun:sqlite"
import { AbsolutePath, Agent, Model, Provider, Session, SessionMessage } from "@opencode/client/effect"
import { testEffect } from "@ren/executor/testing"
import { Context, Effect, Fiber, Layer, ManagedRuntime, Schedule } from "effect"
import { join } from "node:path"
import { BrainTest } from "./lib/brain.js"
import { Shared } from "./lib/shared.js"
import { StubModel } from "./lib/stub-model.js"
import { WriteLog } from "./lib/write-log.js"

const stub = Shared.stub()

const open = Effect.fnUntraced(function* () {
  const file = join(yield* WriteLog.folder, "opencode.db")
  const brain = yield* BrainTest.make({ database: file, plugin: BrainTest.instantRetry })
  const db = new Database(file)
  yield* Effect.addFinalizer(() => Effect.sync(() => db.close()))
  yield* brain.start({ interactive: false })
  const log = WriteLog.record(db)
  const client = brain.opencode
  const directory = AbsolutePath.make(brain.directory)
  const create = (input: { readonly parentID?: Session.ID } = {}) =>
    client.session.create({ location: { directory }, ...input }).pipe(Effect.orDie)
  const turn = Effect.fnUntraced(function* (sessionID: Session.ID, script: StubModel.Script, text = "") {
    yield* client.session.prompt({ sessionID, text: `${text} ${script.marker}` }).pipe(Effect.orDie)
    yield* Effect.promise(() => script.called())
    yield* client.experimental.session.wait({ sessionID }).pipe(Effect.orDie)
  })
  const shell = Effect.fnUntraced(function* (sessionID: Session.ID, command: string) {
    yield* client.session.shell({ sessionID, command }).pipe(Effect.orDie)
    yield* client.experimental.session.wait({ sessionID }).pipe(Effect.orDie)
  })
  const messages = (sessionID: Session.ID) =>
    db
      .query<{ id: string; type: string; seq: number }, [string]>(
        "select id, type, seq from session_message where session_id = ? order by seq, id",
      )
      .all(sessionID)
  return { brain, db, log, client, directory, create, turn, shell, messages }
})

type Opened = Effect.Success<ReturnType<typeof open>>

class SharedBrain extends Context.Service<SharedBrain, Opened>()("@ren/brain/test/OpenCodeCheckpoint/SharedBrain") {}

const shared = ManagedRuntime.make(Layer.effect(SharedBrain, open()))

afterAll(() => shared.dispose())

const it = testEffect(Layer.empty)

const operations: ReadonlyArray<readonly [string, (opened: Opened) => Effect.Effect<unknown>]> = [
  ["a turn", (o) => Effect.flatMap(o.create(), (session) => o.turn(session.id, stub.script()))],
  [
    "a tool call",
    (o) =>
      Effect.flatMap(o.create(), (session) =>
        o.turn(session.id, stub.script({ tool: { name: "skill", input: { name: "missing" } } })),
      ),
  ],
  [
    "a retry",
    (o) =>
      Effect.gen(function* () {
        const session = yield* o.create()
        const script = stub.script({ status: 503 })
        yield* o.client.session.prompt({ sessionID: session.id, text: script.marker }).pipe(Effect.orDie)
        yield* Effect.promise(() => script.called())
        script.set({})
        yield* Effect.promise(() => script.called(2))
        yield* o.client.experimental.session.wait({ sessionID: session.id }).pipe(Effect.orDie)
      }),
  ],
  ["a shell command", (o) => Effect.flatMap(o.create(), (session) => o.shell(session.id, "echo shell"))],
  [
    "a shell that ends after the session is idle",
    (o) =>
      Effect.gen(function* () {
        const session = yield* o.create()
        const flag = join(o.brain.directory, `release-${session.id}`)
        const shell = yield* Effect.forkChild(
          o.client.session
            .shell({ sessionID: session.id, command: `while [ ! -e ${flag} ]; do sleep 0.01; done; echo ended` })
            .pipe(Effect.orDie),
        )
        yield* Effect.sync(() => o.messages(session.id).some((message) => message.type === "shell")).pipe(
          Effect.repeat({ until: Boolean, schedule: Schedule.spaced("10 millis") }),
        )
        yield* o.turn(session.id, stub.script())
        const idle = o.log.mark()
        yield* Effect.promise(() => Bun.write(flag, ""))
        yield* Fiber.join(shell)
        expect(
          o.log
            .read(idle)
            .filter((write) => write.tbl === "session_message" && write.new?.type === "shell")
            .map((write) => write.op),
        ).toContain("update")
      }),
  ],
  [
    "a revert",
    (o) =>
      Effect.gen(function* () {
        const session = yield* o.create()
        yield* o.turn(session.id, stub.script())
        yield* o.turn(session.id, stub.script())
        const second = o.messages(session.id).filter((message) => message.type === "user")[1]
        if (!second) return yield* Effect.die(new Error("The second user message is missing"))
        yield* o.client.session.revert
          .stage({ sessionID: session.id, messageID: SessionMessage.ID.make(second.id) })
          .pipe(Effect.orDie)
        yield* o.client.session.revert.commit({ sessionID: session.id }).pipe(Effect.orDie)
      }),
  ],
  [
    "a compaction",
    (o) =>
      Effect.gen(function* () {
        const session = yield* o.create()
        yield* o.turn(session.id, stub.script())
        yield* o.client.session.compact({ sessionID: session.id }).pipe(Effect.orDie)
        yield* o.client.experimental.session.wait({ sessionID: session.id }).pipe(Effect.orDie)
      }),
  ],
  [
    "a title change",
    (o) =>
      Effect.flatMap(o.create(), (session) =>
        o.client.session.update({ sessionID: session.id, title: "Renamed" }).pipe(Effect.orDie),
      ),
  ],
  [
    "an agent switch",
    (o) =>
      Effect.flatMap(o.create(), (session) =>
        o.client.session.switchAgent({ sessionID: session.id, agent: Agent.ID.make("plan") }).pipe(Effect.orDie),
      ),
  ],
  [
    "a model switch",
    (o) =>
      Effect.flatMap(o.create(), (session) =>
        o.client.session
          .switchModel({
            sessionID: session.id,
            model: { providerID: Provider.ID.make("stub"), id: Model.ID.make("stub-other") },
          })
          .pipe(Effect.orDie),
      ),
  ],
  [
    "a change to instructions",
    (o) =>
      Effect.flatMap(o.create(), (session) =>
        o.client.experimental.session.instructions.entry
          .put({ sessionID: session.id, key: "ren.test", value: "Answer briefly." })
          .pipe(Effect.orDie),
      ),
  ],
  [
    "a change to permissions",
    (o) =>
      Effect.flatMap(o.create(), (session) =>
        o.client.session
          .update({ sessionID: session.id, permissions: [{ action: "skill", resource: "*", effect: "deny" }] })
          .pipe(Effect.orDie),
      ),
  ],
  [
    "a subagent",
    (o) =>
      Effect.gen(function* () {
        const session = yield* o.create()
        const child = stub.script()
        yield* o.turn(
          session.id,
          stub.script({
            tool: {
              name: "subagent",
              input: { agent: "general", description: "Look", prompt: `${child.marker} look` },
            },
          }),
        )
        yield* Effect.promise(() => child.called())
      }),
  ],
  [
    "a fork",
    (o) =>
      Effect.gen(function* () {
        const session = yield* o.create()
        yield* o.turn(session.id, stub.script())
        yield* o.client.session.fork({ sessionID: session.id }).pipe(Effect.orDie)
      }),
  ],
  [
    "an import",
    (o) =>
      Effect.gen(function* () {
        const session = yield* o.create()
        yield* o.turn(session.id, stub.script())
        const exported = yield* o.client.experimental.session.export({ sessionID: session.id }).pipe(Effect.orDie)
        yield* o.client.session.remove({ sessionID: session.id }).pipe(Effect.orDie)
        yield* o.client.experimental.session
          .import({ info: exported.info, messages: exported.messages })
          .pipe(Effect.orDie)
      }),
  ],
  [
    "a delete",
    (o) =>
      Effect.gen(function* () {
        const session = yield* o.create()
        yield* o.turn(session.id, stub.script())
        yield* o.client.session.remove({ sessionID: session.id }).pipe(Effect.orDie)
      }),
  ],
]

describe("OpenCode checkpoint", () => {
  for (const operation of operations)
    it.live(
      `${operation[0]}: each message write changes E of its session, and a session write that leaves E the same changes only time_suspended, resume_attempts and doorbell`,
      () =>
        Effect.gen(function* () {
          const opened = yield* Effect.promise(() => shared.runPromise(SharedBrain))
          const from = opened.log.mark()
          yield* operation[1](opened)
          WriteLog.expectCovered(opened.log.read(from))
        }),
    )

  it.live(
    "a second read-only connection reads E, L and the rows in one read transaction during a turn, with no SQLITE_BUSY",
    () =>
      Effect.gen(function* () {
        const opened = yield* Effect.promise(() => shared.runPromise(SharedBrain))
        const reader = new Database(opened.db.filename, { readonly: true })
        yield* Effect.addFinalizer(() => Effect.sync(() => reader.close()))
        const session = yield* opened.create()
        const script = stub.script({ reply: "word ".repeat(300), dripMs: 1 })
        const read = Effect.sync(() => {
          reader.run("begin")
          const sequence = reader
            .query<{ seq: number }, [string]>("select seq from event_sequence where aggregate_id = ?")
            .get(session.id)
          const ids = reader
            .query<{ id: string }, [string]>("select id from session_message where session_id = ? order by seq, id")
            .all(session.id)
          const rows = ids.filter(
            (row) =>
              reader
                .query<{ id: string }, [string, string]>(
                  "select id from session_message where session_id = ? and id = ?",
                )
                .get(session.id, row.id) !== null,
          )
          reader.run("commit")
          return { seq: sequence?.seq ?? null, listed: ids.length, read: rows.length }
        })
        yield* opened.client.session.prompt({ sessionID: session.id, text: script.marker }).pipe(Effect.orDie)
        yield* Effect.promise(() => script.called())
        const idle = () =>
          opened.log
            .read()
            .some((write) => write.tbl === "session_message" && write.sid === session.id && write.new?.type === "idle")
        const counted = { reads: 0, writesDuring: opened.log.mark() }
        yield* read.pipe(
          Effect.tap(() => Effect.sync(() => counted.reads++)),
          Effect.andThen(Effect.yieldNow),
          Effect.repeat({ while: () => !idle() }),
        )
        const reads = yield* read
        expect(opened.db.query<{ journal_mode: string }, []>("pragma journal_mode").get()?.journal_mode).toBe("wal")
        expect(counted.reads).toBeGreaterThan(10)
        expect(opened.log.read(counted.writesDuring).length).toBeGreaterThan(10)
        expect(reads.listed).toBe(reads.read)
        expect(reads.seq).toBe(
          opened.db
            .query<{ seq: number }, [string]>("select seq from event_sequence where aggregate_id = ?")
            .get(session.id)?.seq ?? null,
        )
      }),
  )
})
