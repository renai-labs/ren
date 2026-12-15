import { describe, expect, test } from "bun:test"
import { BunHttpServer } from "@effect/platform-bun"
import { Seed, testEffect } from "@ren/core/testing"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { BrainToken } from "@ren/host-api/brain-token"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Signature } from "@ren/schema/signature"
import { eq } from "drizzle-orm"
import { Clock, Effect, Layer, Option, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse, HttpRouter } from "effect/http"
import { Routes } from "../src/routes.js"
import { brainKey, environment, hostToken, makeApp, services, sign } from "./lib/app.js"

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

describe("Ren Host API: host token checks", () => {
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
          [`/host/sessions/${other}/environment/access`, yield* hostToken(brainId, owner.organizationId)],
          ["/host/token/refresh", yield* hostToken(brainId, owner.organizationId, { gen: 2 })],
        ] as const
        const answers = yield* Effect.forEach(cases, (entry) => post(entry[0], entry[1]))
        expect(answers.map((answer) => [answer.status, Option.getOrUndefined(answer.tag)?._tag])).toEqual([
          [401, "UnauthorizedError"],
          [403, "ForbiddenError"],
          [403, "GenerationRetiredError"],
        ])
      }),
  )

  it.live("a valid host token gets a fresh host token and model access for its brain", () =>
    Effect.gen(function* () {
      const owner = yield* Seed.owner()
      const sessionId = yield* Seed.session(owner)
      const brainId = Brain.ofSession(sessionId)
      const http = yield* HttpClient.HttpClient
      const token = yield* hostToken(brainId, owner.organizationId)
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
    "an artifact's archive goes to its upload URL rather than through the host API, and a deploy is accepted before Ren checks the archive",
    () =>
      Effect.gen(function* () {
        const owner = yield* Seed.owner()
        const sessionId = yield* Seed.session(owner)
        const http = yield* HttpClient.HttpClient
        const token = yield* hostToken(Brain.ofSession(sessionId), owner.organizationId)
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

  it.live("a session with no environment gets a typed not found", () =>
    Effect.gen(function* () {
      const owner = yield* Seed.owner()
      const sessionId = yield* Seed.session(owner)
      const answer = yield* post(
        `/host/sessions/${sessionId}/environment/access`,
        yield* hostToken(Brain.ofSession(sessionId), owner.organizationId),
      )
      expect([answer.status, Option.getOrUndefined(answer.tag)?._tag]).toEqual([404, "EnvironmentNotFoundError"])
    }),
  )

  it.live(
    "a pull answers in gzip to a brain that accepts it, since its reply holds every chat and the app catalog",
    () =>
      Effect.gen(function* () {
        const owner = yield* Seed.owner()
        const sessionId = yield* Seed.session(owner)
        yield* Effect.forEach(Array.from({ length: 8 }), () =>
          Seed.session({ ...owner, brainId: Brain.ofSession(sessionId) }),
        )
        const http = yield* HttpClient.HttpClient
        const response = yield* http.execute(
          HttpClientRequest.post("/host/pull").pipe(
            HttpClientRequest.bearerToken(yield* hostToken(Brain.ofSession(sessionId), owner.organizationId)),
            HttpClientRequest.setHeader("accept-encoding", "gzip"),
            HttpClientRequest.bodyText(
              JSON.stringify({ version: "test", keyIds: [], sessions: [], includeTools: true }),
              "application/json",
            ),
          ),
        )
        expect([response.status, response.headers["content-encoding"]]).toEqual([200, "gzip"])
        expect(yield* response.json).toMatchObject({
          chats: expect.arrayContaining([expect.objectContaining({ id: sessionId })]),
          renTools: expect.objectContaining({
            tools: expect.arrayContaining([
              expect.objectContaining({ name: "me_get", inputSchema: expect.any(Object) }),
            ]),
            instructions: expect.stringContaining("Ren runs teams"),
          }),
        })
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
          HttpClientRequest.bearerToken(yield* hostToken(brainId, owner.organizationId)),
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

describe("Ren Host API logs", () => {
  test("no host token is in the server's log", async () => {
    const logs: Array<string> = []
    const logged = makeApp(undefined, { logs })
    const now = Math.floor(Date.now() / 1000)
    const tokens = await Effect.runPromise(
      Effect.all([
        hostToken(Brain.ID.create(), Auth.OrganizationID.create()),
        hostToken(Brain.ID.create(), Auth.OrganizationID.create(), { exp: now - 120 }),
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
