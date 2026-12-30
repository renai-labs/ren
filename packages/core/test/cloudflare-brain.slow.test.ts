import { afterAll, beforeAll, expect, setDefaultTimeout } from "bun:test"
import { brainTokenHeader } from "@ren/brain-api/brain-api"
import { FakeRen, TestToken } from "@ren/brain/testing"
import { Testing } from "@ren/db/testing"
import { Database } from "@ren/db/database"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import { eq, sql } from "drizzle-orm"
import { Effect, Layer, Schedule } from "effect"
import { BrainHost } from "../src/brain-host.js"
import { BrainRegistry } from "../src/brain-registry.js"
import { Brains } from "../src/brains.js"
import { SessionRunner } from "../src/session/runner.js"
import { Configured } from "./lib/configured.js"
import { testEffect } from "./lib/effect.js"
import { Host } from "./lib/host.js"
import { Seed } from "./lib/seed.js"

setDefaultTimeout(60_000)

const stub = Configured.stub
const worker = { url: "", port: 0, dispose: () => Promise.resolve() }
beforeAll(async () => {
  Object.assign(worker, await Host.wrangler())
}, 180_000)
afterAll(() => worker.dispose())

const it = testEffect(
  SessionRunner.layer.pipe(
    Layer.provideMerge(BrainRegistry.layer),
    Layer.provideMerge(
      Layer.unwrap(Effect.sync(() => Host.wranglerLayer(worker, Configured.models, { synced: true }))),
    ),
    Layer.provideMerge(Testing.layer),
  ),
)

// oxlint-disable-next-line ren/no-comments -- As the app: it starts a stopped chat again, Ren gives the address and a person's token, and the prompt goes to the brain directly.
const prompt = Effect.fnUntraced(function* (
  chat: { readonly sessionId: Session.ID; readonly owner: Effect.Success<ReturnType<typeof Seed.owner>> },
  text: string,
) {
  const brains = yield* Brains.Service
  const asked = brains.access(chat.sessionId, { userId: chat.owner.createdBy, memberId: chat.owner.memberId })
  if ((yield* asked).status === "stopped") yield* brains.retry(chat.sessionId)
  const access = yield* Host.ready(asked)
  return yield* Effect.promise(async () => {
    const response = await fetch(`${access.url}/chat/session/${chat.sessionId}/prompt`, {
      method: "POST",
      headers: { authorization: TestToken.basic(access.token), "content-type": "application/json" },
      body: JSON.stringify({ id: Session.MessageID.create(), text, delivery: "steer" }),
    })
    return { status: response.status, body: await response.text() }
  })
})

const start = Effect.fnUntraced(function* (owner: Effect.Success<ReturnType<typeof Seed.owner>>, text: string) {
  const sessions = yield* SessionRunner.Service
  const database = yield* Database.Service
  const sessionId = Session.ID.create()
  yield* sessions.create(owner, {
    sessionId,
    harness: "opencode",
    interactive: true,
    initialMessage: {
      messageId: Session.MessageID.create(),
      prompt: { text },
      sender: { userId: owner.createdBy },
    },
  })
  const row = (yield* database.db
    .select({ brainId: Database.Schema.agent_session.brain_id })
    .from(Database.Schema.agent_session)
    .where(eq(Database.Schema.agent_session.id, sessionId))).at(0)
  if (!row) return yield* Effect.die(new Error(`Session ${sessionId} has no brain`))
  return { sessionId, brainId: row.brainId, owner }
})

it.live("two chats of a space that shares its brain get their own brains on Cloudflare", () =>
  Effect.gen(function* () {
    const owner = yield* Seed.owner()
    const first = yield* start(owner, stub.script().marker)
    const second = yield* start(owner, stub.script().marker)
    expect(first.brainId).not.toBe(second.brainId)
  }),
)

it.live(
  "a stop ends the running turn, saves the chat and erases the brain, and a person's next prompt brings the chat back",
  () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const host = yield* BrainHost.Service
      const running = stub.script({ hold: true, reply: "never" })
      const chat = yield* start(yield* Seed.owner(), `first ${running.marker}`)
      yield* Effect.promise(() => running.called())

      expect(yield* host.stop(chat.brainId, "shutdown")).toEqual([])
      const machine = (yield* database.db
        .select({ generation: Database.Schema.machine.generation, phase: Database.Schema.machine.phase })
        .from(Database.Schema.machine)
        .where(eq(Database.Schema.machine.id, Machine.ofBrain(chat.brainId)))).at(0)
      expect(machine).toEqual({ generation: 2, phase: "stopped" })

      const next = stub.script()
      expect(yield* prompt(chat, `second ${next.marker}`)).toMatchObject({ status: 200 })
      const call = yield* Effect.promise(() => next.called())
      expect(JSON.stringify(call.body.messages)).toContain(running.marker)
    }),
)

it.live("a move ends the running turn, loses nothing, and the turn continues on the next brain without a message", () =>
  Effect.gen(function* () {
    const brains = yield* Brains.Service
    const host = yield* BrainHost.Service
    const running = stub.script({ hold: true, reply: "never" })
    const chat = yield* start(yield* Seed.owner(), `first ${running.marker}`)
    yield* Effect.promise(() => running.called())

    expect(yield* host.stop(chat.brainId, "move")).toEqual([])
    yield* brains.retry(chat.sessionId)
    yield* Host.ready(brains.access(chat.sessionId, { userId: chat.owner.createdBy, memberId: chat.owner.memberId }))
    // oxlint-disable-next-line ren/no-comments -- The next brain asks the model again with the note of Ren, which has no marker of its own.
    yield* Effect.promise(() =>
      stub.waitFor((call) => {
        const messages = JSON.stringify(call.body.messages)
        return messages.includes(running.marker) && messages.includes("Ren replaced your device with a new one.")
      }),
    )
  }),
)

it.live("a person's prompt reaches a brain that slept until its token for Ren expired", () =>
  Effect.gen(function* () {
    const host = yield* BrainHost.Service
    const first = stub.script()
    const chat = yield* start(yield* Seed.owner(), `first ${first.marker}`)
    yield* Effect.promise(() => first.called())
    yield* host.stop(chat.brainId, "shutdown")
    const expired = yield* Effect.promise(async () => {
      const response = await fetch(`${worker.url}/ren/state`, {
        headers: {
          authorization: TestToken.basic(
            await TestToken.sign({ scope: "server", brain: chat.brainId, gen: 2, exp: TestToken.exp() }),
          ),
          [brainTokenHeader]: await FakeRen.brainToken(chat.brainId, -3600, { generation: 2 }),
        },
      })
      return response.status
    })
    expect(expired).toBe(200)

    const next = stub.script()
    expect(yield* prompt(chat, `second ${next.marker}`)).toMatchObject({ status: 200 })
    const call = yield* Effect.promise(() => next.called())
    expect(JSON.stringify(call.body.messages)).toContain(first.marker)
  }),
)

it.live(
  "a brain that comes back to Cloudflare starts from the chat that Ren has, not from the copy it left there",
  () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const brains = yield* Brains.Service
      const first = stub.script()
      const chat = yield* start(yield* Seed.owner(), `first ${first.marker}`)
      yield* Effect.promise(() => first.called())
      const saved = brains
        .flush(chat.sessionId)
        .pipe(
          Effect.repeat({ until: (flushed) => flushed.drained, schedule: Schedule.spaced("50 millis") }),
          Effect.timeout("20 seconds"),
        )
      yield* saved

      // oxlint-disable-next-line ren/no-comments -- The chat went on elsewhere: that brain had the next generation, and saved another text. The object heard nothing of it.
      const messages = Database.Schema.opencode_message
      yield* database.db
        .update(messages)
        .set({ data: sql`replace(${messages.data}::text, 'first', 'changed elsewhere')::jsonb` })
        .where(eq(messages.session_id, chat.sessionId))
      yield* Seed.updateMachine(chat.brainId, { generation: 3, phase: "stopped" })

      const next = stub.script()
      expect(yield* prompt(chat, `second ${next.marker}`)).toMatchObject({ status: 200 })
      const call = yield* Effect.promise(() => next.called())
      expect(JSON.stringify(call.body.messages)).toContain(`changed elsewhere ${first.marker}`)
      yield* saved
      const kept = yield* database.db
        .select({ data: messages.data })
        .from(messages)
        .where(eq(messages.session_id, chat.sessionId))
      expect(JSON.stringify(kept)).toContain(`changed elsewhere ${first.marker}`)
      expect(JSON.stringify(kept)).toContain(`second ${next.marker}`)
    }),
)
