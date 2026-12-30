import { BunHttpServer, BunServices, BunSocket } from "@effect/platform-bun"
import { Testing } from "@ren/db/testing"
import { DeviceExecutor } from "@ren/executor/device/device"
import { Executor } from "@ren/executor/executor"
import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import { HandClient } from "@ren/hand-api/hand-client"
import { HandToken } from "@ren/hand-api/hand-token"
import { RelayServer } from "@ren/relay/server"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Signature } from "@ren/schema/signature"
import { Space } from "@ren/schema/space"
import { afterAll, expect, test } from "bun:test"
import {
  ConfigProvider,
  Effect,
  Exit,
  Fiber,
  Layer,
  Predicate,
  Queue,
  Redacted,
  Schedule,
  Schema,
  Scope,
  Stream,
} from "effect"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { existsSync } from "node:fs"
import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DeviceRelayRoutes } from "../src/device-relay-routes.js"
import { Routes } from "../src/routes.js"
import { authRequest, environment, origin, services, sessionCookie } from "./lib/app.js"

const key = await Effect.runPromise(Signature.generate("hands"))

const port = (() => {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() })
  const free = probe.port ?? 0
  void probe.stop(true)
  return free
})()

const url = `http://127.0.0.1:${port}`

const served = DeviceRelayRoutes.reconnectBeforeStop.pipe(
  Layer.provideMerge(HttpRouter.serve(Routes.layer, { disableListenLog: true, disableLogger: true })),
  Layer.provide(RelayServer.withoutHttpSpans),
  Layer.provide(services),
  Layer.provide(Testing.layer),
  Layer.provide([FetchHttpClient.layer, BunServices.layer]),
  Layer.provide(
    BunHttpServer.layer({ port, hostname: "127.0.0.1", idleTimeout: 10, websocket: RelayServer.websocket }),
  ),
  Layer.provide(
    environment(url, {
      DEVICE_RELAY: "server",
      REN_URL: url,
      ENVIRONMENT_KEYS: Schema.encodeSync(Signature.PrivateKeys)([key.privateKey]),
    }),
  ),
)

const scope = Scope.makeUnsafe()

const running = await Effect.runPromise(Layer.build(served).pipe(Scope.provide(scope), Effect.as(true)))

afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)))

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  })

const Me = Schema.Struct({ organization: Schema.Struct({ id: Schema.String }) })

const pair = async (email: string) => {
  const cookie = sessionCookie(
    await fetch(
      authRequest("/sign-up/email", { email, password: "correct horse battery staple", name: "Ada" }, "", url),
    ),
  )
  const me = Schema.decodeUnknownSync(Me)(await (await fetch(`${url}/me`, { headers: { cookie } })).json())
  const started = await (await post("/device-pairings", { name: "Laptop", os: "linux", arch: "x64" })).json()
  const approved = await post(
    `/device-pairings/${started.id}/approve`,
    { isOwnComputer: true, organizationId: me.organization.id, keepsCheckpoints: true, letsAgentsMove: true },
    { cookie, origin },
  )
  const claimed = await (await post(`/device-pairings/${started.id}/claim`, { secret: started.secret })).json()
  return {
    cookie,
    approved: approved.status,
    deviceId: String(claimed.deviceId),
    deviceToken: String(claimed.deviceToken),
  }
}

const deviceOf = async (cookie: string) =>
  (await (await fetch(`${url}/devices`, { headers: { cookie } })).json()).items.at(0)

const laptop = (deviceToken: string, home: string, statuses: Queue.Queue<DeviceExecutor.Status>) =>
  DeviceExecutor.run({
    onCanSleep: Effect.void,
    url,
    deviceToken: Redacted.make(deviceToken),
    root: home,
    onStatus: (status) => Queue.offer(statuses, status),
  }).pipe(
    Effect.provide(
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
      ),
    ),
    Effect.forkScoped,
  )

const clientOf = (deviceId: string, machine: Machine.ID, brain = Brain.ID.create()) =>
  HandClient.make({
    url: new URL(`${url}/relay/devices/${deviceId}`),
    token: Effect.suspend(() => {
      const now = Math.floor(Date.now() / 1000)
      return Signature.sign(
        key.privateKey,
        HandToken.payload({ machine, generation: 1, brain, brainGeneration: 1, iat: now, exp: now + 60 }),
      )
    }),
  })

test("a paired computer runs a command through this server, and stops when its owner removes it", async () => {
  expect(running).toBe(true)
  const paired = await pair("ada@relay.dev")
  expect(paired.approved).toBe(200)
  const home = await mkdtemp(join(tmpdir(), "ren-device-"))
  const statuses = await Effect.runPromise(Queue.unbounded<DeviceExecutor.Status>())
  await Effect.gen(function* () {
    const connection = yield* Effect.promise(async () =>
      (
        await post(
          "/device/connect",
          {
            executorVersion: "1.0.0",
            os: "linux",
            arch: "x64",
            root: home,
            abilities: [],
            browsers: ["Chrome on Ada’s MacBook\u001b[2J", "Edge"],
          },
          { authorization: `Bearer ${paired.deviceToken}` },
        )
      ).json(),
    )
    expect((yield* Effect.promise(() => deviceOf(paired.cookie))).browsers).toEqual(["Chrome", "Edge"])

    const device = yield* laptop(paired.deviceToken, home, statuses)
    expect(yield* Queue.take(statuses)).toEqual({ type: "online" })
    expect(yield* Effect.promise(() => deviceOf(paired.cookie))).toMatchObject({ isOnline: true })

    const hello = (client: HandClient.Client) => client["executor.hello"]()
    expect((yield* hello(yield* clientOf(paired.deviceId, Machine.ID.create())).pipe(Effect.flip))._tag).toBe(
      "UnauthorizedError",
    )

    const client = yield* clientOf(paired.deviceId, Machine.ID.make(connection.machineId))
    expect(yield* hello(client)).toMatchObject({ machineId: connection.machineId })
    const large = new Uint8Array(3 * 1024 * 1024).fill(97)
    yield* client["files.write"]({ path: "large", bytes: large })
    const spawned = yield* client["process.spawn"]({ command: "sh", arguments: ["-c", "wc -c < large; exit 3"] })
    const events = yield* client["process.output"]({ id: spawned.id }).pipe(Stream.runCollect)
    expect(
      Buffer.concat(events.flatMap((event) => ("bytes" in event ? [event.bytes] : [])))
        .toString()
        .trim(),
    ).toBe(String(large.length))
    expect(events.at(-1)).toEqual({ type: "exit", exitCode: 3, signal: null })

    expect(
      (yield* Effect.promise(() => post("/device/leave", {}, { authorization: `Bearer ${paired.deviceToken}` })))
        .status,
    ).toBe(204)
    expect(yield* Fiber.join(device)).toMatchObject({ type: "removed" })
  }).pipe(
    Effect.scoped,
    Effect.provide([BunServices.layer, FetchHttpClient.layer, BunSocket.layerWebSocketConstructor]),
    Effect.runPromise,
  )
}, 30_000)

test("a file that a person saved in the drive while their computer was away gets there after it is back, and the copy goes when the space loses the computer", async () => {
  const paired = await pair("grace@relay.dev")
  const spaceId = Space.ID.make((await deviceOf(paired.cookie)).spaceIds.at(0))
  const root = await mkdtemp(join(tmpdir(), "ren-device-"))
  const statuses = await Effect.runPromise(Queue.unbounded<DeviceExecutor.Status>())
  const folder = join(root, ".ren", "drive", spaceId)
  const saved = async () => {
    const query = new URLSearchParams({ source: "drive", spaceId, path: "late.txt" })
    const found = await fetch(`${url}/files/content?${query}`, { headers: { cookie: paired.cookie } })
    return found.status === 200 ? (await found.json()).content : undefined
  }
  await Effect.gen(function* () {
    const before = yield* laptop(paired.deviceToken, root, statuses)
    expect(yield* Queue.take(statuses)).toEqual({ type: "online" })
    const connection = yield* Effect.promise(async () =>
      (
        await post(
          "/device/connect",
          { executorVersion: "1.0.0", os: "linux", arch: "x64", root, abilities: ["drive.copy"], browsers: [] },
          { authorization: `Bearer ${paired.deviceToken}` },
        )
      ).json(),
    )
    const brain = yield* clientOf(paired.deviceId, Machine.ID.make(connection.machineId))
    yield* brain["drive.open"]({
      spaceId,
      kind: "space",
      folder,
      access: "write",
      listId: "first",
      page: 0,
      files: [],
      isLast: true,
      isCopied: true,
    })
    yield* Fiber.interrupt(before)
    yield* Effect.promise(() => Bun.write(join(folder, "late.txt"), "written on the train"))
    const back = yield* laptop(paired.deviceToken, root, statuses)
    const often = Schedule.spaced("100 millis")
    const found = yield* Effect.promise(saved).pipe(
      Effect.repeat({ until: Predicate.isNotUndefined, schedule: often }),
      Effect.timeout("20 seconds"),
    )
    expect(found).toBe("written on the train")

    yield* Fiber.interrupt(back)
    const changed = yield* Effect.promise(() =>
      fetch(`${url}/devices/${paired.deviceId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", cookie: paired.cookie, origin },
        body: JSON.stringify({ spaceIds: [] }),
      }),
    )
    expect(changed.status).toBe(200)
    yield* laptop(paired.deviceToken, root, statuses)
    yield* Effect.sync(() => existsSync(folder)).pipe(
      Effect.repeat({ until: (isThere) => !isThere, schedule: often }),
      Effect.timeout("10 seconds"),
    )
  }).pipe(
    Effect.scoped,
    Effect.provide([BunServices.layer, FetchHttpClient.layer, BunSocket.layerWebSocketConstructor]),
    Effect.runPromise,
  )
}, 30_000)

test("a server with a relay takes a presence report only with its token", async () => {
  const report = await post(
    "/device/presence",
    { isOnline: true, at: new Date().toISOString() },
    { authorization: "Bearer no" },
  )
  expect(report.status).toBe(403)
})
