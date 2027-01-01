import { expect, setDefaultTimeout } from "bun:test"
import { Machines } from "../src/machines.js"
import { MachineProvider } from "../src/machine-provider.js"
import { rm } from "node:fs/promises"
import { join } from "node:path"
import { Shared, type StubModel, TestToken } from "@ren/brain/testing"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { OpenCodeTranscript } from "@ren/opencode-transcript/transcript"
import type { Agent } from "@ren/schema/agent"
import { Auth } from "@ren/schema/auth"
import { SessionMessage } from "@ren/schema/session/message"
import { eq } from "drizzle-orm"
import { Effect, Fiber, Layer, Schedule, Schema } from "effect"
import { Access } from "../src/access.js"
import { BrainClient } from "../src/brain-client.js"
import { BrainHost } from "../src/brain-host.js"
import { Billing } from "../src/billing.js"
import { BrainRegistry } from "../src/brain-registry.js"
import { Brains } from "../src/brains.js"
import { GitHubApp } from "../src/github-app.js"
import { Models } from "../src/models.js"
import { PullRequest } from "../src/pull-request.js"
import { Session } from "../src/session.js"
import { SessionRunner } from "../src/session/runner.js"
import { TranscriptCodec } from "../src/transcript-codec.js"
import { testEffect } from "./lib/effect.js"
import { HarnessDb } from "./lib/harness-db.js"
import { Host } from "./lib/host.js"
import { Seed } from "./lib/seed.js"
import { ModelsStub } from "./lib/models-stub.js"

setDefaultTimeout(120_000)

const stub = Shared.stub()

const configured = Shared.access({ stub: Shared.apiKey("sk-configured") }, stub.url)

const fixed = Layer.succeed(
  Models.Service,
  ModelsStub.of({
    catalog: () => Effect.succeed(Models.catalog(configured)),
    providers: () => Effect.succeed(Models.registrations(Models.catalog(configured))),
    baseUrls: Effect.sync(() => Models.catalog(configured).endpoints.map((endpoint) => endpoint.baseUrl)),
    closed: () => Effect.succeed({}),
    brainAccess: () => Effect.succeed(configured),
  }),
)

const it = testEffect(
  Session.layer.pipe(
    Layer.provideMerge(SessionRunner.layer),
    Layer.provideMerge(PullRequest.layer.pipe(Layer.provide(GitHubApp.layerNone))),
    Layer.provideMerge(Billing.layerNone),
    Layer.provideMerge(BrainRegistry.layer),
    Layer.provideMerge(TranscriptCodec.layer({ opencode: { messages: OpenCodeTranscript.messages } })),
    Layer.provideMerge(Access.layer),
    Layer.provideMerge(Host.layerSynced({}, fixed)),
    Layer.provideMerge(fixed),
    Layer.provideMerge(Testing.layer),
  ),
)

const subagent = (child: StubModel.Script) =>
  stub.script({
    tool: { name: "subagent", input: { agent: "general", description: "Look", prompt: `${child.marker} look` } },
  })

const Page = Schema.Struct({ items: Schema.Array(Schema.Struct({ id: Schema.String })) })
const Children = Schema.Array(Schema.Struct({ id: Schema.String }))

const opened = Effect.fnUntraced(function* (
  text: string,
  options: {
    readonly hasTools?: boolean
    readonly owner?: Effect.Success<ReturnType<typeof Seed.owner>>
    readonly agentId?: Agent.ID
  } = {},
) {
  const sessions = yield* SessionRunner.Service
  const brains = yield* Brains.Service
  const database = yield* Database.Service
  const owner = options.owner ?? (yield* Seed.owner())
  if (options.hasTools === false)
    yield* database.db
      .update(Database.Schema.space)
      .set({ hand_placement: "none" })
      .where(eq(Database.Schema.space.id, owner.spaceId))
  const sessionId = Session.ID.create()
  const messageId = Session.MessageID.create()
  yield* sessions.create(
    owner,
    {
      sessionId,
      harness: "opencode",
      interactive: true,
      initialMessage: { messageId, prompt: { text }, sender: { userId: owner.createdBy } },
    },
    { ...(options.agentId && { agentId: options.agentId }) },
  )
  const brainId = (yield* database.db
    .select({ brainId: Database.Schema.agent_session.brain_id })
    .from(Database.Schema.agent_session)
    .where(eq(Database.Schema.agent_session.id, sessionId))).at(0)?.brainId
  if (!brainId) return yield* Effect.die(new Error("The chat has no brain"))
  const access = yield* Host.ready(
    brains.access(sessionId, { userId: owner.createdBy, memberId: Auth.MemberID.create() }),
  )
  const chat = (path: string, init: RequestInit = {}) =>
    Effect.tryPromise(() =>
      fetch(`${access.url}/chat/session/${sessionId}${path}`, {
        ...init,
        headers: { authorization: TestToken.basic(access.token), "content-type": "application/json" },
      }),
    ).pipe(
      Effect.flatMap((response) =>
        response.ok
          ? Effect.promise(() => (response.status === 204 ? Promise.resolve(null) : response.json()))
          : Effect.fail(new Error(`${path} answered ${response.status}`)),
      ),
      Effect.retry({ schedule: Schedule.spaced("100 millis"), times: 100 }),
      Effect.orDie,
    )
  const idle = Effect.tryPromise(() =>
    fetch(`${access.url}/chat/status`, { headers: { authorization: TestToken.basic(access.token) } }).then((response) =>
      response.json(),
    ),
  ).pipe(
    Effect.map((body) => Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(body)),
    Effect.repeat({ until: (status) => Object.keys(status).length === 0, schedule: Schedule.spaced("100 millis") }),
    Effect.retry({ schedule: Schedule.spaced("100 millis"), times: 100 }),
    Effect.orDie,
  )
  const synced = brains
    .flush(sessionId)
    .pipe(Effect.orDie, Effect.repeat({ until: (flushed) => flushed.drained, schedule: Schedule.spaced("100 millis") }))
  const read = Effect.all({
    messages: chat("/message?limit=200").pipe(Effect.map((body) => Schema.decodeUnknownSync(Page)(body).items)),
    children: chat("/children").pipe(Effect.map((body) => Schema.decodeUnknownSync(Children)(body))),
  }).pipe(
    Effect.map((found) => ({
      messages: found.messages.map((each) => each.id),
      children: found.children.map((each) => each.id).toSorted(),
    })),
  )
  const raw = (path: string, init: RequestInit = {}) =>
    Effect.promise(async () => {
      const response = await fetch(`${access.url}/chat/session/${sessionId}${path}`, {
        ...init,
        headers: { authorization: TestToken.basic(access.token), "content-type": "application/json" },
      })
      return { status: response.status, body: Schema.decodeUnknownSync(Schema.Json)(await response.json()) }
    })
  const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
  const home = Schema.decodeUnknownSync(Schema.Struct({ home: Schema.String }))(
    (yield* provider.life.list.pipe(Effect.orDie)).find((each) => each.id === brainId)?.binding,
  ).home
  return { sessionId, messageId, brainId, owner, home, chat, raw, idle, synced, read }
})

it.live(
  "a chat that had no tools gets a workspace and its tools at its restore on a brain that applied a hand, with its history",
  () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const first = stub.script()
      const chat = yield* opened(`open ${first.marker}`, { hasTools: false })
      const before = yield* Effect.promise(() => first.called())
      yield* chat.idle
      const history = yield* chat.read
      yield* chat.synced
      yield* database.db
        .update(Database.Schema.space)
        .set({ hand_placement: "colocated" })
        .where(eq(Database.Schema.space.id, chat.owner.spaceId))
      yield* database.db
        .update(Database.Schema.brain)
        .set({ hand: { placement: "colocated" } })
        .where(eq(Database.Schema.brain.id, chat.brainId))
      yield* Host.forgetHarness(chat.brainId)
      expect(yield* chat.read).toEqual(history)
      const next = stub.script()
      yield* chat.chat("/prompt", {
        method: "POST",
        body: JSON.stringify({ id: SessionMessage.ID.create(), text: next.marker, delivery: "steer" }),
      })
      const after = yield* Effect.promise(() => next.called())
      expect({
        before: ["read", "shell"].filter((tool) => before.tools.includes(tool)),
        after: ["read", "shell"].filter((tool) => after.tools.includes(tool)),
      }).toEqual({ before: [], after: ["read", "shell"] })
    }),
)

it.live(
  "a prompt and a session read sent at once to a chat that needs a restore: one restore runs, and the prompt comes after the restored history",
  () =>
    Effect.gen(function* () {
      const outage = yield* Host.Outage
      const first = stub.script()
      const chat = yield* opened(`open ${first.marker}`)
      yield* Effect.promise(() => first.called())
      yield* chat.idle
      const before = yield* chat.read
      yield* chat.synced
      yield* Host.forgetHarness(chat.brainId)
      yield* chat.idle
      const asked = outage.paths.length
      const next = SessionMessage.ID.create()
      const reply = stub.script()
      yield* Effect.all(
        [
          chat.chat("/prompt", {
            method: "POST",
            body: JSON.stringify({ id: next, text: reply.marker, delivery: "steer" }),
          }),
          chat.chat(""),
        ],
        { concurrency: "unbounded" },
      )
      yield* Effect.promise(() => reply.called())
      yield* chat.idle
      const after = (yield* chat.read).messages
      expect(after.slice(-before.messages.length)).toEqual(before.messages)
      expect(after.filter((id) => id === next)).toHaveLength(1)
      expect(after.indexOf(next)).toBeLessThan(after.length - before.messages.length)
      expect(outage.paths.slice(asked).filter((path) => path === "/host/sync/restore")).toHaveLength(1)
    }),
)

it.live(
  "Ren unreachable during a restore: the request gets 503 with a retry time and the restore flag stays; with Ren back the next request restores",
  () =>
    Effect.gen(function* () {
      const outage = yield* Host.Outage
      const script = stub.script()
      const chat = yield* opened(`open ${script.marker}`)
      yield* Effect.promise(() => script.called())
      yield* chat.idle
      const before = yield* chat.read
      yield* chat.synced
      yield* Host.forgetHarness(chat.brainId)
      yield* chat.idle
      outage.fail((path) => path.endsWith("/messages"))
      expect(yield* chat.raw("/message")).toMatchObject({
        status: 503,
        body: { _tag: "UnavailableError", retryAfterMs: 2000 },
      })
      expect(HarnessDb.brainKey(chat.home, "ren:restoring")).toContain(chat.sessionId)
      outage.clear()
      expect(yield* chat.read).toEqual(before)
      expect(HarnessDb.brainKey(chat.home, "ren:restoring")).not.toContain(chat.sessionId)
    }),
)

it.live("a brain killed between subagent imports restores each chat and its queue once", () =>
  Effect.gen(function* () {
    const outage = yield* Host.Outage
    const first = stub.script()
    const second = stub.script()
    const chat = yield* opened(`open ${subagent(first).marker}`)
    yield* Effect.promise(() => first.called())
    yield* chat.idle
    yield* chat.chat("/prompt", {
      method: "POST",
      body: JSON.stringify({ id: SessionMessage.ID.create(), text: subagent(second).marker, delivery: "steer" }),
    })
    yield* Effect.promise(() => second.called())
    yield* chat.idle
    const before = yield* chat.read
    yield* chat.synced
    const database = yield* Database.Service
    const children = yield* database.db
      .select({ id: Database.Schema.agent_session.id })
      .from(Database.Schema.agent_session)
      .where(eq(Database.Schema.agent_session.parent_id, chat.sessionId))
      .orderBy(Database.Schema.agent_session.created_at, Database.Schema.agent_session.id)
    const later = children[1]?.id
    if (!later) return yield* Effect.die(new Error("The chat has no second subagent chat"))
    yield* Host.forgetHarness(chat.brainId)
    yield* chat.idle
    const pages = (id: string) => `/host/sync/sessions/${id}/messages`
    const asked = outage.paths.length
    const held = outage.hold((path) => path === pages(later))
    const reading = yield* chat.read.pipe(Effect.forkChild)
    yield* Effect.promise(() => held.entered)
    yield* Host.restart(chat.brainId, () => Promise.resolve())
    held.release()
    expect(yield* Fiber.join(reading)).toEqual(before)
    expect(
      [chat.sessionId, ...before.children].map(
        (id) => outage.paths.slice(asked).filter((path) => path === pages(id)).length,
      ),
    ).toEqual([2, 2, 2])
  }),
)

it.live(
  "a chat whose root never committed in Ren but whose subagent chat did: the root starts from its start input, then the subagent chat is imported",
  () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const child = stub.script()
      const root = subagent(child)
      const chat = yield* opened(`open ${root.marker}`)
      yield* Effect.promise(() => child.called())
      yield* chat.idle
      const before = yield* chat.read
      yield* chat.synced
      root.set({ reply: "started again" })
      yield* database.db
        .delete(Database.Schema.opencode_message)
        .where(eq(Database.Schema.opencode_message.session_id, chat.sessionId))
      yield* database.db
        .delete(Database.Schema.opencode_session)
        .where(eq(Database.Schema.opencode_session.session_id, chat.sessionId))
      yield* Host.forgetHarness(chat.brainId)
      const nextCall = root.calls.length + 1
      expect((yield* chat.read).children).toEqual(before.children)
      yield* Effect.promise(() => root.called(nextCall))
      expect((yield* chat.read).messages.filter((id) => id === chat.messageId)).toHaveLength(1)
    }),
)

it.live("a chat that was busy when its brain was lost restores idle, and Ren shows it idle after the next sync", () =>
  Effect.gen(function* () {
    const database = yield* Database.Service
    const script = stub.script({ hold: true })
    yield* Effect.addFinalizer(() => Effect.sync(script.release))
    const chat = yield* opened(`open ${script.marker}`)
    yield* Effect.promise(() => script.called())
    const suspended = database.db
      .select({ at: Database.Schema.opencode_session.time_suspended })
      .from(Database.Schema.opencode_session)
      .where(eq(Database.Schema.opencode_session.session_id, chat.sessionId))
      .pipe(Effect.map((rows) => rows.at(0)?.at ?? null))
    yield* suspended.pipe(
      Effect.repeat({ until: (at) => at !== null, schedule: Schedule.spaced("100 millis") }),
      Effect.timeout("30 seconds"),
    )
    // oxlint-disable-next-line ren/no-comments -- The pull at the start of the turn tells Ren which event the brain holds.
    yield* database.db
      .select({ held: Database.Schema.agent_session.held_seq })
      .from(Database.Schema.agent_session)
      .where(eq(Database.Schema.agent_session.id, chat.sessionId))
      .pipe(
        Effect.repeat({ until: (rows) => (rows[0]?.held ?? 0) > 0, schedule: Schedule.spaced("100 millis") }),
        Effect.timeout("30 seconds"),
      )
    yield* Host.forgetHarness(chat.brainId)
    script.release()
    yield* chat.read
    yield* chat.idle
    yield* chat.synced
    expect(yield* suspended).toBeNull()
  }),
)

it.live(
  "on a new sandbox the first request is a prompt to a chat that needs a restore: without Ren's settings it gets 503 and no turn starts; with them the turn runs with the chat's agent, in its own folder",
  () =>
    Effect.gen(function* () {
      const outage = yield* Host.Outage
      const instructions = `Ren says ${crypto.randomUUID()}`
      yield* Seed.ren({ instructions })
      const first = stub.script()
      const chat = yield* opened(`open ${first.marker}`)
      yield* Effect.promise(() => first.called())
      yield* chat.idle
      yield* chat.synced
      outage.fail((path) => path === "/host/pull")
      yield* Host.restart(chat.brainId, (home) =>
        Promise.all(
          [
            ...["", "-wal", "-shm"].map((suffix) => join(home, ".ren", `opencode.db${suffix}`)),
            join(home, "workspace", chat.sessionId),
          ].map((path) => rm(path, { recursive: true, force: true })),
        ).then(() => HarnessDb.deleteBrainKeys(home, ["ren:settings-layers", "ren:chats", "ren:chat-settings"])),
      )
      yield* chat.idle
      const reply = stub.script({
        tool: { name: "read", input: { path: join(chat.home, "workspace", "ses_other", "f.txt") } },
      })
      const prompt = {
        method: "POST",
        body: JSON.stringify({ id: SessionMessage.ID.create(), text: reply.marker, delivery: "steer" }),
      }
      expect(yield* chat.raw("/prompt", prompt)).toMatchObject({ status: 503, body: { _tag: "UnavailableError" } })
      expect(reply.calls).toHaveLength(0)
      outage.clear()
      expect((yield* chat.raw("/prompt", prompt)).status).toBe(200)
      const answered = yield* Effect.promise(() => reply.called(2))
      expect(answered.system).toContain(instructions)
      expect(JSON.stringify(answered.body.messages.findLast((message) => message.role === "tool")?.content)).toContain(
        "its own folder",
      )
    }),
)

it.live(
  "a chat with no transcript in Ren restores as a start: its first message comes back once, and its tools run in its folder on the brain's own hand",
  () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const script = stub.script()
      const chat = yield* opened(`open ${script.marker}`)
      yield* Effect.promise(() => script.called())
      yield* chat.idle
      yield* chat.synced
      yield* database.db
        .delete(Database.Schema.opencode_message)
        .where(eq(Database.Schema.opencode_message.session_id, chat.sessionId))
      yield* database.db
        .delete(Database.Schema.opencode_session)
        .where(eq(Database.Schema.opencode_session.session_id, chat.sessionId))
      yield* Host.forgetHarness(chat.brainId)
      yield* chat.read
      yield* Effect.promise(() => script.called(2))
      yield* chat.idle
      expect((yield* chat.read).messages.filter((id) => id === chat.messageId)).toHaveLength(1)
      const shell = stub.script({ tool: { name: "shell", input: { command: "pwd" } } })
      yield* chat.chat("/prompt", {
        method: "POST",
        body: JSON.stringify({ id: SessionMessage.ID.create(), text: shell.marker, delivery: "steer" }),
      })
      const answered = yield* Effect.promise(() => shell.called(2))
      expect(JSON.stringify(answered.body.messages.findLast((message) => message.role === "tool")?.content)).toContain(
        `/workspace/${chat.sessionId}`,
      )
    }),
)

it.live(
  "older chats that open together, an archived one and a subagent's link too, come back with their history and agent after one pull",
  () =>
    Effect.gen(function* () {
      const outage = yield* Host.Outage
      const database = yield* Database.Service
      const owner = yield* Seed.owner()
      const agentId = yield* Seed.agent(owner, "build", { isSubagent: false })
      const child = stub.script()
      const chats = yield* Effect.forEach([0, 1, 2, 3, 4], (index) =>
        Effect.gen(function* () {
          const script = index === 0 ? subagent(child) : stub.script()
          const chat = yield* opened(`open ${script.marker}`, { owner, ...(index % 2 === 0 && { agentId }) })
          yield* Effect.promise(() => script.called())
          yield* chat.idle
          return { ...chat, before: yield* chat.read, agent: index % 2 === 0 ? "build" : "ren" }
        }),
      )
      const linked = chats[0]
      const archived = chats[1]
      const childId = linked?.before.children[0]
      if (!linked || !archived || !childId) return yield* Effect.die(new Error("The chats did not start"))
      yield* linked.synced
      yield* database.db
        .update(Database.Schema.agent_session)
        .set({ archived_at: new Date() })
        .where(eq(Database.Schema.agent_session.id, archived.sessionId))
      yield* Host.forgetHarness(linked.brainId)
      yield* Effect.sync(() => HarnessDb.brainKey(linked.home, "ren:chats")).pipe(
        Effect.repeat({ until: (stored) => stored === "[]", schedule: Schedule.spaced("50 millis") }),
        Effect.timeout("30 seconds"),
      )
      const host = yield* BrainHost.Service
      const client = yield* BrainClient.Service
      const target = yield* host.target(linked.brainId).pipe(Effect.orDie)
      const link = yield* client.clientToken(target, {
        sid: Session.ID.make(childId),
        sub: owner.createdBy,
        member: owner.memberId,
      })
      const asked = outage.paths.length
      const statuses = yield* Effect.all(
        [
          Effect.promise(() =>
            fetch(`${target.url}/chat/session/${childId}/message`, {
              headers: { authorization: TestToken.basic(link.token) },
            }).then((response) => response.status),
          ),
          ...chats.slice(1).map((chat) => Effect.map(chat.raw("/message"), (response) => response.status)),
        ],
        { concurrency: "unbounded" },
      )
      expect(statuses).toEqual([200, 200, 200, 200, 200])
      expect(outage.paths.slice(asked).filter((path) => path === "/host/pull").length).toBeLessThanOrEqual(2)
      yield* Effect.forEach(chats, (chat) =>
        Effect.gen(function* () {
          expect(yield* chat.read).toEqual(chat.before)
          expect((yield* chat.raw("")).body).toMatchObject({ agent: chat.agent })
        }),
      )
      const next = stub.script()
      yield* linked.chat("/prompt", {
        method: "POST",
        body: JSON.stringify({ id: SessionMessage.ID.create(), text: next.marker, delivery: "steer" }),
      })
      yield* Effect.promise(() => next.called())
      yield* linked.idle
      expect((yield* linked.raw("")).body).toMatchObject({ agent: "build" })
    }),
)

it.live(
  "a background subagent lost with its brain: the parent gets one notice that it was interrupted, both chats come back, and nothing runs again",
  () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const child = stub.script({ hold: true })
      yield* Effect.addFinalizer(() => Effect.sync(child.release))
      const parent = subagent(child)
      const chat = yield* opened(`open ${parent.marker}`)
      yield* Effect.promise(() => child.called())
      yield* database.db
        .select({ id: Database.Schema.opencode_session.session_id, idle: Database.Schema.opencode_session.time_idle })
        .from(Database.Schema.opencode_session)
        .innerJoin(
          Database.Schema.agent_session,
          eq(Database.Schema.agent_session.id, Database.Schema.opencode_session.session_id),
        )
        .where(eq(Database.Schema.agent_session.root_id, chat.sessionId))
        .pipe(
          Effect.repeat({
            until: (rows) => rows.length === 2 && Boolean(rows.find((row) => row.id === chat.sessionId)?.idle),
            schedule: Schedule.spaced("100 millis"),
          }),
          Effect.timeout("30 seconds"),
        )
      const calls = [parent.calls.length, child.calls.length]
      yield* Host.forgetHarness(chat.brainId)
      child.release()
      const restored = yield* chat.read
      yield* chat.idle
      const inbox = Schema.decodeUnknownSync(
        Schema.Array(
          Schema.Struct({
            type: Schema.String,
            payload: Schema.Struct({ text: Schema.String, metadata: Schema.Struct({ state: Schema.String }) }),
          }),
        ),
      )(yield* chat.chat("/inbox"))
      expect(restored.children).toHaveLength(1)
      expect(inbox.map((item) => [item.type, item.payload.metadata.state, item.payload.text])).toEqual([
        [
          "synthetic",
          "interrupted",
          expect.stringMatching(
            /^The subagent “Look” was interrupted when the chat’s machine was updated or replaced\. Its outcome is unknown: .* Check before retrying it\.$/,
          ),
        ],
      ])
      expect([parent.calls.length, child.calls.length]).toEqual(calls)
    }),
)

it.live("queued messages of a chat come back with it, in order, after its harness database is lost", () =>
  Effect.gen(function* () {
    const script = stub.script()
    const chat = yield* opened(`open ${script.marker}`)
    yield* Effect.promise(() => script.called())
    yield* chat.idle
    const queued = [SessionMessage.ID.create(), SessionMessage.ID.create()]
    yield* Effect.forEach(queued, (id, index) =>
      chat.chat("/prompt", {
        method: "POST",
        body: JSON.stringify({ id, text: `later ${index}`, delivery: "queue", resume: false }),
      }),
    )
    const inbox = chat.chat("/inbox").pipe(
      Effect.map((body) => Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ id: Schema.String })))(body)),
      Effect.map((items) => items.map((item) => item.id)),
    )
    expect(yield* inbox).toEqual(queued)
    yield* chat.synced
    const database = yield* Database.Service
    const table = Database.Schema.opencode_inbox
    const readQueue = database.db
      .select()
      .from(table)
      .where(eq(table.session_id, chat.sessionId))
      .orderBy(table.enqueued_seq)
    const before = yield* readQueue
    yield* Host.forgetHarness(chat.brainId)
    expect(yield* inbox).toEqual(queued)
    yield* chat.synced
    yield* Host.restart(chat.brainId, async (home) => HarnessDb.interruptInboxRestore(home, chat.sessionId))
    expect(yield* inbox).toEqual(queued)
    yield* chat.synced
    const saved = yield* readQueue
    expect(saved.map((row) => row.id)).toEqual(queued)
    expect(saved.map((row) => row.payload)).toEqual(before.map((row) => row.payload))
  }),
)

it.live("a staged revert stays staged after a restore, and clearing it brings the hidden messages back", () =>
  Effect.gen(function* () {
    const first = stub.script()
    const chat = yield* opened(`open ${first.marker}`)
    yield* Effect.promise(() => first.called())
    yield* chat.idle
    const second = stub.script()
    const later = SessionMessage.ID.create()
    yield* chat.chat("/prompt", {
      method: "POST",
      body: JSON.stringify({ id: later, text: second.marker, delivery: "steer" }),
    })
    yield* Effect.promise(() => second.called())
    yield* chat.idle
    const all = (yield* chat.read).messages
    const boundary = chat
      .chat("")
      .pipe(
        Effect.map(
          (body) =>
            Schema.decodeUnknownSync(
              Schema.Struct({ revert: Schema.optional(Schema.Struct({ messageID: Schema.String })) }),
            )(body).revert?.messageID,
        ),
      )
    yield* chat.chat("/revert", { method: "POST", body: JSON.stringify({ messageID: later }) })
    expect(yield* boundary).toBe(later)
    yield* chat.synced
    yield* Host.forgetHarness(chat.brainId)
    expect([yield* boundary, (yield* chat.read).messages]).toEqual([later, all])
    yield* chat.chat("/revert", { method: "DELETE" })
    expect(yield* boundary).toBeUndefined()
  }),
)

it.live("a staged revert of a file can be undone after a restore, also of its file", () =>
  Effect.gen(function* () {
    const first = stub.script({
      tool: { name: "shell", input: { command: "git init -q && echo first > notes.txt" } },
    })
    const chat = yield* opened(`open ${first.marker}`)
    yield* Effect.promise(() => first.called(2))
    yield* chat.idle
    const second = stub.script({ tool: { name: "write", input: { path: "notes.txt", content: "chat\n" } } })
    const later = SessionMessage.ID.create()
    yield* chat.chat("/prompt", {
      method: "POST",
      body: JSON.stringify({ id: later, text: second.marker, delivery: "steer" }),
    })
    yield* Effect.promise(() => second.called(2))
    yield* chat.idle
    const content = Effect.promise(() => Bun.file(join(chat.home, "workspace", chat.sessionId, "notes.txt")).text())
    expect(yield* content).toBe("chat\n")
    yield* chat.chat("/revert", { method: "POST", body: JSON.stringify({ messageID: later }) })
    expect(yield* content).toBe("first\n")
    yield* chat.synced
    yield* Host.forgetHarness(chat.brainId)
    yield* chat.chat("/revert", { method: "DELETE" })
    expect([(yield* chat.read).messages.includes(later), yield* content]).toEqual([true, "chat\n"])
  }),
)

it.live(
  "Ren's saved history of a synced chat has the same pages as the brain's Chat API, and hides a staged revert",
  () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const first = stub.script()
      const chat = yield* opened(`open ${first.marker}`)
      yield* Effect.promise(() => first.called())
      yield* chat.idle
      const second = stub.script({ tool: { name: "shell", input: { command: "echo two" } } })
      const later = SessionMessage.ID.create()
      yield* chat.chat("/prompt", {
        method: "POST",
        body: JSON.stringify({ id: later, text: second.marker, delivery: "steer" }),
      })
      yield* Effect.promise(() => second.called(2))
      yield* chat.idle
      yield* chat.synced
      const actor = { userId: chat.owner.createdBy, organizationId: chat.owner.organizationId, roles: ["owner"] }
      const Brain = Schema.Struct({
        items: Schema.Array(Schema.Json),
        cursor: Schema.Struct({ next: Schema.optional(Schema.String) }),
      })
      const brainPages = (cursor?: string): Effect.Effect<ReadonlyArray<ReadonlyArray<Schema.Json>>> =>
        chat.chat(`/message?limit=2${cursor ? `&cursor=${cursor}` : ""}`).pipe(
          Effect.map((body) => Schema.decodeUnknownSync(Brain)(body)),
          Effect.flatMap((page) => {
            if (page.items.length === 0) return Effect.succeed([])
            if (!page.cursor.next) return Effect.succeed([page.items])
            return brainPages(page.cursor.next).pipe(Effect.map((rest) => [page.items, ...rest]))
          }),
        )
      const renPages = (cursor?: string): Effect.Effect<ReadonlyArray<ReadonlyArray<Schema.Json>>, unknown> =>
        sessions.messages(actor, chat.sessionId, { limit: 2, ...(cursor && { cursor }) }).pipe(
          Effect.map((page) => Schema.encodeSync(SessionMessage.Page)(page)),
          Effect.flatMap((page) =>
            page.cursor.next
              ? renPages(page.cursor.next).pipe(Effect.map((rest) => [page.items, ...rest]))
              : Effect.succeed([page.items]),
          ),
        )
      const expected = yield* brainPages()
      expect(expected.flat().length).toBeGreaterThan(4)
      expect(yield* renPages()).toEqual(expected)
      yield* chat.chat("/revert", { method: "POST", body: JSON.stringify({ messageID: later }) })
      yield* chat.synced
      const kept = expected
        .flat()
        .map((item) => Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(item).id)
      expect((yield* renPages()).flat()).toEqual(expected.flat().slice(kept.indexOf(later) + 1))
    }),
)

it.live(
  "a chat restored into a missing folder on the brain's own hand gets the folder back, one note that the app shows, and a files reset time in Ren; a kept folder gets no note",
  () =>
    Effect.gen(function* () {
      const script = stub.script()
      const chat = yield* opened(`open ${script.marker}`)
      yield* Effect.promise(() => script.called())
      yield* chat.idle
      const shell = stub.script({ tool: { name: "shell", input: { command: "echo kept > note.txt" } } })
      yield* chat.chat("/prompt", {
        method: "POST",
        body: JSON.stringify({ id: SessionMessage.ID.create(), text: shell.marker, delivery: "steer" }),
      })
      yield* Effect.promise(() => shell.called(2))
      yield* chat.idle
      const Note = Schema.Struct({
        type: Schema.String,
        description: Schema.optional(Schema.String),
        metadata: Schema.optional(Schema.Struct({ source: Schema.optional(Schema.String) })),
        payload: Schema.optional(
          Schema.Struct({
            description: Schema.optional(Schema.String),
            metadata: Schema.optional(Schema.Struct({ source: Schema.optional(Schema.String) })),
          }),
        ),
      })
      const isNote = (item: typeof Note.Type) =>
        item.type === "synthetic" &&
        (item.metadata?.source === "ren.files-reset" || item.payload?.metadata?.source === "ren.files-reset")
      const notes = Effect.all([chat.chat("/message?limit=200"), chat.chat("/inbox")]).pipe(
        Effect.map((found) =>
          [
            ...Schema.decodeUnknownSync(Schema.Struct({ items: Schema.Array(Note) }))(found[0]).items,
            ...Schema.decodeUnknownSync(Schema.Array(Note))(found[1]),
          ].filter(isNote),
        ),
      )
      yield* chat.synced
      yield* Host.forgetHarness(chat.brainId)
      expect(yield* notes).toHaveLength(0)
      yield* chat.synced
      yield* Host.forgetHarness(chat.brainId, { folderOf: chat.sessionId })
      const shown = (yield* notes).map((note) => note.description ?? note.payload?.description ?? "")
      expect([shown.length, shown.every((description) => description.length > 0)]).toEqual([1, true])
      yield* chat.synced
      const sessions = yield* Session.Service
      const actor = { userId: chat.owner.createdBy, organizationId: chat.owner.organizationId, roles: ["owner"] }
      expect((yield* sessions.get(actor, chat.sessionId)).filesResetAt).not.toBeNull()
    }),
)

it.live(
  "a brain that boots on another harness version clears its harness database only when the old version flushed sync, and the chat comes back on its first request",
  () =>
    Effect.gen(function* () {
      const script = stub.script()
      const chat = yield* opened(`open ${script.marker}`)
      yield* Effect.promise(() => script.called())
      yield* chat.idle
      const before = yield* chat.read
      yield* chat.synced
      const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
      const found = (yield* provider.life.list.pipe(Effect.orDie)).find((each) => each.id === chat.brainId)
      const home = Schema.decodeUnknownSync(Schema.Struct({ home: Schema.String }))(found?.binding).home
      const older = "0.0.1-older"
      yield* Host.restart(chat.brainId, async (folder) =>
        HarnessDb.setBrainKeys(folder, { "ren:harness-version": older }),
      )
      yield* chat.idle
      expect(HarnessDb.hasChat(home, chat.sessionId)).toBe(true)
      yield* Host.restart(chat.brainId, async (folder) =>
        HarnessDb.setBrainKeys(folder, { "ren:harness-version": older, "ren:flushed-version": older }),
      )
      yield* chat.idle
      expect(HarnessDb.hasChat(home, chat.sessionId)).toBe(false)
      expect(yield* chat.read).toEqual(before)
    }),
)

it.live("a chat that Ren deleted leaves its brain's harness at the next pull", () =>
  Effect.gen(function* () {
    const database = yield* Database.Service
    const script = stub.script()
    const chat = yield* opened(`open ${script.marker}`)
    yield* Effect.promise(() => script.called())
    yield* chat.idle
    yield* chat.synced
    yield* database.db.delete(Database.Schema.agent_session).where(eq(Database.Schema.agent_session.id, chat.sessionId))
    const host = yield* BrainHost.Service
    const client = yield* BrainClient.Service
    const api = yield* client.brain(yield* host.target(chat.brainId).pipe(Effect.orDie))
    yield* api.brain["brain.wake"]().pipe(Effect.orDie)
    const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
    const found = (yield* provider.life.list.pipe(Effect.orDie)).find((each) => each.id === chat.brainId)
    const home = Schema.decodeUnknownSync(Schema.Struct({ home: Schema.String }))(found?.binding).home
    expect(HarnessDb.hasChat(home, chat.sessionId)).toBe(false)
  }),
)

it.live(
  "a chat that was busy when its machine was lost continues once on the new machine, with the replace notice, and no one asks for it",
  () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const script = stub.script({ hold: true })
      yield* Effect.addFinalizer(() => Effect.sync(script.release))
      const chat = yield* opened(`open ${script.marker}`)
      yield* Effect.promise(() => script.called())
      yield* database.db
        .select({ at: Database.Schema.opencode_session.time_suspended })
        .from(Database.Schema.opencode_session)
        .where(eq(Database.Schema.opencode_session.session_id, chat.sessionId))
        .pipe(
          Effect.map((rows) => rows.at(0)?.at ?? null),
          Effect.repeat({ until: (at) => at !== null, schedule: Schedule.spaced("100 millis") }),
          Effect.timeout("30 seconds"),
        )
      const provider = yield* Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed))
      const machine = (yield* provider.life.list.pipe(Effect.orDie)).find((each) => each.id === chat.brainId)
      if (!machine) return yield* Effect.die(new Error("The chat's brain has no machine"))
      const group = Schema.decodeUnknownSync(Schema.Struct({ pid: Schema.Int }))(machine.binding).pid
      process.kill(-group, "SIGKILL")
      script.release()
      const continued = database.db
        .select({ data: Database.Schema.opencode_message.data })
        .from(Database.Schema.opencode_message)
        .where(eq(Database.Schema.opencode_message.session_id, chat.sessionId))
        .pipe(Effect.map((rows) => rows.filter((each) => each.data.includes("Ren replaced your device")).length))
      yield* continued.pipe(
        Effect.repeat({ until: (count) => count > 0, schedule: Schedule.spaced("200 millis") }),
        Effect.timeout("90 seconds"),
      )
      yield* database.db
        .select({ id: Database.Schema.session_note.id })
        .from(Database.Schema.session_note)
        .where(eq(Database.Schema.session_note.session_id, chat.sessionId))
        .pipe(
          Effect.repeat({ until: (waiting) => waiting.length === 0, schedule: Schedule.spaced("200 millis") }),
          Effect.timeout("30 seconds"),
        )
      expect(yield* continued).toBe(1)
    }),
)
