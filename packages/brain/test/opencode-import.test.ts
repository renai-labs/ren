import { Database } from "bun:sqlite"
import { expect, setDefaultTimeout } from "bun:test"
import { AbsolutePath, OpenCode, type OpenCodeClient, SessionMessage } from "@opencode/client/effect"
import { VideoID } from "@opencode/schema/generate"
import { Location } from "@opencode/schema/location"
import { SessionID } from "@opencode/schema/session-id"
import { createEmbeddedRoutes } from "@opencode/server/routes"
import { OpenCodeFixtures } from "@ren/opencode-transcript/testing"
import { HandConnections } from "../src/hand/connections.js"
import { TestAccess } from "./lib/access.js"
import { Sync } from "@ren/schema/sync"
import { testEffect } from "@ren/executor/testing"
import { Session } from "@ren/schema/session"
import {
  Clock,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Schedule,
  Schema,
  Stream,
  Struct,
} from "effect"
import { FetchHttpClient, HttpServer } from "effect/http"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Env } from "../src/env.js"
import { OpenCodeServer } from "../src/harness/opencode/server.js"
import { RenWorkspaceDriver } from "../src/harness/opencode/workspace-driver.js"
import { BrainTest } from "./lib/brain.js"
import { OpenCodeRows } from "@ren/opencode-transcript/opencode-rows"
import { Shared } from "./lib/shared.js"
import type { StubModel } from "./lib/stub-model.js"

setDefaultTimeout(30_000)

const it = testEffect(Layer.empty)

const stub = Shared.stub()

const Stored = Schema.Array(Schema.Struct({ id: Schema.String, type: Schema.String, seq: Schema.Int }))

const all = (database: string, sql: string, ...params: ReadonlyArray<string>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => new Database(database, { readonly: true })),
    (db) => Effect.sync(() => db.query(sql).all(...params)),
    (db) => Effect.sync(() => db.close()),
  )

const stored = (database: string, sessionID: string) =>
  all(database, "select id, type, seq from session_message where session_id = ? order by seq, id", sessionID).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Stored)),
  )

const synced = Effect.fnUntraced(function* (database: string, sessionID: string) {
  const rows = yield* Schema.decodeUnknownEffect(Schema.Array(Sync.OpenCodeMessageRow))(
    yield* all(
      database,
      "select id, session_id, type, seq, data from session_message where session_id = ? order by seq, id",
      sessionID,
    ),
  )
  return yield* Effect.forEach(rows, (row) =>
    all(database, "select data from session_part where message_id = ? order by ordinal", row.id).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ data: Schema.String })))),
      Effect.flatMap((parts) =>
        OpenCodeRows.withParts(
          row,
          parts.map((part) => part.data),
        ),
      ),
    ),
  )
})

const exported = Effect.fnUntraced(function* (database: string, sessionID: string) {
  const row = (yield* all(database, "select * from session_v2 where id = ?", sessionID)).at(0)
  const rows = yield* synced(database, sessionID)
  return {
    info: OpenCodeRows.session(row),
    messages: yield* Effect.forEach(rows, OpenCodeRows.message),
  }
})

const folder = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), "ren-import-"))),
  (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
)

const open = Effect.fnUntraced(function* (id?: Session.ID) {
  const database = join(yield* folder, "opencode.db")
  return { ...(yield* BrainTest.make({ database, ...(id && { id }) })), database }
})

const turn = Effect.fnUntraced(function* (brain: Effect.Success<ReturnType<typeof open>>, text: string) {
  yield* brain.send(text)
  yield* brain.opencode.experimental.session.wait({ sessionID: SessionID.make(brain.id) })
})

const delegated = Effect.gen(function* () {
  const source = yield* open()
  yield* source.start()
  const answer = `child found ${crypto.randomUUID()}`
  const child = stub.script({ reply: answer })
  const parent = stub.script({
    tool: { name: "subagent", input: { agent: "general", description: "Look", prompt: `${child.marker} look` } },
  })
  yield* turn(source, `${parent.marker} delegate`)
  yield* all(source.database, "select data from session_message where session_id = ?", source.id).pipe(
    Effect.map((rows) => JSON.stringify(rows)),
    Effect.repeat({ until: (rows) => rows.includes(answer), schedule: Schedule.spaced("100 millis") }),
    Effect.timeout("30 seconds"),
  )
  yield* source.opencode.experimental.session.wait({ sessionID: SessionID.make(source.id) })
  const children = yield* Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: SessionID })))(
    yield* all(source.database, "select id from session_v2 where parent_id = ?", source.id),
  )
  expect(children).toHaveLength(1)
  return { source, parent, answer, childID: (yield* Effect.fromNullishOr(children.at(0))).id }
})

const importOf = (client: OpenCodeClient, data: Effect.Success<ReturnType<typeof exported>>) =>
  client.experimental.session.import({ info: data.info, messages: data.messages, location: data.info.location })

it.live(
  "restore rejects a synthetic queue payload that is not JSON before import, and a corrected retry succeeds",
  () =>
    Effect.gen(function* () {
      const recorded = yield* Effect.fromNullishOr(
        OpenCodeFixtures.recordings
          .flatMap((recording) => recording.chats)
          .find((chat) => chat.inbox.some((row) => row.type === "synthetic")),
      )
      const target = yield* open(recorded.session.id)
      const session = { ...recorded.session, directory: target.directory }
      const data = {
        session,
        messages: recorded.messages,
        chat: {
          id: session.id,
          harness: "opencode" as const,
          harnessVersion: null,
          parentId: session.parent_id,
          revertMessageId: null,
          session,
          inbox: recorded.inbox,
        },
      }
      const rejected = yield* target.transcript
        .restore({
          ...data,
          chat: {
            ...data.chat,
            inbox: data.chat.inbox.map((row) => (row.type === "synthetic" ? { ...row, payload: "not json" } : row)),
          },
        })
        .pipe(Effect.exit)
      expect(Exit.isFailure(rejected)).toBe(true)
      if (Exit.isSuccess(rejected)) return yield* Effect.die(new Error("Restore accepted a bad synthetic payload"))
      expect(
        rejected.cause.reasons.some((reason) => reason._tag === "Die" && Schema.isSchemaError(reason.defect)),
      ).toBe(true)
      expect(yield* target.transcript.has(session.id)).toBe(false)
      expect(yield* stored(target.database, session.id)).toEqual([])
      expect(yield* all(target.database, "select id from session_inbox where session_id = ?", session.id)).toEqual([])
      yield* target.transcript.restore(data)
      expect(yield* target.transcript.has(session.id)).toBe(true)
      expect<ReadonlyArray<string>>(
        (yield* target.opencode.session.inbox.list({ sessionID: SessionID.make(session.id) })).map((row) => row.id),
      ).toEqual(recorded.inbox.map((row) => row.id))
    }),
)

it.live("an import beside another session in the same directory shares its project and leaves it unchanged", () =>
  Effect.gen(function* () {
    const source = yield* open()
    yield* source.start()
    yield* turn(source, `${stub.script().marker} first`)
    const data = yield* exported(source.database, source.id)
    const target = yield* open(source.id)
    const other = yield* target.opencode.session.create({ location: { directory: data.info.location.directory } })
    yield* target.opencode.session.prompt({ sessionID: other.id, text: `${stub.script().marker} other` })
    yield* target.opencode.experimental.session.wait({ sessionID: other.id })
    const snapshot = Effect.all([
      all(target.database, "select * from project order by id"),
      all(target.database, "select * from session_v2 where id = ?", other.id),
      all(target.database, "select * from session_message where session_id = ? order by seq", other.id),
    ])
    const before = yield* snapshot
    expect((yield* importOf(target.opencode, data)).projectID).toBe(other.projectID)
    expect(yield* snapshot).toEqual(before)
  }),
)

it.live("a child imported before its parent fails with Session.NotFoundError", () =>
  Effect.gen(function* () {
    const tree = yield* delegated
    const target = yield* open(tree.source.id)
    expect(
      yield* importOf(target.opencode, yield* exported(tree.source.database, tree.childID)).pipe(Effect.flip),
    ).toMatchObject({ _tag: "SessionNotFoundError", sessionID: tree.source.id })
  }),
)

it.live("a second import of the same session fails with ImportConflictError", () =>
  Effect.gen(function* () {
    const source = yield* open()
    yield* source.start()
    yield* turn(source, `${stub.script().marker} first`)
    const data = yield* exported(source.database, source.id)
    const target = yield* open(source.id)
    yield* importOf(target.opencode, data)
    expect(yield* importOf(target.opencode, data).pipe(Effect.flip)).toMatchObject({
      _tag: "ConflictError",
      resource: source.id,
    })
  }),
)

it.live("import drops an unsettled assistant message and a running shell and numbers the rest from 1", () =>
  Effect.gen(function* () {
    const source = yield* open()
    yield* source.start()
    const sessionID = SessionID.make(source.id)
    yield* turn(source, `${stub.script().marker} first`)
    const held = stub.script({ hold: true })
    yield* source.send(`${held.marker} second`)
    yield* Effect.promise(() => held.called())
    const finish = join(yield* folder, "finish")
    Bun.spawnSync(["mkfifo", finish])
    const connected = yield* Deferred.make<void>()
    const running = yield* source.opencode.event.subscribe().pipe(
      Stream.tap((event) => (event.type === "server.connected" ? Deferred.succeed(connected, undefined) : Effect.void)),
      Stream.filter((event) => event.type === "session.shell.started"),
      Stream.runHead,
      Effect.forkScoped,
    )
    yield* Deferred.await(connected)
    yield* source.opencode.session.shell({ sessionID, command: `cat ${finish}` }).pipe(Effect.forkScoped)
    yield* Fiber.join(running)
    const data = yield* exported(source.database, source.id)
    yield* Effect.promise(() => writeFile(finish, ""))
    held.release()
    const unsettled = data.messages.filter(
      (message) =>
        (message.type === "assistant" && message.time.completed === undefined) ||
        (message.type === "shell" && message.status === "running"),
    )
    expect(unsettled.map((message) => message.type).toSorted()).toEqual(["assistant", "shell"])
    const target = yield* open(source.id)
    yield* importOf(target.opencode, data)
    const imported = yield* stored(target.database, source.id)
    const kept = data.messages.filter((message) => !unsettled.includes(message))
    expect(imported).toEqual(kept.map((message, index) => ({ id: message.id, type: message.type, seq: index + 1 })))
    yield* turn(target, `${stub.script().marker} next`)
    const next = (yield* stored(target.database, source.id)).slice(imported.length)
    expect(next.map((row) => row.type)).toEqual(["user", "assistant", "idle"])
    expect(next.every((row) => row.seq > imported.length)).toBe(true)
  }),
)

const withWorkspaces = Effect.fnUntraced(function* () {
  const database = join(yield* folder, "opencode.db")
  const connections = yield* Layer.build(
    HandConnections.layer.pipe(Layer.provide(TestAccess.fixed(new Map())), Layer.provide(FetchHttpClient.layer)),
  ).pipe(Effect.map((context) => Context.get(context, HandConnections.Service)))
  const host = yield* OpenCodeServer.make(
    (replacements) =>
      createEmbeddedRoutes(
        {
          database: { path: database },
          config: {
            project: false,
            content: Schema.decodeUnknownSync(Env.Vars)(Shared.vars(stub.url)).OPENCODE_CONFIG,
          },
          models: { fetch: false },
          fs: { filewatcher: false, fff: false },
        },
        [...replacements, ...RenWorkspaceDriver.replacements(connections)],
      ).pipe(Layer.provide(HttpServer.layerServices)),
    Shared.access(undefined, stub.url).endpoints,
    () => Effect.succeedNone,
    Option.some(connections),
  )
  const opencode = yield* OpenCode.make({ baseUrl: "http://opencode" }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(
      FetchHttpClient.Fetch,
      Object.assign(
        (input: string | URL | Request, init?: RequestInit) =>
          host.fetch(new Request(input instanceof Request ? input.url : String(input), init)),
        { preconnect: fetch.preconnect },
      ),
    ),
  )
  return { host, opencode, database }
})

it.live("the import route drops the workspace of a session, also after the host makes it with the ren provider", () =>
  Effect.gen(function* () {
    const id = Session.ID.create()
    const workspace = { id: RenWorkspaceDriver.workspaceId(id), provider: RenWorkspaceDriver.provider }
    const source = yield* withWorkspaces()
    const workspaceID = yield* source.host.workspaces.create(workspace)
    yield* source.host.sessions.create({
      id: SessionID.make(id),
      location: Location.Ref.make({ directory: AbsolutePath.make(yield* folder), workspaceID }),
    })
    const data = yield* exported(source.database, id)
    expect(data.info.location.workspaceID).toBe(workspaceID)
    const target = yield* withWorkspaces()
    expect(yield* target.host.workspaces.create(workspace)).toBe(workspaceID)
    yield* importOf(target.opencode, data)
    expect((yield* target.host.sessions.get(SessionID.make(id))).location).toEqual({
      directory: data.info.location.directory,
      workspaceID: undefined,
    })
    expect(yield* all(target.database, "select workspace_id from session_v2 where id = ?", id)).toEqual([
      { workspace_id: null },
    ])
  }),
)

it.live("a session imports with the ID of a session that the database deleted before", () =>
  Effect.gen(function* () {
    const source = yield* open()
    yield* source.start()
    yield* turn(source, `${stub.script().marker} first`)
    const data = yield* exported(source.database, source.id)
    const target = yield* open(source.id)
    yield* target.start()
    yield* turn(target, `${stub.script().marker} lost`)
    yield* target.opencode.session.remove({ sessionID: SessionID.make(source.id) })
    yield* importOf(target.opencode, data)
    yield* turn(target, `${stub.script().marker} next`)
    const rows = yield* stored(target.database, source.id)
    expect(rows.slice(0, data.messages.length).map((row) => row.id)).toEqual(data.messages.map((message) => message.id))
    expect(rows.slice(data.messages.length).map((row) => row.type)).toEqual(["user", "assistant", "idle"])
  }),
)

const roles = (call: StubModel.Call) =>
  call.body.messages
    .filter((message) => message.role !== "system")
    .map((message) =>
      message.tool_calls
        ? { role: message.role, tools: message.tool_calls.map((tool) => tool.function.name) }
        : { role: message.role, content: message.content },
    )

it.live(
  "a turn lost with its brain restores interrupted: its running question and chat shell settle once, and the next turn runs",
  () =>
    Effect.gen(function* () {
      const source = yield* open()
      yield* source.start()
      const sessionID = SessionID.make(source.id)
      yield* turn(source, `${stub.script().marker} first`)
      const connected = yield* Deferred.make<void>()
      const events = source.opencode.event
        .subscribe()
        .pipe(
          Stream.tap((event) =>
            event.type === "server.connected" ? Deferred.succeed(connected, undefined) : Effect.void,
          ),
        )
      const asked = yield* events.pipe(
        Stream.filter((event) => event.type === "form.created"),
        Stream.runHead,
        Effect.forkScoped,
      )
      yield* Deferred.await(connected)
      yield* source.send(
        stub.script({
          tool: {
            name: "question",
            input: { questions: [{ question: "Which?", header: "Pick", options: [{ label: "A", description: "a" }] }] },
          },
        }).marker,
      )
      yield* Fiber.join(asked)
      const finish = join(yield* folder, "finish")
      Bun.spawnSync(["mkfifo", finish])
      const running = yield* events.pipe(
        Stream.filter((event) => event.type === "session.shell.started"),
        Stream.runHead,
        Effect.forkScoped,
      )
      yield* source.opencode.session.shell({ sessionID, command: `cat ${finish}` }).pipe(Effect.forkScoped)
      yield* Fiber.join(running)
      const session = yield* Schema.decodeUnknownEffect(Sync.OpenCodeSessionRow)(
        (yield* all(
          source.database,
          `select ${Object.keys(Sync.OpenCodeSessionRow.fields).join(", ")} from session_v2 where id = ?`,
          source.id,
        )).at(0),
      )
      const messages = yield* synced(source.database, source.id)
      yield* Effect.promise(() => writeFile(finish, ""))
      const lost = (yield* Effect.forEach(messages, OpenCodeRows.message)).filter(
        (message) =>
          (message.type === "assistant" && message.time.completed === undefined) ||
          (message.type === "shell" && message.status === "running"),
      )
      expect(lost.map((message) => message.type).toSorted()).toEqual(["assistant", "shell"])
      const target = yield* open(source.id)
      const restored = { ...session, directory: target.directory }
      yield* target.transcript.restore({
        session: restored,
        messages,
        chat: {
          id: source.id,
          harness: "opencode",
          harnessVersion: null,
          parentId: null,
          revertMessageId: null,
          session: restored,
          inbox: [],
        },
      })
      const after = (yield* target.opencode.message.list({ sessionID, order: "asc", limit: 200 })).data
      expect<ReadonlyArray<string>>(after.map((message) => message.id)).toEqual(messages.map((message) => message.id))
      expect(after.filter((message) => lost.some((each) => each.id === message.id))).toMatchObject([
        {
          type: "assistant",
          error: { type: "aborted" },
          time: { completed: expect.anything() },
          content: [{ type: "tool", name: "question", state: { status: "error", error: { type: "aborted" } } }],
        },
        { type: "shell", status: "killed", time: { completed: expect.anything() } },
      ])
      const next = stub.script()
      yield* turn(target, `${next.marker} next`)
      expect(roles(yield* Effect.promise(() => next.called())).slice(-3)).toEqual([
        { role: "assistant", tools: ["question"] },
        { role: "tool", content: expect.stringContaining("updated or replaced") },
        { role: "user", content: expect.stringContaining(`${next.marker} next`) },
      ])
    }),
)

it.live(
  "a restore tells a chat once about each command, subagent and image that had not reported, and starts no turn",
  () =>
    Effect.gen(function* () {
      const source = yield* open()
      yield* source.start()
      yield* turn(source, `${stub.script().marker} first`)
      const session = yield* Schema.decodeUnknownEffect(Sync.OpenCodeSessionRow)(
        (yield* all(
          source.database,
          `select ${Object.keys(Sync.OpenCodeSessionRow.fields).join(", ")} from session_v2 where id = ?`,
          source.id,
        )).at(0),
      )
      const messages = yield* synced(source.database, source.id)
      const lost = Session.ID.create()
      const again = Session.ID.create()
      const row = (type: string, data: object): Sync.OpenCodeMessageRow => ({
        id: SessionMessage.ID.create(),
        session_id: source.id,
        type,
        seq: 1000,
        data: JSON.stringify({ time: { created: 1, completed: 2 }, ...data }),
      })
      const started = (name: string, input: object, metadata: object) => ({
        type: "tool",
        id: `call_${crypto.randomUUID()}`,
        name,
        state: { status: "completed", input, metadata, content: [{ type: "text", text: "started" }] },
        time: { created: 1, completed: 2 },
      })
      const work = (...content: ReadonlyArray<object>) =>
        row("assistant", { agent: "build", model: { id: "stub-model", providerID: "stub" }, content })
      const report = (metadata: object) => ({ text: "done", metadata: { ...metadata, state: "completed" } })
      const shell = (shellID: string, command: string) =>
        started("shell", { command }, { status: "running", shellID, truncated: false })
      const subagent = (sessionID: string, description: string) =>
        started("subagent", { agent: "general", description, prompt: "look" }, { status: "running", sessionID })
      const image = (jobID: string, path: string) => ({
        tool: "generate_image",
        status: "completed",
        input: { prompt: "A dot" },
        metadata: { path, model: "ren/image", jobID },
      })
      const restoredMessages = [
        ...messages,
        work(
          shell("sh_done", "echo done"),
          shell("sh_lost", "npm run build"),
          subagent(lost, "Look"),
          subagent(again, "Search"),
          started("shell", { command: "ls" }, { status: "completed", exit: 0, truncated: false }),
        ),
        row("synthetic", report({ source: "shell", shellID: "sh_done", jobID: "sh_done" })),
        row("synthetic", report({ source: "subagent", childID: again, agent: "general" })),
        work(
          started(
            "execute",
            { code: "images" },
            { toolCalls: [image("image_done", "/tmp/a"), image("image_lost", "/tmp/b")] },
          ),
          started(
            "generate_video",
            { prompt: "Waves" },
            { path: "/tmp/c.mp4", model: "openai:key/video", jobID: "video_lost" },
          ),
          subagent(again, "Search more"),
          shell("sh_waiting", "sleep 1"),
        ),
        row("synthetic", report({ source: "generate_image", jobID: "image_done", path: "/tmp/a" })),
      ].map((message, index) => Struct.assign(message, { seq: index + 1 }))
      const target = yield* open(source.id)
      const restored = { ...session, directory: target.directory }
      const data = {
        session: restored,
        messages: restoredMessages,
        chat: {
          id: source.id,
          harness: "opencode" as const,
          harnessVersion: null,
          parentId: null,
          revertMessageId: null,
          session: restored,
          inbox: [
            {
              id: SessionMessage.ID.create(),
              session_id: source.id,
              type: "synthetic",
              payload: JSON.stringify(report({ source: "shell", shellID: "sh_waiting", jobID: "sh_waiting" })),
              delivery: "steer",
              enqueued_seq: 1,
              time_created: 1,
            },
          ],
        },
      }
      yield* target.transcript.restore(data)
      const inbox = yield* Schema.decodeUnknownEffect(
        Schema.Array(
          Schema.Struct({
            payload: Schema.Struct({ text: Schema.String, metadata: Schema.Record(Schema.String, Schema.String) }),
          }),
        ),
      )(yield* target.opencode.session.inbox.list({ sessionID: SessionID.make(source.id) }))
      const unknown =
        "was interrupted when the chat’s machine was updated or replaced. Its outcome is unknown: it may have finished or changed something outside the chat. Check before retrying it."
      expect(inbox.slice(1).map((item) => [item.payload.text, item.payload.metadata])).toEqual([
        [
          `The background command \`npm run build\` ${unknown}`,
          { source: "shell", jobID: "sh_lost", state: "interrupted" },
        ],
        [`The subagent “Look” ${unknown}`, { source: "subagent", childID: lost, state: "interrupted" }],
        [`The image for /tmp/b ${unknown}`, { source: "generate_image", jobID: "image_lost", state: "interrupted" }],
        [
          `The video for /tmp/c.mp4 ${unknown}`,
          { source: "generate_video", jobID: "video_lost", state: "interrupted" },
        ],
        [`The subagent “Search more” ${unknown}`, { source: "subagent", childID: again, state: "interrupted" }],
      ])
      expect(Object.keys(yield* target.opencode.session.active())).toEqual([])
      const queue = all(target.database, "select id from session_inbox where session_id = ?", source.id)
      const before = yield* queue
      yield* target.transcript.restore(data)
      expect(yield* queue).toEqual(before)
    }),
)

it.live("a restored undo whose snapshot nobody saved names the files that a redo cannot bring back", () =>
  Effect.gen(function* () {
    const recorded = yield* Effect.fromNullishOr(OpenCodeFixtures.recordings.at(-1)?.chats.at(0))
    const target = yield* open(recorded.session.id)
    const session = { ...recorded.session, directory: target.directory }
    const undone = SessionMessage.ID.create()
    const row = (id: string, type: string, seq: number, data: object): Sync.OpenCodeMessageRow => ({
      id,
      session_id: session.id,
      type,
      seq,
      data: JSON.stringify({ time: { created: 1, completed: 2 }, ...data }),
    })
    yield* target.transcript.restore({
      session,
      messages: [
        ...recorded.messages,
        row(undone, "user", 100_000, { text: "Write it" }),
        row(SessionMessage.ID.create(), "assistant", 100_001, {
          agent: "build",
          model: { id: "stub-model", providerID: "stub" },
          content: [],
          snapshot: { start: "refs/ren/1", files: ["notes.txt"] },
        }),
      ],
      chat: {
        id: session.id,
        harness: "opencode",
        harnessVersion: null,
        parentId: session.parent_id,
        revertMessageId: undone,
        session,
        inbox: [],
      },
    })
    const revert = (yield* target.opencode.session.get({ sessionID: SessionID.make(session.id) })).revert
    expect([revert?.messageID, revert?.snapshot, revert?.files?.map((diff) => diff.file)]).toEqual([
      undone,
      undefined,
      ["notes.txt"],
    ])
  }),
)

it.live(
  "a queued message comes back with its image, also in a restore that runs again, and a compaction that still ran comes back failed",
  () =>
    Effect.gen(function* () {
      const recorded = yield* Effect.fromNullishOr(OpenCodeFixtures.recordings.at(-1)?.chats.at(0))
      const target = yield* open(recorded.session.id)
      const session = { ...recorded.session, directory: target.directory }
      const payload = {
        text: "What is this?",
        files: [
          {
            data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
            mime: "image/png",
            source: { type: "inline" },
            name: "dot.png",
          },
        ],
      }
      const compaction: Sync.OpenCodeMessageRow = {
        id: SessionMessage.ID.create(),
        session_id: session.id,
        type: "compaction",
        seq: 100_000,
        data: JSON.stringify({ time: { created: 1 }, status: "running", reason: "auto", summary: "" }),
      }
      const data = {
        session,
        messages: [...recorded.messages, compaction],
        chat: {
          id: session.id,
          harness: "opencode" as const,
          harnessVersion: null,
          parentId: session.parent_id,
          revertMessageId: null,
          session,
          inbox: [
            {
              id: SessionMessage.ID.create(),
              session_id: session.id,
              type: "user",
              payload: JSON.stringify(payload),
              delivery: "queue",
              enqueued_seq: 1,
              time_created: 1,
            },
          ],
        },
      }
      yield* target.transcript.restore({ ...data, chat: { ...data.chat, inbox: [] } })
      yield* target.transcript.restore(data)
      yield* target.transcript.restore(data)
      expect(yield* target.opencode.session.inbox.list({ sessionID: SessionID.make(session.id) })).toMatchObject([
        { id: data.chat.inbox[0]?.id, payload },
      ])
      expect((yield* stored(target.database, session.id)).map((row) => row.id)).toEqual(
        data.messages.map((message) => message.id),
      )
    }),
)

it.live(
  "a chat restored on another machine waits for its running video once, also when the restore runs again, without asking for it again, and tells about a video that is too old",
  () =>
    Effect.gen(function* () {
      const asked = new Array<string>()
      const gateway = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            port: 0,
            hostname: "127.0.0.1",
            fetch: (request) => {
              const url = new URL(request.url)
              asked.push(`${request.method} ${url.pathname}`)
              if (url.pathname.endsWith("/content"))
                return new Response("filmed", { headers: { "content-type": "video/mp4" } })
              return Response.json({
                id: "remote_1",
                status: "completed",
                unsigned_urls: [`${url.origin}/v1/videos/remote_1/content`],
              })
            },
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const source = yield* open()
      yield* source.start()
      yield* turn(source, `${stub.script().marker} first`)
      const session = yield* Schema.decodeUnknownEffect(Sync.OpenCodeSessionRow)(
        (yield* all(
          source.database,
          `select ${Object.keys(Sync.OpenCodeSessionRow.fields).join(", ")} from session_v2 where id = ?`,
          source.id,
        )).at(0),
      )
      const messages = yield* synced(source.database, source.id)
      const now = yield* Clock.currentTimeMillis
      const film = (jobID: string, created: number) => ({
        type: "tool",
        id: `call_${crypto.randomUUID()}`,
        name: "generate_video",
        state: {
          status: "completed",
          input: { prompt: "Waves" },
          metadata: {
            jobID,
            path: `${source.directory}/${jobID}.mp4`,
            model: "camera:key/film",
            remote: "remote_1",
            provider: "camera:key",
            modelID: "film",
            created,
          },
          content: [{ type: "text", text: "started" }],
        },
        time: { created: 1, completed: 2 },
      })
      const running = VideoID.create()
      const old = VideoID.create()
      const target = yield* open(source.id)
      yield* target.configure({
        models: [
          ...Shared.access(undefined, stub.url).endpoints,
          {
            id: "camera:key",
            protocol: "openai-chat",
            baseUrl: `${gateway.url.origin}/v1`,
            apiKey: { key: Redacted.make("key") },
            models: [{ id: "film", type: "video", protocol: "openai-video" }],
          },
        ],
      })
      const restored = { ...session, directory: source.directory }
      const restore = target.transcript.restore({
        session: restored,
        messages: [
          ...messages,
          {
            id: SessionMessage.ID.create(),
            session_id: source.id,
            type: "assistant",
            seq: 1000,
            data: JSON.stringify({
              time: { created: 1, completed: 2 },
              agent: "build",
              model: { id: "stub-model", providerID: "stub" },
              content: [film(running, now - 60_000), film(old, now - 3 * 60 * 60_000)],
            }),
          },
        ].map((message, index) => Struct.assign(message, { seq: index + 1 })),
        chat: {
          id: source.id,
          harness: "opencode",
          harnessVersion: null,
          parentId: null,
          revertMessageId: null,
          session: restored,
          inbox: [],
        },
      })
      yield* restore
      yield* restore
      const rows = all(
        target.database,
        "select payload as data from session_inbox where session_id = ? union all select data from session_message where session_id = ?",
        source.id,
        source.id,
      ).pipe(Effect.map((found) => JSON.stringify(found)))
      const told = yield* rows.pipe(
        Effect.repeat({
          until: (text) => text.includes("Video request finished"),
          schedule: Schedule.spaced("100 millis"),
        }),
        Effect.timeout("20 seconds"),
      )
      expect(told).toContain(`The video for ${source.directory}/${old}.mp4 was interrupted`)
      expect(told).not.toContain(`The video for ${source.directory}/${running}.mp4 was interrupted`)
      expect(yield* Effect.promise(() => readFile(join(source.directory, `${running}.mp4`), "utf8"))).toBe("filmed")
      expect((yield* rows).split("Video request finished").length - 1).toBe(1)
      expect(new Set(asked)).toEqual(new Set(["GET /v1/videos/remote_1", "GET /v1/videos/remote_1/content"]))
    }),
)

it.live(
  "a parent with a tool call and its child import into an empty database with their message IDs, and the next turn sends the whole history",
  () =>
    Effect.gen(function* () {
      const tree = yield* delegated
      const target = yield* open(tree.source.id)
      yield* importOf(target.opencode, yield* exported(tree.source.database, tree.source.id))
      expect(yield* importOf(target.opencode, yield* exported(tree.source.database, tree.childID))).toMatchObject({
        id: tree.childID,
        parentID: tree.source.id,
      })
      const ids = (database: string, sessionID: string) =>
        stored(database, sessionID).pipe(Effect.map((rows) => rows.map((row) => row.id)))
      expect(yield* ids(target.database, tree.source.id)).toEqual(yield* ids(tree.source.database, tree.source.id))
      expect(yield* ids(target.database, tree.childID)).toEqual(yield* ids(tree.source.database, tree.childID))
      yield* target.start()
      const next = stub.script()
      yield* target.send(`${next.marker} next`)
      expect(roles(yield* Effect.promise(() => next.called()))).toEqual([
        { role: "user", content: `${tree.parent.marker} delegate` },
        { role: "assistant", tools: ["subagent"] },
        { role: "tool", content: expect.stringContaining("The subagent is working in the background") },
        { role: "assistant", content: "stub reply" },
        { role: "user", content: expect.stringContaining(tree.answer) },
        { role: "assistant", content: "stub reply" },
        { role: "user", content: `${next.marker} next` },
      ])
    }),
)

it.live("the next turn after the import of a compacted session sends the summary and not the older messages", () =>
  Effect.gen(function* () {
    const source = yield* open()
    yield* source.start()
    const sessionID = SessionID.make(source.id)
    const summary = `## Objective\n- summary ${crypto.randomUUID()}`
    const first = stub.script({ reply: "first answer", summary })
    yield* turn(source, `${first.marker} first`)
    yield* source.opencode.session.compact({ sessionID })
    yield* source.opencode.experimental.session.wait({ sessionID })
    const data = yield* exported(source.database, source.id)
    expect(data.messages.filter((message) => message.type === "compaction")).toMatchObject([
      { status: "completed", summary },
    ])
    const target = yield* open(source.id)
    yield* importOf(target.opencode, data)
    const next = stub.script()
    yield* target.send(`${next.marker} next`)
    expect(roles(yield* Effect.promise(() => next.called()))).toEqual([
      { role: "user", content: expect.stringContaining(`<summary>\n${summary}\n</summary>`) },
      { role: "user", content: `${next.marker} next` },
    ])
  }),
)

it.live("an imported session keeps its fork lineage and has no staged revert", () =>
  Effect.gen(function* () {
    const source = yield* open()
    yield* source.start()
    yield* turn(source, `${stub.script().marker} first`)
    yield* turn(source, `${stub.script().marker} second`)
    const fork = yield* source.opencode.session.fork({ sessionID: SessionID.make(source.id) })
    const last = yield* Effect.fromNullishOr(
      (yield* source.opencode.message.list({ sessionID: fork.id })).data.find((message) => message.type === "user"),
    )
    yield* source.opencode.session.revert.stage({ sessionID: fork.id, messageID: last.id })
    const data = yield* source.opencode.experimental.session.export({ sessionID: fork.id })
    expect(data.info).toMatchObject({ fork: { sessionID: source.id }, revert: { messageID: last.id } })
    const target = yield* open()
    const imported = yield* target.opencode.experimental.session.import({ ...data, location: data.info.location })
    expect<ReadonlyArray<unknown>>([imported.fork?.sessionID, imported.revert]).toEqual([source.id, undefined])
    expect(
      yield* all(
        target.database,
        "select fork_session_id, fork_boundary, revert from session_v2 where id = ?",
        fork.id,
      ),
    ).toMatchObject([{ fork_session_id: source.id, revert: null }])
    expect((yield* stored(target.database, fork.id)).map((row) => row.id)).toEqual(
      data.messages.map((message) => message.id),
    )
  }),
)
