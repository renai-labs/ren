import { BunHttpServer, BunServices, BunSocket } from "@effect/platform-bun"
import { DeviceExecutor } from "@ren/executor/device/device"
import { Executor } from "@ren/executor/executor"
import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import { HandClient } from "@ren/hand-api/hand-client"
import { HandToken } from "@ren/hand-api/hand-token"
import { Presence } from "@ren/relay/presence"
import { Relay } from "@ren/relay/relay"
import { RelayServer } from "@ren/relay/server"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Signature } from "@ren/schema/signature"
import { afterAll, expect, test } from "bun:test"
import { ConfigProvider, Effect, Fiber, Layer, Queue, Redacted, Schema } from "effect"
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http"
import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { call, origin, sessionCookie, signUp } from "./lib/app.js"
import { makeMcpApp, organizationOf } from "./lib/mcp.js"

const key = await Effect.runPromise(Signature.generate("hands"))

const state: { answer: (request: Request) => Promise<Response> } = {
  answer: () => Promise.resolve(new Response(null, { status: 503 })),
}

const ren = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => state.answer(request) })

const relay = HttpRouter.serve(RelayServer.layer, { disableListenLog: true, disableLogger: true }).pipe(
  Layer.provide(RelayServer.relay),
  Layer.provide([
    Presence.layerHttp.pipe(Layer.provide(FetchHttpClient.layer)),
    Layer.succeed(Relay.Keys)([key.publicKey]),
    RelayServer.withoutHttpSpans,
  ]),
  Layer.provideMerge(BunHttpServer.layer({ port: 0, hostname: "127.0.0.1" })),
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ REN_URL: ren.url.origin }))),
)

const executorIn = (home: string) =>
  Executor.layer.pipe(
    Layer.provide(BunServices.layer),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          [ExecutorVariables.machineId]: Machine.ID.create(),
          HOME: home,
          EXECUTOR_WORKSPACE: home,
        }),
      ),
    ),
  )

afterAll(() => ren.stop(true))

const Started = Schema.Struct({ id: Schema.String, secret: Schema.String })

const Claimed = Schema.Struct({ deviceId: Schema.String, deviceToken: Schema.String })

const Connection = Schema.Struct({ machineId: Machine.ID, connectUrl: Schema.String })

test("a computer connects to a relay outside of Ren, which tells Ren that it is online and hears of its removal", async () => {
  await Effect.gen(function* () {
    const outside = yield* Layer.build(relay)
    const relayUrl = yield* HttpServer.HttpServer.pipe(
      Effect.map((server) => `${HttpServer.formatAddress(server.address)}${RelayServer.prefix}`),
      Effect.provide(outside),
    )
    const app = yield* Effect.acquireRelease(
      Effect.sync(() =>
        makeMcpApp({
          config: {
            DEVICE_RELAY: "cloudflare",
            DEVICE_RELAY_URL: `${relayUrl}/`,
            REN_URL: ren.url.origin,
            HAND_KEYS: Schema.encodeSync(Signature.PrivateKeys)([key.privateKey]),
          },
        }),
      ),
      (made) => Effect.promise(() => made.dispose()),
    )
    state.answer = (request) => app.handler(request)
    const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
      Effect.promise(() =>
        app.handler(
          new Request(`${ren.url.origin}${path}`, {
            method: "POST",
            headers: { "content-type": "application/json", ...headers },
            body: JSON.stringify(body),
          }),
        ),
      )
    const read = <A>(schema: Schema.Decoder<A>, response: Response) =>
      Effect.promise(async () => Schema.decodeUnknownSync(schema)(await response.json()))

    const cookie = sessionCookie(yield* Effect.promise(() => signUp(app, "ada@elsewhere.dev", "Ada")))
    const started = yield* read(Started, yield* post("/device-pairings", { name: "Laptop", os: "linux", arch: "x64" }))
    yield* post(
      `/device-pairings/${started.id}/approve`,
      {
        isOwnComputer: true,
        organizationId: yield* Effect.promise(() => organizationOf(app, cookie)),
        keepsCheckpoints: false,
        letsAgentsMove: false,
      },
      { cookie, origin },
    )
    const paired = yield* read(Claimed, yield* post(`/device-pairings/${started.id}/claim`, { secret: started.secret }))
    const authorization = `Bearer ${paired.deviceToken}`

    const home = yield* Effect.promise(() => mkdtemp(join(tmpdir(), "ren-device-")))
    const statuses = yield* Queue.unbounded<DeviceExecutor.Status>()
    const device = yield* DeviceExecutor.run({
      onCanSleep: Effect.void,
      url: ren.url.origin,
      deviceToken: Redacted.make(paired.deviceToken),
      root: home,
      onStatus: (status) => Queue.offer(statuses, status),
    }).pipe(Effect.provide(executorIn(home)), Effect.forkScoped)
    expect(yield* Queue.take(statuses)).toEqual({ type: "online" })
    const listed = yield* Effect.promise(async () => (await call(app, cookie, "GET", "/devices")).json())
    expect(listed.items).toMatchObject([{ isOnline: true }])

    const connection = yield* read(
      Connection,
      yield* post(
        "/device/connect",
        { executorVersion: "1.0.0", os: "linux", arch: "x64", root: home, abilities: [], browsers: [] },
        { authorization },
      ),
    )
    expect(connection.connectUrl).toStartWith(`${relayUrl}/devices/${paired.deviceId}/`)
    const now = Math.floor(Date.now() / 1000)
    const client = yield* HandClient.make({
      url: new URL(`${relayUrl}/devices/${paired.deviceId}`),
      token: Signature.sign(
        key.privateKey,
        HandToken.payload({
          machine: connection.machineId,
          generation: 1,
          brain: Brain.ID.create(),
          brainGeneration: 1,
          iat: now,
          exp: now + 60,
        }),
      ),
    })
    expect(yield* client["executor.hello"]()).toMatchObject({ machineId: connection.machineId })
    const get = (path: string, headers: Record<string, string> = {}) =>
      Effect.promise(async () => (await app.handler(new Request(`${ren.url.origin}${path}`, { headers }))).json())
    expect(yield* get("/device/relay", { authorization })).toEqual({ connectUrl: connection.connectUrl })
    expect(yield* get("/device/public-keys")).toEqual([
      { id: key.publicKey.id, key: Buffer.from(key.publicKey.key).toString("base64url") },
    ])
    expect((yield* post(`/relay/devices/${paired.deviceId}/v1/rpc`, {})).status).toBe(404)

    expect((yield* post("/device/leave", {}, { authorization })).status).toBe(204)
    expect(yield* Fiber.join(device)).toMatchObject({ type: "removed" })
  }).pipe(
    Effect.scoped,
    Effect.provide([BunServices.layer, FetchHttpClient.layer, BunSocket.layerWebSocketConstructor]),
    Effect.runPromise,
  )
}, 30_000)
