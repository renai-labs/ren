import { afterAll, beforeAll, describe, expect } from "bun:test"
import { SQL } from "bun"
import { brainTokenHeader } from "@ren/brain-api/brain-api"
import { Sync } from "@ren/schema/sync"
import { OpenCodeDriver, Shared, TestToken, Wrangler } from "@ren/brain/testing"
import { Brains } from "@ren/core/brains"
import { Session } from "@ren/core/session"
import { SessionRunner } from "@ren/core/session/runner"
import { Seed } from "@ren/core/testing"
import { Brain } from "@ren/schema/brain"
import { SessionMessage } from "@ren/schema/session/message"
import { Signature } from "@ren/schema/signature"
import { Database } from "@ren/db/database"
import { eq } from "drizzle-orm"
import { Deferred, Effect, Queue, Schema } from "effect"
import { HttpServer } from "effect/http"
import { SqlClient } from "effect/sql"
import { brainKey, brainToken, sign } from "./lib/app.js"
import { Proxy } from "./lib/proxy.js"
import { SyncTest } from "./lib/sync.js"

const stub = Shared.stub()

const ren = { port: 0 }

const state: { wrangler: Wrangler.Instance | undefined } = { wrangler: undefined }

const wrangler = () => {
  if (!state.wrangler) throw new Error("Wrangler did not start")
  return state.wrangler
}

beforeAll(async () => {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null) })
  ren.port = probe.port ?? 0
  await probe.stop(true)
  state.wrangler = await Wrangler.make(
    {
      ...Shared.vars(),
      BRAIN_PUBLIC_KEYS: Schema.encodeSync(Signature.PublicKeys)([brainKey.publicKey]),
      REN_URL: `http://127.0.0.1:${ren.port}`,
    },
    "test/lib/sync-storage-worker.ts",
  )
}, 180_000)

afterAll(async () => {
  await state.wrangler?.dispose()
})

const it = {
  live: <A, E>(name: string, body: () => Effect.Effect<A, E, SyncTest.Services>) =>
    SyncTest.live(name, body, 180_000, () => wrangler().url),
}

const Rows = Schema.Struct({
  sessions: Schema.Array(Sync.OpenCodeSessionRow),
  messages: Schema.Array(Sync.OpenCodeMessageRow),
})

const checkpoints = "/host/sync/checkpoints"

const uploads = (id: string) => `/host/sync/sessions/${id}/uploads/`

const seconds = (offset: number) => Math.floor(Date.now() / 1000) + offset

const types = (rows: { readonly messages: ReadonlyArray<Sync.OpenCodeMessageRow> }) =>
  rows.messages.map((row) => row.type)

const setup = Effect.fnUntraced(function* () {
  const server = yield* HttpServer.HttpServer
  const proxy = yield* Proxy.make(HttpServer.formatAddress(server.address), { port: ren.port })
  const owner = yield* Seed.owner()
  yield* Seed.ren()
  const sessions = yield* SessionRunner.Service
  const brain = yield* Brains.Service
  const database = yield* Database.Service
  yield* database.db
    .update(Database.Schema.space)
    .set({ brain_scope: "session" })
    .where(eq(Database.Schema.space.id, owner.spaceId))
  const id = Session.ID.create()
  const brainId = Brain.ofSession(id)
  const client = TestToken.basic(yield* sign({ scope: "server", brain: brainId, gen: 1, exp: seconds(3600) }))
  const driver = yield* OpenCodeDriver.remote(wrangler().url, { authorization: client }, "/workspace")
  const commits = yield* Queue.unbounded<void>()
  proxy.observe((request, status) => {
    if (request.path.startsWith(uploads(id)) && request.path.endsWith("/commit") && status < 300)
      Queue.offerUnsafe(commits, undefined)
  })
  const local = Effect.promise(async () => {
    const response = await fetch(`${wrangler().url}/test/rows`, { headers: { authorization: client } })
    const rows = Schema.decodeUnknownSync(Rows)(await response.json())
    return {
      sessions: SyncTest.sortRows(rows.sessions, (session) => session.id),
      messages: SyncTest.sortRows(rows.messages, SyncTest.messageKey),
    }
  })
  const idle = driver.wait(id)
  const message = (text: string) => ({
    messageId: Session.MessageID.create(),
    prompt: { text },
    sender: { userId: owner.createdBy },
  })
  const create = (text: string) =>
    sessions.create(owner, {
      sessionId: id,
      harness: "opencode",
      title: "Sync",
      interactive: false,
      initialMessage: message(text),
    })
  const held = (script: { readonly release: () => void }) => Effect.addFinalizer(() => Effect.sync(script.release))
  const converged = (done: (rows: Effect.Success<typeof local>) => boolean = (rows) => rows.messages.length > 0) => {
    const check: Effect.Effect<Effect.Success<typeof local>, never, Database.Service> = Effect.gen(function* () {
      const expected = yield* local
      const actual = yield* SyncTest.remote(id).pipe(Effect.retry({ times: 3 }), Effect.orDie)
      if (done(expected) && Bun.deepEquals(actual, expected)) return expected
      yield* Queue.take(commits)
      return yield* check
    })
    return check.pipe(
      Effect.timeout("120 seconds"),
      Effect.catchTag("TimeoutError", () =>
        Effect.gen(function* () {
          const expected = yield* local
          expect(yield* SyncTest.remote(id)).toEqual(expected)
          return yield* Effect.die(new Error("Postgres did not become equal to the brain"))
        }),
      ),
    )
  }
  return { proxy, owner, brain, brainId, id, client, driver, local, idle, message, create, held, converged }
})

const restart = Effect.promise(async () => {
  await wrangler().crash()
  await wrangler().start()
})

const connections = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const name = Schema.decodeUnknownSync(Schema.Tuple([Schema.Struct({ name: Schema.String })]))(
    yield* sql`select current_database() as name`,
  )[0].name
  const allow = (allowed: boolean) =>
    Effect.promise(async () => {
      const admin = new SQL(process.env.DATABASE_URL ?? "postgres://ren:ren@localhost:54320/ren")
      await admin.unsafe(`alter database "${name}" allow_connections ${allowed}`)
      if (!allowed) await admin`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${name}`
      await admin.close()
    })
  yield* Effect.addFinalizer(() => allow(true))
  return allow
})

const status = Effect.fnUntraced(function* (proxy: Effect.Success<ReturnType<typeof setup>>["proxy"], path: string) {
  const answered = yield* Deferred.make<number>()
  proxy.once({
    match: (request) => request.path === path,
    after: (response) => Effect.runPromise(Deferred.succeed(answered, response.status)),
  })
  return Deferred.await(answered)
})

describe("brain sync", () => {
  it.live("a turn, then flush: Postgres is equal to the brain", () =>
    Effect.gen(function* () {
      const subject = yield* setup()
      const script = stub.script()
      yield* subject.create(`go ${script.marker}`)
      yield* Effect.promise(() => script.called())
      yield* subject.idle
      expect(yield* subject.brain.flush(subject.id)).toEqual({ drained: true })
      const expected = yield* subject.local
      expect(yield* SyncTest.remote(subject.id)).toEqual(expected)
      expect(types(expected)).toEqual(["user", "assistant", "idle"])
    }),
  )

  it.live(
    "stop the Ren server during a turn. Start it after the turn. Postgres becomes equal to the brain with no client request",
    () =>
      Effect.gen(function* () {
        const subject = yield* setup()
        const script = stub.script({ hold: true })
        yield* subject.held(script)
        yield* subject.create(`go ${script.marker}`)
        yield* Effect.promise(() => script.called())
        yield* Effect.promise(subject.proxy.down)
        script.release()
        yield* subject.idle
        expect(types(yield* SyncTest.remote(subject.id))).not.toContain("idle")
        subject.proxy.up()
        yield* subject.converged((rows) => types(rows).includes("idle"))
      }),
  )

  it.live(
    "Ren cannot reach Postgres during a turn. After Postgres is back, Postgres becomes equal to the brain with no client request",
    () =>
      Effect.gen(function* () {
        const subject = yield* setup()
        const allow = yield* connections
        const script = stub.script({ hold: true })
        yield* subject.held(script)
        yield* subject.create(`go ${script.marker}`)
        yield* Effect.promise(() => script.called())
        yield* allow(false)
        const refused = yield* status(subject.proxy, checkpoints)
        script.release()
        yield* subject.idle
        expect(yield* refused).toBeGreaterThanOrEqual(500)
        yield* allow(true)
        yield* subject.converged((rows) => types(rows).includes("idle"))
      }),
  )

  it.live("kill the brain during a turn. Start it again. Postgres becomes equal to the brain", () =>
    Effect.gen(function* () {
      const subject = yield* setup()
      const script = stub.script({ hold: true })
      yield* subject.held(script)
      yield* subject.create(`go ${script.marker}`)
      yield* Effect.promise(() => script.called())
      yield* restart
      script.release()
      yield* subject.converged((rows) => types(rows).includes("idle"))
    }),
  )

  it.live(
    "kill the brain during a pass. Start it again. Postgres becomes equal to the brain, and the late commit of the old upload gets StaleUploadError",
    () =>
      Effect.gen(function* () {
        const subject = yield* setup()
        const script = stub.script()
        yield* subject.create(`go ${script.marker}`)
        yield* Effect.promise(() => script.called())
        yield* subject.idle
        yield* subject.converged()
        const entered = yield* Deferred.make<void>()
        const held = Promise.withResolvers<void>()
        yield* Effect.addFinalizer(() => Effect.sync(held.resolve))
        const late = yield* Deferred.make<{ readonly status: number; readonly body: unknown }>()
        subject.proxy.once({
          match: (request) => request.path.startsWith(uploads(subject.id)) && request.path.endsWith("/commit"),
          before: () => Effect.runPromise(Deferred.succeed(entered, undefined)).then(() => held.promise),
          after: async (response) =>
            Effect.runPromise(Deferred.succeed(late, { status: response.status, body: await response.json() })),
        })
        yield* subject.driver.rename(subject.id, "Renamed")
        yield* Deferred.await(entered)
        yield* restart
        const synced = yield* subject.converged((rows) => rows.sessions.every((session) => session.title === "Renamed"))
        held.resolve()
        expect(yield* Deferred.await(late)).toMatchObject({ status: 409, body: { _tag: "StaleUploadError" } })
        expect(yield* SyncTest.remote(subject.id)).toEqual(synced)
      }),
  )

  it.live("a message that a person sends during a turn is still queued after the brain lost its disk", () =>
    Effect.gen(function* () {
      const subject = yield* setup()
      const first = stub.script({ hold: true })
      yield* subject.held(first)
      yield* subject.create(`go ${first.marker}`)
      yield* Effect.promise(() => first.called())
      yield* subject.converged()
      const second = stub.script()
      const messageId = SessionMessage.ID.create()
      const chat = (path: string, init: RequestInit = {}) =>
        fetch(`${wrangler().url}/chat/session/${subject.id}${path}`, {
          ...init,
          headers: { authorization: subject.client, "content-type": "application/json" },
        })
      const prompt = (id: string, text: string) =>
        Effect.promise(() => chat("/prompt", { method: "POST", body: JSON.stringify({ id, text, delivery: "queue" }) }))
      const saving = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      yield* Effect.addFinalizer(() => Effect.sync(release.resolve))
      subject.proxy.once({
        match: (request) => request.path.startsWith(uploads(subject.id)) && request.path.endsWith("/commit"),
        before: () => {
          saving.resolve()
          return release.promise
        },
      })
      const sent = yield* prompt(messageId, `then ${second.marker}`).pipe(Effect.timeout("5 seconds"))
      expect(sent.status).toBe(200)
      yield* Effect.promise(() => saving.promise).pipe(Effect.timeout("5 seconds"))
      expect(yield* SyncTest.inbox(subject.id)).toHaveLength(0)
      release.resolve()
      yield* subject.converged()
      expect((yield* SyncTest.inbox(subject.id)).map((row) => row.id)).toEqual([messageId])
      yield* Effect.promise(() => wrangler().loseStorage())
      yield* subject.brain.flush(subject.id)
      expect(yield* Effect.promise(async () => (await chat("/inbox")).json())).toMatchObject([{ id: messageId }])
      const next = stub.script()
      yield* prompt(SessionMessage.ID.create(), next.marker)
      yield* Effect.promise(() => Promise.all([second.called(), next.called()]))
      const after = yield* subject.converged(
        (rows) => rows.sessions.every((session) => session.time_suspended === null) && types(rows).at(-1) === "idle",
      )
      expect(after.messages.map((message) => message.id)).toContain(messageId)
    }),
  )

  it.live(
    "a migration on a Durable Object that rebuilds a table and loses rows by the cascade loses none in Postgres",
    () =>
      Effect.gen(function* () {
        const subject = yield* setup()
        const script = stub.script()
        yield* subject.create(`go ${script.marker}`)
        yield* Effect.promise(() => script.called())
        yield* subject.idle
        const before = yield* subject.converged((rows) => types(rows).includes("idle"))
        const request = (path: string) =>
          Effect.promise(() => fetch(`${wrangler().url}${path}`, { headers: { authorization: subject.client } }))
        const migrate = Effect.fnUntraced(function* (table: string) {
          const left = yield* request(`/test/migrate?table=${table}`)
          const parts: unknown = yield* Effect.promise(() => left.json())
          expect((yield* SyncTest.remote(subject.id)).messages).toEqual(before.messages)
          expect((yield* subject.local).messages).toEqual(before.messages)
          expect((yield* request(`/chat/session/${subject.id}/message`)).status).toBe(200)
          expect((yield* subject.converged()).messages).toEqual(before.messages)
          return parts
        })
        expect(yield* migrate("session_message")).toEqual({ before: 1, after: 0 })
        expect(yield* migrate("session_v2")).toEqual({ before: 1, after: 0 })
        expect(yield* migrate("session_part")).toEqual({ before: 1, after: 1 })
        expect(yield* migrate("session_inbox")).toEqual({ before: 1, after: 1 })
      }),
  )

  it.live("a revert on a Durable Object removes its messages from Postgres, and nothing else", () =>
    Effect.gen(function* () {
      const subject = yield* setup()
      const script = stub.script()
      yield* subject.create(`go ${script.marker}`)
      yield* Effect.promise(() => script.called())
      yield* subject.idle
      const before = yield* subject.converged((rows) => types(rows).includes("idle"))
      const again = stub.script()
      yield* subject.driver.prompt(subject.id, again.marker)
      yield* subject.idle
      const both = yield* subject.converged((rows) => types(rows).filter((type) => type === "idle").length === 2)
      const second = both.messages.filter((message) => message.type === "user")[1]
      if (!second) return yield* Effect.die(new Error("The second user message is missing"))
      yield* subject.driver.revert(subject.id, second.id)
      const after = yield* subject.converged((rows) => rows.messages.length === before.messages.length)
      expect(after.messages.map((message) => message.id)).toEqual(before.messages.map((message) => message.id))
    }),
  )

  it.live(
    "a brain whose brain token expired cannot sync, and the next call from Ren brings a token that completes it",
    () =>
      Effect.gen(function* () {
        const subject = yield* setup()
        yield* Seed.session(subject.owner, { sessionId: subject.id })
        const expired = yield* brainToken(subject.brainId, subject.owner.organizationId, { exp: seconds(-120) })
        const greeted = yield* Effect.promise(() =>
          fetch(`${wrangler().url}/ren/state`, {
            headers: { authorization: subject.client, [brainTokenHeader]: expired },
          }),
        )
        expect(greeted.status).toBe(200)
        yield* subject.driver.create({ id: subject.id })
        expect(yield* SyncTest.remote(subject.id)).toEqual({ sessions: [], messages: [] })
        expect(yield* subject.brain.flush(subject.id)).toEqual({ drained: true })
        expect(yield* SyncTest.remote(subject.id)).toEqual(yield* subject.local)
      }),
  )
})
