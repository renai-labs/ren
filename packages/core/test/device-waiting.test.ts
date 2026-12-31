import { afterAll, expect } from "bun:test"
import { Testing } from "@ren/db/testing"
import { TestDevice } from "@ren/executor/testing"
import { DriveApi } from "@ren/hand-api/drive-api"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Signature } from "@ren/schema/signature"
import type { Space } from "@ren/schema/space"
import { ConfigProvider, DateTime, Duration, Effect, Layer, Redacted, Schedule, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Access } from "../src/access.js"
import { DeviceRelay } from "../src/device-relay.js"
import { DeviceDrive } from "../src/device/drive.js"
import { DeviceLine } from "../src/device/line.js"
import { DeviceWaiting } from "../src/device/waiting.js"
import { Drives } from "../src/drives.js"
import { Signer } from "../src/signer.js"
import { TestDrives } from "./lib/drives.js"
import { testEffect } from "./lib/effect.js"
import { Seed } from "./lib/seed.js"

// oxlint-disable-next-line ren/no-comments -- Stands in for the relay. Like the real one it refuses calls until it knows that Ren took its report, which can be after Ren began to call.
const relay = { target: "", refusals: 0 }

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    if (relay.refusals > 0) {
      relay.refusals -= 1
      const refused = { _tag: "RelayRefusal", reason: "deviceOffline", wasSent: false, offlineSince: null }
      return Response.json(refused, { status: 503 })
    }
    const path = new URL(request.url).pathname.replace(/^\/relay\/devices\/[^/]+/u, "")
    return fetch(`${relay.target}${path}`, {
      method: request.method,
      headers: request.headers,
      body: await request.arrayBuffer(),
    })
  },
})

afterAll(() => server.stop(true))

const key = await Effect.runPromise(Signature.generate("hands"))

// oxlint-disable-next-line ren/no-comments -- The storage of the drive, behind a server that refuses the next uploads.
const storage = { refusals: 0 }
const front = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    if (request.method === "PUT" && request.headers.has("x-amz-meta-sha256") && storage.refusals > 0) {
      storage.refusals -= 1
      return new Response(null, { status: 503 })
    }
    const url = new URL(request.url)
    return fetch(`${TestDrives.config.DRIVE_ENDPOINT}${url.pathname}${url.search}`, {
      method: request.method,
      headers: request.headers,
      ...(request.method !== "GET" && request.method !== "HEAD" && { body: await request.arrayBuffer() }),
    })
  },
})
afterAll(() => front.stop(true))

const it = testEffect(
  DeviceWaiting.layerWith({ askEvery: Duration.millis(500), firstRetry: Duration.millis(100) }).pipe(
    Layer.provide(DeviceDrive.layer),
    Layer.provideMerge(Drives.layer),
    Layer.provideMerge(DeviceLine.layer),
    Layer.provide(DeviceRelay.layer),
    Layer.provide([Access.layer, Signer.layerLocal]),
    Layer.provideMerge(FetchHttpClient.layer),
    Layer.provideMerge(Testing.layer),
    Layer.provide(
      ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ DRIVE_ENDPOINT: front.url.origin }), { asPrimary: true }),
    ),
    Layer.provide(TestDrives.layer),
    Layer.provide(
      ConfigProvider.layerAdd(
        ConfigProvider.fromUnknown({
          DEVICE_RELAY: "server",
          REN_URL: `http://127.0.0.1:${server.port}/`,
          BETTER_AUTH_URL: "https://ren.example",
          APP_URL: "https://ren.example/",
          HAND_KEYS: Schema.encodeSync(Signature.PrivateKeys)([key.privateKey]),
        }),
        { asPrimary: true },
      ),
    ),
  ),
)

// oxlint-disable-next-line ren/no-comments -- A laptop with one open drive folder for each space, and its line to Ren, which opens after `writes`.
const laptop = Effect.fnUntraced(function* (options: { readonly spaces: number }) {
  const line = yield* DeviceLine.Service
  const drives = yield* Drives.Service
  const organizationId = yield* Seed.organization()
  const owner = yield* Seed.actor(organizationId, "member")
  const spaceIds = yield* Effect.forEach(Array.from({ length: options.spaces }), () => Seed.space(organizationId))
  yield* Effect.forEach(spaceIds, (spaceId) => Seed.join(spaceId, owner.userId))
  const id = yield* Seed.device(owner, { name: "Laptop", spaceIds, offlineSince: new Date(0) })
  const home = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "ren-waiting-"))),
    (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
  )
  const root = join(home, ".ren", "chats")
  const folderOf = (spaceId: Space.ID) => DriveApi.folderOf(`${root}/chat`, { spaceId, kind: "space" })
  const device = yield* TestDevice.serve({
    root: DriveApi.rootOf(`${root}/chat`),
    settleFor: Duration.millis(300),
    beatEvery: Duration.millis(200),
  })
  const client = yield* device.client(Brain.ID.create())
  yield* Effect.forEach(spaceIds, (spaceId) =>
    client["drive.open"]({
      spaceId,
      kind: "space",
      folder: folderOf(spaceId),
      access: "write",
      listId: "first",
      page: 0,
      files: [],
      isLast: true,
      isCopied: true,
    }),
  )
  return {
    spaceIds,
    write: (spaceId: Space.ID, name: string, text: string) =>
      Effect.promise(() => writeFile(join(folderOf(spaceId), name), text)),
    keepsWriting: (spaceId: Space.ID, name: string) =>
      Effect.promise(() => appendFile(join(folderOf(spaceId), name), "line\n")).pipe(
        Effect.repeat(Schedule.spaced("20 millis")),
        Effect.forkScoped,
      ),
    comesOnline: Effect.gen(function* () {
      const connection = yield* line.connect(id, {
        executorVersion: "1.2.3",
        os: "linux",
        arch: "x64",
        root,
        abilities: [Machine.Ability.driveCopy],
        browsers: [],
      })
      relay.target = device.url.replace(/\/$/u, "")
      yield* line.report(Redacted.value(connection.reportToken), { isOnline: true, at: yield* DateTime.now })
    }),
    becomes: (spaceId: Space.ID, name: string, text: string) =>
      drives.read({ ...owner, spaceId }, name).pipe(
        Effect.map((bytes) => new TextDecoder().decode(bytes)),
        Effect.orElseSucceed(() => undefined),
        Effect.repeat({ until: (found) => found === text, schedule: Schedule.spaced("50 millis") }),
        Effect.timeout("4500 millis"),
      ),
  }
})

it.live("files that wait on a device are saved, also when the relay is not ready yet and another space never is", () =>
  Effect.gen(function* () {
    const device = yield* laptop({ spaces: 2 })
    const [busy, other] = device.spaceIds
    if (!busy || !other) return yield* Effect.die(new Error("No spaces"))
    relay.refusals = 1
    yield* device.keepsWriting(busy, "log.txt")
    yield* device.write(other, "report.txt", "written offline")
    yield* device.comesOnline
    yield* device.becomes(other, "report.txt", "written offline")
  }),
)

it.live("a file whose upload failed is tried again, with no new line and no chat", () =>
  Effect.gen(function* () {
    const device = yield* laptop({ spaces: 1 })
    const [spaceId] = device.spaceIds
    if (!spaceId) return yield* Effect.die(new Error("No space"))
    storage.refusals = 2
    yield* device.write(spaceId, "report.txt", "written offline")
    yield* device.comesOnline
    yield* device.becomes(spaceId, "report.txt", "written offline")
    expect(storage.refusals).toBe(0)
  }),
)

it.live("a file that a person saves while the line is open and no chat works gets to the drive too", () =>
  Effect.gen(function* () {
    const device = yield* laptop({ spaces: 1 })
    const [spaceId] = device.spaceIds
    if (!spaceId) return yield* Effect.die(new Error("No space"))
    yield* device.write(spaceId, "report.txt", "written offline")
    yield* device.comesOnline
    yield* device.becomes(spaceId, "report.txt", "written offline")
    yield* device.write(spaceId, "report.txt", "changed later")
    yield* device.becomes(spaceId, "report.txt", "changed later")
  }),
)
