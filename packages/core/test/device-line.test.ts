import { expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { DeviceToken } from "@ren/hand-api/device-token"
import { RelayApi } from "@ren/hand-api/relay-api"
import type { Auth } from "@ren/schema/auth"
import type { Device as DeviceSchema } from "@ren/schema/device"
import { Machine } from "@ren/schema/machine"
import { Signature } from "@ren/schema/signature"
import { SessionHand } from "@ren/schema/session-hand"
import { eq, sql } from "drizzle-orm"
import { ConfigProvider, Context, DateTime, Effect, Latch, Layer, Option, Redacted, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { SqlClient } from "effect/sql"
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
  return { spaceId, sessionId: chat.sessionId, brain: chat.brainId }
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
    expect(row.device).toMatchObject({ executor_version: "1.2.3", os: "linux", root: input.root, connection_id: "0" })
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
    const ids = yield* Effect.forEach([1, 2, 3], () =>
      Effect.gen(function* () {
        const next = yield* line.connect(id, input)
        const claims = yield* Signature.verify(
          [key.publicKey],
          DeviceToken.ReportClaims,
          Redacted.value(next.reportToken),
        )
        return { token: Redacted.value(next.reportToken), connection: Option.getOrThrow(claims).connection }
      }),
    )
    expect(new Set(ids.map((each) => each.connection)).size).toBe(3)
    yield* Effect.forEach(ids, (each) => line.report(each.token, { isOnline: true, at: at("10:00") }))
    expect((yield* rowOf(id)).machine.phase).toBe("ready")
    const again = yield* line.connect(id, input)
    yield* line.report(Redacted.value(again.reportToken), { isOnline: true, at: at("10:01") })
    expect((yield* rowOf(id)).device.connection_id?.length).toBe(52)
  }),
)

it.live("a computer that asks for another line changes nothing of the open one until its own line is open", () =>
  Effect.gen(function* () {
    const line = yield* DeviceLine.Service
    const { id } = yield* paired
    const token = (connection: { readonly reportToken: Redacted.Redacted }) => Redacted.value(connection.reportToken)
    const known = Effect.map(rowOf(id), (row) => ({
      root: row.device.root,
      version: row.device.executor_version,
      browsers: row.device.browsers,
      since: row.device.online_since?.getTime(),
    }))
    const open = yield* line.connect(id, input)
    yield* line.report(token(open), { isOnline: true, at: at("10:00") })
    const first = { root: input.root, version: "1.2.3", browsers: [], since: at("10:00").epochMilliseconds }
    const other = yield* line.connect(id, {
      ...input,
      root: "/Users/ada/chats",
      executorVersion: "1.3.0",
      browsers: ["Chrome"],
    })
    yield* line.connect(id, { ...input, root: "/never", executorVersion: "1.4.0" })
    expect(yield* known).toEqual(first)
    yield* line.report(token(open), { isOnline: true, at: at("10:01") })
    expect(yield* known).toEqual(first)
    yield* line.report(token(other), { isOnline: true, at: at("10:02") })
    expect(yield* known).toEqual({
      root: "/Users/ada/chats",
      version: "1.3.0",
      browsers: ["Chrome"],
      since: at("10:02").epochMilliseconds,
    })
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
    const newest = yield* line.connect(id, input)
    yield* report(older, { isOnline: true, at: at("10:00") })
    yield* report(newer, { isOnline: true, at: at("10:01") })
    yield* report(newer, { isOnline: true, at: at("10:02") })
    expect(yield* refused(report(older, { isOnline: false, at: at("10:03") }))).toBe("DeviceLine.ReportRefused")
    expect(yield* refused(report(older, { isOnline: true, at: at("10:03") }))).toBe("DeviceLine.ReportRefused")
    const online = yield* rowOf(id)
    expect([online.machine.phase, online.machine.offline_since]).toEqual(["ready", null])
    expect(online.device.online_since).toEqual(DateTime.toDateUtc(at("10:01")))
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
    yield* report(newest, { isOnline: true, at: at("10:07") })
    yield* line.forgetLines
    const restarted = yield* rowOf(id)
    expect([restarted.machine.phase, restarted.device.online_since]).toEqual(["offline", null])
  }),
)

it.live("a line that closed never opens again, also when Ren hears of its end first", () =>
  Effect.gen(function* () {
    const line = yield* DeviceLine.Service
    const { id } = yield* paired
    const phase = Effect.map(rowOf(id), (row) => row.machine.phase)
    const connect = Effect.fnUntraced(function* () {
      const token = Redacted.value((yield* line.connect(id, input)).reportToken)
      return {
        opens: (time: string) => line.report(token, { isOnline: true, at: at(time) }),
        closes: (time: string) => line.report(token, { isOnline: false, at: at(time) }),
      }
    })
    const first = yield* connect()
    yield* first.opens("10:00")
    yield* first.closes("10:02")
    expect(yield* refused(first.opens("10:01"))).toBe("DeviceLine.ReportRefused")
    expect(yield* phase).toBe("offline")
    const second = yield* connect()
    yield* second.opens("10:03")
    const third = yield* connect()
    yield* third.closes("10:05")
    expect(yield* phase).toBe("offline")
    expect(yield* refused(third.opens("10:04"))).toBe("DeviceLine.ReportRefused")
    expect(yield* phase).toBe("offline")
    const last = yield* connect()
    yield* last.opens("10:06")
    expect(yield* phase).toBe("ready")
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

it.live("a removal goes to the relay that the device still uses, and does not wait for ever for one that is gone", () =>
  Effect.gen(function* () {
    const line = yield* DeviceLine.Service
    const service = yield* Device.Service
    const database = yield* Database.Service
    const isBehind = Effect.fnUntraced(function* (id: DeviceSchema.ID) {
      yield* database.db
        .update(devices)
        .set({ relay_behind_since: new Date(Date.now() - 17 * 60_000) })
        .where(eq(devices.id, id))
      yield* line.catchUp(id)
      return Boolean((yield* rowOf(id)).device.relay_behind_since)
    })
    const [before, now] = [yield* paired, yield* paired]
    yield* line.connect(before.id, input)
    yield* line.connect(now.id, input)
    yield* database.db
      .update(machines)
      .set({ url: `http://127.0.0.1:${relay.port}/before/devices/${before.id}` })
      .where(eq(machines.id, before.machineId))
    answers.status = 503
    heard.length = 0
    expect(yield* service.archive(before.owner, before.id)).toMatchObject({ isRelayBehind: true })
    expect(heard.map((call) => call.path)).toEqual([`/before${RelayApi.paths.disconnect(before.id)}`])
    yield* service.archive(now.owner, now.id)
    expect([yield* isBehind(before.id), yield* isBehind(now.id)]).toEqual([false, true])
    answers.status = 204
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
    const moved = yield* chatOn(organizationId, machineId, { sharedWith: id })
    const deleted = yield* chatOn(organizationId, machineId, { sharedWith: id })
    const database = yield* Database.Service
    const { session_hand: hands, agent_session: chats } = Database.Schema
    yield* database.db.delete(hands).where(eq(hands.session_id, moved.sessionId))
    yield* database.db.delete(chats).where(eq(chats.id, deleted.sessionId))
    yield* Seed.join(kept.spaceId, owner.userId)
    heard.length = 0
    const before = Math.floor(Date.now() / 1000)
    yield* service.update(owner, id, { spaceIds: [kept.spaceId] })
    expect(heard.map((call) => call.path)).toEqual([`/relay${RelayApi.paths.refuse(id)}`])
    const { refusals } = Schema.decodeUnknownSync(Schema.fromJsonString(RelayApi.RefuseInput))(heard.at(0)?.body)
    const gone = [lost, moved, deleted].map((chat) => chat.brain).toSorted()
    expect(refusals.map((each) => each.brain).toSorted()).toEqual(gone)
    expect(Math.min(...refusals.map((each) => each.before))).toBeGreaterThanOrEqual(before)
    const again = yield* line.connect(id, input)
    expect(new Set(again.refusals)).toEqual(new Set(refusals))
    expect(again.spaceIds).toEqual([kept.spaceId])
  }),
)

it.live("a brain that Ren retired is refused on every device of its space for 16 minutes", () =>
  Effect.gen(function* () {
    const line = yield* DeviceLine.Service
    const database = yield* Database.Service
    const { id, machineId, organizationId } = yield* paired
    const replaced = yield* chatOn(organizationId, machineId, { sharedWith: id })
    const deleted = yield* chatOn(organizationId, machineId, { sharedWith: id })
    yield* chatOn(organizationId, machineId, { sharedWith: id })
    yield* database.db.delete(Database.Schema.session_hand)
    expect((yield* line.connect(id, input)).refusals).toEqual([])
    heard.length = 0
    yield* database.db
      .update(machines)
      .set({ generation: sql`${machines.generation} + 1` })
      .where(eq(machines.id, Machine.ofBrain(replaced.brain)))
    const brains = Database.Schema.brain
    yield* database.db.delete(brains).where(eq(brains.id, deleted.brain))
    yield* database.db.delete(machines).where(eq(machines.id, Machine.ofBrain(deleted.brain)))
    yield* line.catchUp(id)
    const { refusals } = yield* line.connect(id, input)
    expect(refusals.map((each) => each.brain)).toEqual([replaced.brain, deleted.brain])
    expect(heard).toHaveLength(1)
    expect((yield* rowOf(id)).device.relay_behind_since).toBeNull()
    yield* database.db
      .update(machines)
      .set({
        refusals: refusals.map((each) => ({ brain: each.brain, before: each.before - 17 * 60, confirmedAt: null })),
      })
      .where(eq(machines.id, machineId))
    expect((yield* line.connect(id, input)).refusals).toEqual([])
  }),
)

it.live("a brain with a chat on a device can retire while that device connects", () =>
  Effect.gen(function* () {
    const line = yield* DeviceLine.Service
    const database = yield* Database.Service
    const client = yield* SqlClient.SqlClient
    const { id, machineId, organizationId } = yield* paired
    yield* line.connect(id, input)
    const chat = yield* chatOn(organizationId, machineId, { sharedWith: id })
    const connecting = yield* Latch.make()
    const retiring = yield* Latch.make()
    const connect = client.withTransaction(
      client`update device set root = '/home/ada' where id = ${id}`.pipe(
        Effect.andThen(connecting.open),
        Effect.andThen(retiring.await),
        Effect.andThen(client`update machine set url = 'http://relay.test/' where id = ${machineId}`),
      ),
    )
    const retire = connecting.await.pipe(
      Effect.andThen(
        database.db
          .update(machines)
          .set({ generation: sql`${machines.generation} + 1` })
          .where(eq(machines.id, Machine.ofBrain(chat.brain))),
      ),
    )
    const observe = connecting.await.pipe(
      Effect.andThen(
        client`select pid from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`.pipe(
          Effect.repeat({ until: (rows) => rows.length > 0 }),
        ),
      ),
      Effect.ensuring(retiring.open),
    )
    yield* Effect.all([connect, retire, observe], { concurrency: 3 })
    const row = yield* rowOf(id)
    expect(row.machine.url).toBe("http://relay.test/")
    expect(row.machine.refusals.map((each) => each.brain)).toEqual([chat.brain])
  }),
)

it.live("a line that was open for longer than its token lives can still say that it closed", () =>
  Effect.gen(function* () {
    const line = yield* DeviceLine.Service
    const { id } = yield* paired
    const { reportToken } = yield* line.connect(id, input)
    const token = Redacted.value(reportToken)
    yield* line.report(token, { isOnline: true, at: at("10:00") })
    const claims = Option.getOrThrow(yield* Signature.verify([key.publicKey], DeviceToken.ReportClaims, token))
    const expired = yield* Signature.sign(key.privateKey, {
      typ: claims.typ,
      device: claims.device,
      connection: claims.connection,
      exp: claims.exp - 2 * DeviceToken.lifetimeSeconds.report,
    })
    expect(yield* refused(line.report(expired, { isOnline: true, at: at("10:01") }))).toBe("DeviceLine.ReportRefused")
    yield* line.report(expired, { isOnline: false, at: at("10:02") })
    expect((yield* rowOf(id)).machine.phase).toBe("offline")
  }),
)

it.live(
  "a server that starts forgets the lines of a server, and keeps those of a relay outside, also of one from before",
  () =>
    Effect.gen(function* () {
      const inServer = yield* DeviceLine.Service
      const built = yield* Layer.build(
        Layer.fresh(DeviceLine.layer).pipe(
          Layer.provide(Layer.fresh(DeviceRelay.layer)),
          Layer.provide([Layer.fresh(Signer.layerLocal), FetchHttpClient.layer]),
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({
                DEVICE_RELAY: "cloudflare",
                DEVICE_RELAY_URL: "https://relay.example",
                HAND_KEYS: Schema.encodeSync(Signature.PrivateKeys)([key.privateKey]),
              }),
            ),
          ),
        ),
      )
      const elsewhere = Context.get(built, DeviceLine.Service)
      const onlineAt = Effect.fnUntraced(function* (line: DeviceLine.Interface) {
        const { id } = yield* paired
        const { reportToken } = yield* line.connect(id, input)
        yield* line.report(Redacted.value(reportToken), { isOnline: true, at: at("10:00") })
        return id
      })
      const kept = yield* onlineAt(elsewhere)
      const lost = yield* onlineAt(inServer)
      yield* elsewhere.forgetLines
      yield* inServer.forgetLines
      const rows = [yield* rowOf(kept), yield* rowOf(lost)]
      expect(rows.map((row) => row.machine.phase)).toEqual(["ready", "offline"])
      expect(rows.map((row) => row.device.online_since?.toISOString())).toEqual(["2026-12-30T10:00:00.000Z", undefined])
    }),
)

it.live("a Ren without a relay says so to a device", () =>
  Effect.gen(function* () {
    const { id } = yield* paired
    const built = yield* Layer.build(
      Layer.fresh(DeviceLine.layer).pipe(
        Layer.provide([Layer.succeed(DeviceRelay.Service)(Option.none()), Signer.layerLocal]),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
      ),
    )
    const line = Context.get(built, DeviceLine.Service)
    expect(yield* refused(line.connect(id, input))).toBe("DeviceLine.NoRelay")
  }),
)
