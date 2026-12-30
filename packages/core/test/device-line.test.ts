import { expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { DeviceToken } from "@ren/hand-api/device-token"
import { HandApi } from "@ren/hand-api/hand-api"
import { RelayApi } from "@ren/hand-api/relay-api"
import type { Auth } from "@ren/schema/auth"
import type { Device as DeviceSchema } from "@ren/schema/device"
import type { Machine } from "@ren/schema/machine"
import { Signature } from "@ren/schema/signature"
import { SessionHand } from "@ren/schema/session-hand"
import { eq } from "drizzle-orm"
import { ConfigProvider, DateTime, Effect, Layer, Option, Redacted, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { Access } from "../src/access.js"
import { Device } from "../src/device.js"
import { DeviceRelay } from "../src/device-relay.js"
import { DeviceLine } from "../src/device/line.js"
import { Signer } from "../src/signer.js"
import { testEffect } from "./lib/effect.js"
import { Seed } from "./lib/seed.js"

const key = await Effect.runPromise(Signature.generate("hands"))

const heard: Array<{ readonly path: string; readonly token: string; readonly body: string }> = []

const answers = { status: 204 }

const relay = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    heard.push({
      path: new URL(request.url).pathname,
      token: request.headers.get("authorization")?.replace("Bearer ", "") ?? "",
      body: await request.text(),
    })
    return new Response(null, { status: answers.status })
  },
})

const it = testEffect(
  Device.layer.pipe(
    Layer.provideMerge(DeviceLine.layer),
    Layer.provide(DeviceRelay.layer),
    Layer.provide([Access.layer, Signer.layerLocal, FetchHttpClient.layer]),
    Layer.provideMerge(Testing.layer),
    Layer.provide(
      ConfigProvider.layerAdd(
        ConfigProvider.fromUnknown({
          DEVICE_RELAY: "server",
          MINIMUM_EXECUTOR: "1.2.0",
          REN_URL: `http://127.0.0.1:${relay.port}/`,
          BETTER_AUTH_URL: "https://ren.example",
          APP_URL: "https://ren.example/",
          HAND_KEYS: Schema.encodeSync(Signature.PrivateKeys)([key.privateKey]),
        }),
        { asPrimary: true },
      ),
    ),
  ),
)

const devices = Database.Schema.device
const machines = Database.Schema.machine

const input = {
  executorVersion: "1.2.3",
  os: "linux",
  arch: "x64",
  root: "/home/ada/.ren/chats",
  abilities: ["shell", "files"],
  browsers: [],
} as const

const rowOf = Effect.fnUntraced(function* (id: DeviceSchema.ID) {
  const database = yield* Database.Service
  const rows = yield* database.db
    .select({ device: devices, machine: machines })
    .from(devices)
    .innerJoin(machines, eq(machines.id, devices.machine_id))
    .where(eq(devices.id, id))
  return yield* Effect.fromNullishOr(rows.at(0))
})

const paired = Effect.gen(function* () {
  const organizationId = yield* Seed.organization()
  const owner = yield* Seed.actor(organizationId, "member")
  const id = yield* Seed.device(owner, { name: "Ada’s MacBook", spaceIds: [], offlineSince: new Date(0) })
  return { organizationId, owner, id, machineId: (yield* rowOf(id)).machine.id }
})

const at = (time: string) => DateTime.makeUnsafe(`2026-12-30T${time}:00Z`)

const refused = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(effect), (error) => error._tag)

const chatOn = Effect.fnUntraced(function* (
  organizationId: Auth.OrganizationID,
  machineId: Machine.ID,
  options: { readonly sharedWith?: DeviceSchema.ID } = {},
) {
  const database = yield* Database.Service
  const spaceId = yield* Seed.space(organizationId)
  const chat = yield* Seed.subject(organizationId, spaceId)
  yield* database.db
    .insert(Database.Schema.session_hand)
    .values({ id: SessionHand.ID.create(), session_id: chat.sessionId, placement: "device", machine_id: machineId })
  if (options.sharedWith)
    yield* database.db.insert(Database.Schema.device_space).values({ device_id: options.sharedWith, space_id: spaceId })
  return { spaceId, brain: chat.brainId }
})

it.live("gives a device what it needs for one line, and each line has a greater id", () =>
  Effect.gen(function* () {
    const line = yield* DeviceLine.Service
    const { id, machineId } = yield* paired
    const first = yield* line.connect(id, input)
    expect(first).toMatchObject({ machineId, generation: 1, publicKeys: [key.publicKey], refusals: [], spaceIds: [] })
    expect(first.connectUrl).toBe(`https://ren.example/relay${RelayApi.paths.connect(id)}`)
    const claims = yield* Signature.verify(
      [key.publicKey],
      DeviceToken.ConnectClaims,
      Redacted.value(first.connectToken),
    )
    expect(Option.getOrThrow(claims)).toMatchObject({ device: id, machine: machineId, generation: 1 })
    const reported = Effect.fnUntraced(function* (connection: typeof first) {
      const report = yield* Signature.verify(
        [key.publicKey],
        DeviceToken.ReportClaims,
        Redacted.value(connection.reportToken),
      )
      return Option.getOrThrow(report).connection
    })
    expect(yield* reported(first)).toBe(Option.getOrThrow(claims).connection)
    expect((yield* reported(yield* line.connect(id, input))) > (yield* reported(first))).toBe(true)
    const row = yield* rowOf(id)
    expect(row.device).toMatchObject({ executor_version: "1.2.3", os: "linux", root: input.root, connection_id: null })
    expect(row.machine).toMatchObject({
      url: `http://127.0.0.1:${relay.port}/relay/devices/${id}`,
      phase: "offline",
    })
    expect(yield* Effect.flip(line.connect(id, { ...input, executorVersion: "1.1.9" }))).toMatchObject({
      _tag: "DeviceLine.TooOld",
      minimum: "1.2.0",
    })
    yield* line.connect(id, { ...input, executorVersion: "0123456789abcdef" })
  }),
)

it.live("a device stays able to connect after the clock of the server went back", () =>
  Effect.gen(function* () {
    const line = yield* DeviceLine.Service
    const database = yield* Database.Service
    const { id } = yield* paired
    const future = "7ZZZZZZZZZZZZZZZZZZZZZZZZZ"
    yield* database.db.update(devices).set({ connection_id: future }).where(eq(devices.id, id))
    const next = yield* line.connect(id, input)
    yield* line.report(Redacted.value(next.reportToken), { isOnline: true, at: at("10:00") })
    expect((yield* rowOf(id)).machine.phase).toBe("ready")
  }),
)

it.live("only the newest line of a device says whether it is online", () =>
  Effect.gen(function* () {
    const line = yield* DeviceLine.Service
    const { id } = yield* paired
    const report = (
      connection: { readonly reportToken: Redacted.Redacted },
      said: { readonly isOnline: boolean; readonly at: DateTime.Utc },
    ) => line.report(Redacted.value(connection.reportToken), said)
    const older = yield* line.connect(id, input)
    const newer = yield* line.connect(id, input)
    yield* line.connect(id, input)
    yield* report(older, { isOnline: true, at: at("10:00") })
    yield* report(newer, { isOnline: true, at: at("10:01") })
    yield* report(newer, { isOnline: true, at: at("10:02") })
    expect(yield* refused(report(older, { isOnline: false, at: at("10:03") }))).toBe("DeviceLine.ReportRefused")
    expect(yield* refused(report(older, { isOnline: true, at: at("10:03") }))).toBe("DeviceLine.ReportRefused")
    const online = yield* rowOf(id)
    expect([online.machine.phase, online.machine.offline_since]).toEqual(["ready", null])
    yield* report(newer, { isOnline: false, at: at("10:04") })
    yield* report(newer, { isOnline: false, at: at("10:05") })
    const offline = yield* rowOf(id)
    expect([offline.machine.phase, offline.machine.offline_since]).toEqual([
      "offline",
      at("10:04").pipe(DateTime.toDateUtc),
    ])
    expect(yield* refused(line.report("not.a.token", { isOnline: true, at: at("10:06") }))).toBe(
      "DeviceLine.ReportRefused",
    )
    yield* report(newer, { isOnline: true, at: at("10:07") })
    yield* line.forgetLines
    const restarted = yield* rowOf(id)
    expect([restarted.machine.phase, restarted.device.online_since]).toEqual(["offline", null])
  }),
)

it.live("a removal reaches the relay, also when the relay does not answer at first", () =>
  Effect.gen(function* () {
    const line = yield* DeviceLine.Service
    const service = yield* Device.Service
    const { id, owner } = yield* paired
    const connection = yield* line.connect(id, input)
    yield* line.report(Redacted.value(connection.reportToken), { isOnline: true, at: at("10:00") })
    answers.status = 503
    heard.length = 0
    expect(yield* service.archive(owner, id)).toMatchObject({ isRelayBehind: true })
    answers.status = 204
    yield* line.catchUp(id)
    yield* line.catchUp(id)
    expect(heard.map((call) => call.path)).toEqual(Array(2).fill(`/relay${RelayApi.paths.disconnect(id)}`))
    const claims = yield* Signature.verify([key.publicKey], DeviceToken.RelayClaims, heard.at(-1)?.token ?? "")
    expect(Option.getOrThrow(claims).device).toBe(id)
    expect((yield* rowOf(id)).device.relay_behind_since).toBeNull()
    expect(yield* refused(line.connect(id, input))).toBe("DeviceLine.Removed")
    expect(
      yield* refused(line.report(Redacted.value(connection.reportToken), { isOnline: true, at: at("10:01") })),
    ).toBe("DeviceLine.ReportRefused")
  }),
)

it.live("a space that loses a device has its brains refused there, and no other brain", () =>
  Effect.gen(function* () {
    const line = yield* DeviceLine.Service
    const service = yield* Device.Service
    const { id, machineId, organizationId, owner } = yield* paired
    yield* line.connect(id, input)
    const kept = yield* chatOn(organizationId, machineId, { sharedWith: id })
    const lost = yield* chatOn(organizationId, machineId, { sharedWith: id })
    yield* Seed.join(kept.spaceId, owner.userId)
    heard.length = 0
    const before = Math.floor(Date.now() / 1000)
    yield* service.update(owner, id, { spaceIds: [kept.spaceId] })
    expect(heard.map((call) => call.path)).toEqual([`/relay${RelayApi.paths.refuse(id)}`])
    const refusal = Schema.decodeUnknownSync(Schema.fromJsonString(HandApi.RefuseInput))(heard.at(0)?.body)
    expect(refusal.brain).toBe(lost.brain)
    expect(refusal.before).toBeGreaterThanOrEqual(before)
    const again = yield* line.connect(id, input)
    expect(again.refusals.map((each) => each.brain)).toEqual([lost.brain])
    expect(again.spaceIds).toEqual([kept.spaceId])
  }),
)
