import { describe, expect, test } from "bun:test"
import { BunHttpServer } from "@effect/platform-bun"
import { DeviceChat, Seed, testEffect } from "@ren/core/testing"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { BrainToken } from "@ren/brain-api/brain-token"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { SessionHand } from "@ren/schema/session-hand"
import { SessionMessage } from "@ren/schema/session/message"
import { Signature } from "@ren/schema/signature"
import { eq } from "drizzle-orm"
import { Clock, Duration, Effect, Layer, Option, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse, HttpRouter } from "effect/http"
import { SqlClient } from "effect/sql"
import { Routes } from "../src/routes.js"
import { brainKey, environment, brainToken, makeApp, services, sign } from "./lib/app.js"

const it = testEffect(
  HttpRouter.serve(Routes.layer, { disableListenLog: true, disableLogger: true }).pipe(
    Layer.provide(services),
    Layer.provide(FetchHttpClient.layer),
    Layer.provideMerge(BunHttpServer.layerTest),
    Layer.provideMerge(Testing.layer),
    Layer.provide(environment()),
  ),
)

const post = Effect.fnUntraced(function* (path: string, token: string) {
  const http = yield* HttpClient.HttpClient
  const response = yield* http.execute(HttpClientRequest.post(path).pipe(HttpClientRequest.bearerToken(token)))
  const body = yield* response.json.pipe(Effect.orElseSucceed(() => null))
  return { status: response.status, tag: Schema.decodeUnknownOption(Schema.Struct({ _tag: Schema.String }))(body) }
})

describe("Ren API: brain token checks", () => {
  it.live(
    "a token with a bad signature gives 401, another brain's session gives 403, and an old generation gives 403 GenerationRetired",
    () =>
      Effect.gen(function* () {
        const owner = yield* Seed.owner()
        const sessionId = yield* Seed.session(owner)
        const brainId = Brain.ofSession(sessionId)
        const other = yield* Seed.session(owner)
        const now = Math.floor((yield* Clock.currentTimeMillis) / 1000)
        const stranger = yield* Signature.generate("stranger")
        const cases = [
          [
            "/host/token/refresh",
            yield* sign(
              { scope: "host", brain: brainId, gen: 1, org: owner.organizationId, iat: now, exp: now + 600 },
              stranger.privateKey,
            ),
          ],
          [`/host/sessions/${other}/environment/access`, yield* brainToken(brainId, owner.organizationId)],
          [`/host/sessions/${other}/hand/access`, yield* brainToken(brainId, owner.organizationId)],
          [`/host/sessions/${other}/hand/renew`, yield* brainToken(brainId, owner.organizationId)],
          [`/host/sessions/${sessionId}/hand/access`, yield* brainToken(brainId, owner.organizationId, { gen: 2 })],
          [`/host/sessions/${sessionId}/hand/renew`, yield* brainToken(brainId, owner.organizationId, { gen: 2 })],
          ["/host/token/refresh", yield* brainToken(brainId, owner.organizationId, { gen: 2 })],
        ] as const
        const answers = yield* Effect.forEach(cases, (entry) => post(entry[0], entry[1]))
        expect(answers.map((answer) => [answer.status, Option.getOrUndefined(answer.tag)?._tag])).toEqual([
          [401, "UnauthorizedError"],
          [403, "ForbiddenError"],
          [403, "ForbiddenError"],
          [403, "ForbiddenError"],
          [403, "GenerationRetiredError"],
          [403, "GenerationRetiredError"],
          [403, "GenerationRetiredError"],
        ])
      }),
  )

  it.live("a brain gets links to the drive only for its own chat on a device", () =>
    Effect.gen(function* () {
      const chat = yield* DeviceChat.make()
      const other = yield* DeviceChat.make()
      const http = yield* HttpClient.HttpClient
      const token = yield* brainToken(chat.caller.brainId, chat.owner.organizationId)
      const link = Effect.fnUntraced(function* (sessionId: string, bearer: string, body: unknown) {
        const request = HttpClientRequest.post(`/host/sessions/${sessionId}/drive/links`).pipe(
          HttpClientRequest.bearerToken(bearer),
          HttpClientRequest.bodyJsonUnsafe(body),
        )
        const response = yield* http.execute(request)
        return { status: response.status, body: yield* response.json.pipe(Effect.orElseSucceed(() => null)) }
      })
      const pulled = yield* http.execute(
        HttpClientRequest.post("/host/pull").pipe(
          HttpClientRequest.bearerToken(token),
          HttpClientRequest.bodyJsonUnsafe({ version: "1", keyIds: [], sessions: [], chatsNeeded: [chat.sessionId] }),
        ),
      )
      expect(yield* pulled.json).toMatchObject({
        chats: [{ id: chat.sessionId, deviceDrives: { spaceId: chat.owner.spaceId } }],
      })
      const file = {
        direction: "upload",
        kind: "space",
        path: "a.txt",
        sizeBytes: 1,
        sha256: "a".repeat(64),
        basedOn: null,
      }
      const given = yield* link(chat.sessionId, token, file)
      expect(given).toMatchObject({
        status: 200,
        body: { type: "link", link: { headers: { "if-none-match": "*", "x-amz-meta-sha256": "a".repeat(64) } } },
      })
      expect(yield* link(other.sessionId, token, file)).toMatchObject({
        status: 422,
        body: { _tag: "LinkRefusedError", reason: "notAllowed" },
      })
      expect((yield* link(chat.sessionId, "wrong", file)).status).toBe(401)
      expect((yield* link(chat.sessionId, token, { ...file, path: "../other/a.txt" })).status).toBe(400)
      expect((yield* link(chat.sessionId, token, { ...file, kind: "org" })).status).toBe(422)
    }),
  )

  it.live("an agent whose laptop sleeps moves its chat with the last copy, and the owner's switch stops it", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const http = yield* HttpClient.HttpClient
      const owner = yield* Seed.owner()
      const sessionId = yield* Seed.session(owner)
      const laptop = yield* Seed.laptop(owner, { url: "http://127.0.0.1:9", root: "/chats", spaceIds: [owner.spaceId] })
      yield* Seed.onDevice(sessionId, laptop.machineId)
      const machines = Database.Schema.machine
      yield* database.db
        .update(machines)
        .set({ phase: "offline", offline_since: new Date() })
        .where(eq(machines.id, laptop.machineId))
      const hands = Database.Schema.session_hand
      const [hand] = yield* database.db.select({ id: hands.id }).from(hands).where(eq(hands.session_id, sessionId))
      if (!hand) return yield* Effect.die(new Error("The chat has no hand"))
      yield* database.db.insert(Database.Schema.session_checkpoint).values({
        session_id: sessionId,
        hand_id: hand.id,
        storage_key: "checkpoints/a",
        taken_at: new Date("2026-12-30T07:00:00.000Z"),
      })
      const to = {
        placement: "remote",
        machineTemplateId: yield* Seed.machineTemplate(owner.organizationId, { provider: "docker" }),
      } as const
      const token = yield* brainToken(Brain.ofSession(sessionId), owner.organizationId)
      const ask = HttpClientRequest.post(`/host/sessions/${sessionId}/hand/move`).pipe(
        HttpClientRequest.bearerToken(token),
        HttpClientRequest.bodyJsonUnsafe({ to, reason: "offline", messageId: SessionMessage.ID.create() }),
        http.execute,
        Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))),
      )
      const switched = (isOn: boolean) =>
        database.db
          .update(Database.Schema.device)
          .set({ lets_agents_move: isOn })
          .where(eq(Database.Schema.device.id, laptop.id))
      yield* switched(false)
      expect(yield* ask).toMatchObject({ status: 422, body: { reason: "agentMovesOff" } })
      yield* switched(true)
      expect(yield* ask).toMatchObject({
        status: 200,
        body: { to, canCancel: true, checkpoint: { at: "2026-12-30T07:00:00.000Z" } },
      })
      const moves = Database.Schema.session_move
      expect(
        yield* database.db
          .select({ files: moves.files, pack: moves.pack_key, asker: moves.asker })
          .from(moves)
          .where(eq(moves.session_id, sessionId)),
      ).toMatchObject([
        // oxlint-disable-next-line ren/no-comments -- An older Ren knows only `move` and `leave`, and would report a value that it does not know as moved.
        { files: "move", pack: expect.stringMatching(/^checkpoints\//u), asker: { type: "agent", reason: "offline" } },
      ])
    }),
  )

  it.live("a valid brain token gets a fresh brain token and model access for its brain", () =>
    Effect.gen(function* () {
      const owner = yield* Seed.owner()
      const sessionId = yield* Seed.session(owner)
      const brainId = Brain.ofSession(sessionId)
      const http = yield* HttpClient.HttpClient
      const token = yield* brainToken(brainId, owner.organizationId)
      const refreshed = yield* http
        .execute(HttpClientRequest.post("/host/token/refresh").pipe(HttpClientRequest.bearerToken(token)))
        .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(Schema.Struct({ hostToken: Schema.String }))))
      const models = yield* http
        .execute(HttpClientRequest.post("/host/models/refresh").pipe(HttpClientRequest.bearerToken(token)))
        .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(Schema.Struct({ access: Schema.Unknown }))))
      expect([yield* BrainToken.verify([brainKey.publicKey], refreshed.hostToken), models.access]).toEqual([
        Option.some(expect.objectContaining({ scope: "host", brain: brainId, gen: 1, org: owner.organizationId })),
        { endpoints: [] },
      ])
    }),
  )

  it.live(
    "an artifact's archive goes to its upload URL rather than through the Ren API, and a deploy is accepted before Ren checks the archive",
    () =>
      Effect.gen(function* () {
        const owner = yield* Seed.owner()
        const sessionId = yield* Seed.session(owner)
        const http = yield* HttpClient.HttpClient
        const token = yield* brainToken(Brain.ofSession(sessionId), owner.organizationId)
        const id = `art_${crypto.randomUUID().replaceAll("-", "")}`
        const started = yield* http
          .execute(HttpClientRequest.post(`/host/artifacts/${id}/uploads`).pipe(HttpClientRequest.bearerToken(token)))
          .pipe(
            Effect.flatMap(
              HttpClientResponse.schemaBodyJson(Schema.Struct({ uploadId: Schema.String, url: Schema.String })),
            ),
          )
        const image = new Uint8Array(2 * 1024 * 1024).fill(7)
        const archive = yield* Effect.promise(() =>
          new Bun.Archive(
            { "site/report.html": "<h1>Report</h1>", "site/chart.png": image },
            { compress: "gzip" },
          ).bytes(),
        )
        const put = yield* Effect.promise(() => fetch(started.url, { method: "PUT", body: archive }))
        const accepted = yield* http.execute(
          HttpClientRequest.put(`/host/artifacts/${id}`).pipe(
            HttpClientRequest.bearerToken(token),
            HttpClientRequest.bodyJsonUnsafe({
              deploymentId: crypto.randomUUID(),
              title: "Report",
              entry: "index.html",
              uploadId: started.uploadId,
            }),
          ),
        )
        const body = yield* accepted.json.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Schema.Struct({ status: Schema.String }))),
        )
        expect([put.status, accepted.status, body.status]).toEqual([200, 202, "deploying"])
      }),
  )

  it.live("old and new hand routes preserve their own missing-device replies and renew without creating a hand", () =>
    Effect.gen(function* () {
      const owner = yield* Seed.owner()
      const sessionId = yield* Seed.session(owner)
      const token = yield* brainToken(Brain.ofSession(sessionId), owner.organizationId)
      const root = `/host/sessions/${sessionId}`
      const answer = yield* post(`${root}/environment/access`, token)
      expect([answer.status, Option.getOrUndefined(answer.tag)?._tag]).toEqual([404, "EnvironmentNotFoundError"])
      const http = yield* HttpClient.HttpClient
      const current = yield* http.execute(
        HttpClientRequest.post(`${root}/hand/access`).pipe(HttpClientRequest.bearerToken(token)),
      )
      expect(current.status).toBe(404)
      expect(yield* current.json).toMatchObject({ _tag: "HandNotFoundError", reason: "noHand", name: null })
      expect((yield* post(`${root}/hand/renew`, token)).status).toBe(204)
      expect((yield* post(`${root}/environment/release`, token)).status).toBe(204)
    }),
  )

  it.live("both routes report failed starts without provider details and renew an existing reservation", () =>
    Effect.gen(function* () {
      const owner = yield* Seed.owner()
      const id = yield* Seed.session(owner)
      const brainId = Brain.ofSession(id)
      const token = yield* brainToken(brainId, owner.organizationId)
      const template = yield* Seed.machineTemplate(owner.organizationId, { provider: "docker" })
      const database = yield* Database.Service
      const http = yield* HttpClient.HttpClient
      const machine = yield* Seed.hand(owner.spaceId, template, { phase: "failed" })
      const retryAt = new Date(Date.now() + 600_000)
      yield* database.db
        .update(Database.Schema.brain)
        .set({ hand: { placement: "remote", version: Seed.version(template) } })
        .where(eq(Database.Schema.brain.id, brainId))
      yield* database.db
        .update(Database.Schema.machine)
        .set({
          failures: 3,
          failure: `The executor at https://example.invalid/${machine}?key=private did not answer`,
          retry_at: retryAt,
        })
        .where(eq(Database.Schema.machine.id, machine))
      const sessions = Database.Schema.session_hand
      yield* database.db.insert(sessions).values({
        id: SessionHand.ID.create(),
        session_id: id,
        template_id: template,
        target: Machine.versionOf(Seed.version(template)),
        machine_id: machine,
      })
      const root = `/host/sessions/${id}`
      for (const version of ["hand", "environment"]) {
        const response = yield* http.execute(
          HttpClientRequest.post(`${root}/${version}/access`).pipe(HttpClientRequest.bearerToken(token)),
        )
        expect(response.status).toBe(503)
        const body = yield* response.json
        expect(JSON.stringify(body)).not.toContain("example.invalid")
        if (version === "hand")
          expect(body).toMatchObject({ _tag: "HandFailedError", reason: "failed", retryAt: retryAt.toISOString() })
        else expect(body).toMatchObject({ _tag: "EnvironmentUnavailableError" })
        const now = Date.now()
        yield* database.db
          .update(sessions)
          .set({ reserved_until: new Date(now + 60_000) })
          .where(eq(sessions.session_id, id))
        const route = version === "hand" ? "hand/renew" : "environment/release"
        expect((yield* post(`${root}/${route}`, token)).status).toBe(204)
        const held = (yield* database.db.select().from(sessions).where(eq(sessions.session_id, id))).at(0)
        expect(held?.reserved_until?.getTime()).toBeGreaterThanOrEqual(now + Duration.toMillis("14 days"))
      }
    }),
  )

  it.live("a request of an older brain, which names no feature, gets no access to a person's own device", () =>
    Effect.gen(function* () {
      const owner = yield* Seed.owner()
      const sessionId = yield* Seed.session(owner)
      const device = yield* Seed.laptop(owner, {
        url: "http://laptop.test",
        root: "/Users/ada/.ren/chats",
        spaceIds: [owner.spaceId],
      })
      yield* Seed.onDevice(sessionId, device.machineId)
      const http = yield* HttpClient.HttpClient
      const token = yield* brainToken(Brain.ofSession(sessionId), owner.organizationId)
      const ask = Effect.fnUntraced(function* (query: string) {
        const response = yield* http.execute(
          HttpClientRequest.post(`/host/sessions/${sessionId}/environment/access${query}`).pipe(
            HttpClientRequest.bearerToken(token),
          ),
        )
        return { status: response.status, body: yield* response.text }
      })
      const older = yield* ask("")
      expect([older.status, older.body.includes("laptop.test"), older.body.includes("token")]).toEqual([
        503,
        false,
        false,
      ])
      const current = yield* ask("?features=delivered")
      expect([current.status, current.body.includes('"canGetKeys":false')]).toEqual([200, true])
      const database = yield* Database.Service
      yield* database.db
        .update(Database.Schema.machine)
        .set({ phase: "offline" })
        .where(eq(Database.Schema.machine.id, device.machineId))
      const asleep = yield* http.execute(
        HttpClientRequest.post(`/host/sessions/${sessionId}/hand/access?features=delivered`).pipe(
          HttpClientRequest.bearerToken(token),
        ),
      )
      expect(yield* asleep.json).toMatchObject({ _tag: "HandOfflineError", name: "Ada’s MacBook" })
    }),
  )

  it.live("a pull reports contention when it cannot renew the batch and succeeds after release", () =>
    Effect.gen(function* () {
      const owner = yield* Seed.owner()
      const brainId = Brain.ID.create()
      const first = yield* Seed.session({ ...owner, brainId })
      const second = yield* Seed.session({ ...owner, brainId })
      const sql = yield* SqlClient.SqlClient
      const http = yield* HttpClient.HttpClient
      const request = HttpClientRequest.post("/host/pull").pipe(
        HttpClientRequest.bearerToken(yield* brainToken(brainId, owner.organizationId)),
        HttpClientRequest.bodyJsonUnsafe({
          version: "test",
          keyIds: [],
          sessions: [first, second].map((id) => ({ id, busy: false, touched: true, progress: "" })),
        }),
      )
      const blocked = yield* sql.withTransaction(
        sql`select 1 from agent_session where id = ${second} for no key update`.pipe(
          Effect.andThen(http.execute(request)),
        ),
      )
      expect(blocked.status).toBe(503)
      expect((yield* http.execute(request)).status).toBe(200)
    }),
  )

  it.live("a pull stores the key ids the brain holds", () =>
    Effect.gen(function* () {
      const owner = yield* Seed.owner()
      const sessionId = yield* Seed.session(owner)
      const brainId = Brain.ofSession(sessionId)
      const http = yield* HttpClient.HttpClient
      const database = yield* Database.Service
      yield* http.execute(
        HttpClientRequest.post("/host/pull").pipe(
          HttpClientRequest.bearerToken(yield* brainToken(brainId, owner.organizationId)),
          HttpClientRequest.bodyText(
            JSON.stringify({
              version: "test",
              keyIds: ["k1", "k2"],
              sessions: [],
            }),
            "application/json",
          ),
        ),
      )
      const row = (yield* database.db
        .select({ keyIds: Database.Schema.brain.key_ids })
        .from(Database.Schema.brain)
        .where(eq(Database.Schema.brain.id, brainId))).at(0)
      expect(row?.keyIds).toEqual(["k1", "k2"])
    }),
  )
})

describe("Ren API logs", () => {
  test("no brain token is in the server's log", async () => {
    const logs: Array<string> = []
    const logged = makeApp(undefined, { logs })
    const now = Math.floor(Date.now() / 1000)
    const tokens = await Effect.runPromise(
      Effect.all([
        brainToken(Brain.ID.create(), Auth.OrganizationID.create()),
        brainToken(Brain.ID.create(), Auth.OrganizationID.create(), { exp: now - 120 }),
      ]),
    )
    await Promise.all(
      ["/host/token/refresh", "/host/models/refresh", "/host/pull"].flatMap((path) =>
        [...tokens, "not-a-token"].map((token) =>
          logged.handler(
            new Request(`http://localhost${path}`, { method: "POST", headers: { authorization: `Bearer ${token}` } }),
          ),
        ),
      ),
    )
    await logged.dispose()
    expect(logs.length).toBeGreaterThan(0)
    expect(tokens.filter((token) => logs.some((line) => line.includes(token)))).toEqual([])
  })
})
