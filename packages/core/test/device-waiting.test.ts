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

const it = testEffect(
  DeviceWaiting.layer.pipe(
    Layer.provide(DeviceDrive.layer),
    Layer.provideMerge(Drives.layer),
    Layer.provideMerge(DeviceLine.layer),
    Layer.provide(DeviceRelay.layer),
    Layer.provide([Access.layer, Signer.layerLocal]),
    Layer.provideMerge(FetchHttpClient.layer),
    Layer.provideMerge(Testing.layer),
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

it.live("files that wait on a device are saved, also when the relay is not ready yet and another space never is", () =>
  Effect.gen(function* () {
    const line = yield* DeviceLine.Service
    const drives = yield* Drives.Service
    const organizationId = yield* Seed.organization()
    const owner = yield* Seed.actor(organizationId, "member")
    const busy = yield* Seed.space(organizationId)
    const other = yield* Seed.space(organizationId)
    yield* Effect.forEach([busy, other], (spaceId) => Seed.join(spaceId, owner.userId))
    const id = yield* Seed.device(owner, { name: "Laptop", spaceIds: [busy, other], offlineSince: new Date(0) })

    const home = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "ren-waiting-"))),
      (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
    )
    const root = join(home, ".ren", "chats")
    const folderOf = (spaceId: Space.ID) => DriveApi.folderOf(`${root}/chat`, { spaceId, kind: "space" })
    const device = yield* TestDevice.serve({
      root: DriveApi.rootOf(`${root}/chat`),
      settleFor: Duration.millis(300),
    })
    const client = yield* device.client(Brain.ID.create())
    yield* Effect.forEach([busy, other], (spaceId) =>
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
    yield* Effect.promise(() => appendFile(join(folderOf(busy), "log.txt"), "line\n")).pipe(
      Effect.repeat(Schedule.spaced("20 millis")),
      Effect.forkScoped,
    )
    yield* Effect.promise(() => writeFile(join(folderOf(other), "report.txt"), "written offline"))

    const connection = yield* line.connect(id, {
      executorVersion: "1.2.3",
      os: "linux",
      arch: "x64",
      root,
      abilities: [Machine.Ability.driveCopy],
      browsers: [],
    })
    Object.assign(relay, { target: device.url.replace(/\/$/u, ""), refusals: 1 })
    yield* line.report(Redacted.value(connection.reportToken), { isOnline: true, at: yield* DateTime.now })

    const saved = drives.read({ ...owner, spaceId: other }, "report.txt").pipe(
      Effect.map((bytes) => new TextDecoder().decode(bytes)),
      Effect.orElseSucceed(() => undefined),
    )
    expect(
      yield* saved.pipe(
        Effect.repeat({ until: Boolean, schedule: Schedule.spaced("50 millis") }),
        Effect.timeout("4500 millis"),
      ),
    ).toBe("written offline")
  }),
)
