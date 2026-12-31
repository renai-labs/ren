import { describe, expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import type { Auth } from "@ren/schema/auth"
import type { Device as DeviceSchema } from "@ren/schema/device"
import { eq } from "drizzle-orm"
import { ConfigProvider, Effect, Layer, Option, Redacted, Ref } from "effect"
import { Access } from "../src/access.js"
import { AccountDeletion } from "../src/account-deletion.js"
import type { Actor } from "../src/actor.js"
import { Device } from "../src/device.js"
import { DeviceRelay } from "../src/device-relay.js"
import { DeviceLine } from "../src/device/line.js"
import { DevicePairing } from "../src/device/pairing.js"
import { EgressControl } from "../src/egress-control.js"
import { Mailer } from "../src/mailer.js"
import { Onboarding } from "../src/onboarding.js"
import { Signer } from "../src/signer.js"
import { Space } from "../src/space.js"
import { SpaceMember } from "../src/space/member.js"
import { SpaceProvisioning } from "../src/space/provisioning.js"
import { BrainProviders } from "./lib/brain-providers.js"
import { testEffect } from "./lib/effect.js"
import { Postmark } from "./lib/postmark.js"
import { Seed } from "./lib/seed.js"

const it = testEffect(
  Layer.mergeAll(
    Device.layer.pipe(
      Layer.provide(DeviceLine.layer),
      Layer.provide(Layer.succeed(DeviceRelay.Service)(Option.none())),
    ),
    DevicePairing.layer,
    Space.layer.pipe(Layer.provide(Onboarding.layer), Layer.provide(BrainProviders.none)),
    SpaceMember.layer,
    SpaceProvisioning.layer,
    AccountDeletion.layer.pipe(Layer.provide(Mailer.layer), Layer.provide(Postmark.layer())),
  ).pipe(
    Layer.provideMerge(Layer.mergeAll(Access.layer, EgressControl.layerNone)),
    Layer.provide(Signer.layerLocal),
    Layer.provideMerge(Testing.layer),
    Layer.provide(
      ConfigProvider.layerAdd(
        ConfigProvider.fromUnknown({
          DEVICE_RELAY: "server",
          APP_URL: "https://ren.example/",
          POSTMARK_SERVER_TOKEN: "postmark-token",
          EMAIL_FROM: "Ren <hello@ren.example>",
        }),
        {
          asPrimary: true,
        },
      ),
    ),
  ),
)

const table = Database.Schema.device
const waiting = Database.Schema.device_pairing
const page = { page: 1, pageSize: 50 }
const laptop = { name: "Ada’s MacBook", os: "macos", arch: "arm64" } as const
const home = Option.some("203.0.113.7")

const tag = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(effect), (error) => error._tag)

const person = Effect.fnUntraced(function* (organizationId: Auth.OrganizationID, role: string) {
  const provisioning = yield* SpaceProvisioning.Service
  const user = yield* Seed.user()
  yield* Seed.member(organizationId, user.id, role)
  yield* provisioning.createInitialMemberships(organizationId, user)
  return { ...user, userId: user.id, organizationId, roles: [role] }
})

const team = Effect.gen(function* () {
  const spaces = yield* Space.Service
  const members = yield* SpaceMember.Service
  const organizationId = yield* Seed.organization()
  const ada = yield* person(organizationId, "member")
  const grace = yield* person(organizationId, "member")
  const admin = yield* person(organizationId, "admin")
  const personal = (yield* spaces.list(ada, { ...page, kind: "private" })).items.at(0)
  if (!personal) return yield* Effect.die(new Error("Ada has no personal space"))
  const engineering = yield* spaces.create(ada, { name: "Engineering" })
  yield* members.create(ada, { spaceId: engineering.id, userId: grace.userId })
  return { organizationId, ada, grace, admin, personal, engineering }
})

const choices = (actor: Actor.Info) => ({
  organizationId: actor.organizationId,
  keepsCheckpoints: true,
  letsAgentsMove: true,
})

const connect = Effect.fnUntraced(function* (owner: Actor.Info) {
  const pairings = yield* DevicePairing.Service
  const started = yield* pairings.start(laptop, home)
  const device = yield* pairings.approve(owner, started.id, choices(owner))
  const claimed = yield* pairings.claim(started.id, Redacted.make(started.secret))
  if (claimed.status !== "approved") return yield* Effect.die(new Error(`The pairing is ${claimed.status}`))
  return { device, claimed, token: Redacted.value(claimed.deviceToken), started }
})

const inBrowser = { isInBrowser: true }

const visible = (actor: Actor.Info) =>
  Effect.flatMap(Device.Service, (devices) => devices.list(actor, page)).pipe(
    Effect.map((result) => result.items.map((device) => ({ id: device.id, spaceIds: device.spaceIds }))),
  )

const expire = (id: DeviceSchema.PairingID) =>
  Effect.flatMap(Database.Service, (database) =>
    database.db
      .update(waiting)
      .set({ expires_at: new Date(0) })
      .where(eq(waiting.id, id)),
  )

describe("DevicePairing", () => {
  it.live("a person approves the code of a terminal, which then gets a token that works for that device", () =>
    Effect.gen(function* () {
      const pairings = yield* DevicePairing.Service
      const devices = yield* Device.Service
      const { ada, personal } = yield* team
      const started = yield* pairings.start(laptop, home)
      expect(started.code).toMatch(/^[A-HJ-NP-Z]{4}-[2-9]{4}$/u)
      expect(started.approveUrl).toBe(`https://ren.example/device#${started.code}`)
      const secret = Redacted.make(started.secret)
      expect(yield* pairings.claim(started.id, secret)).toEqual({ status: "waiting" })

      const request = yield* pairings.find(ada, started.code)
      expect(request).toEqual({
        ...laptop,
        id: started.id,
        code: started.code,
        address: "203.0.113.7",
        expiresAt: started.expiresAt,
      })
      const device = yield* pairings.approve(ada, request.id, choices(ada))
      expect(device).toMatchObject({ ...laptop, ownerUserId: ada.userId, isOnline: false, chats: 0 })
      expect(device.spaceIds).toEqual([personal.id])

      const first = yield* pairings.claim(started.id, secret)
      const second = yield* pairings.claim(started.id, secret)
      if (first.status !== "approved" || second.status !== "approved")
        return yield* Effect.die(new Error("The terminal got no token"))
      expect(second).toMatchObject({
        deviceId: device.id,
        deviceName: laptop.name,
        organizationName: "Northstar",
        approvedBy: `Ada (${ada.email})`,
      })
      expect(yield* devices.authenticate(Redacted.value(first.deviceToken))).toEqual(Option.none())
      expect(yield* devices.authenticate(Redacted.value(second.deviceToken))).toEqual(Option.some(device.id))
    }),
  )

  it.live("a device that its terminal never finished goes away, and one that can still be finished stays", () =>
    Effect.gen(function* () {
      const pairings = yield* DevicePairing.Service
      const devices = yield* Device.Service
      const database = yield* Database.Service
      const { ada } = yield* team
      const approved = Effect.gen(function* () {
        const started = yield* pairings.start(laptop, home)
        return { started, device: yield* pairings.approve(ada, started.id, choices(ada)) }
      })
      const stopped = yield* approved
      const asking = yield* approved
      const silent = yield* connect(ada)
      const online = yield* connect(ada)
      yield* database.db.update(table).set({ executor_version: "1.0.0" }).where(eq(table.id, online.device.id))
      yield* Effect.forEach([stopped.started, silent.started, online.started], (started) => expire(started.id))
      const left = Effect.map(visible(ada), (found) => new Set(found.map((device) => device.id)))
      const sweep = (hours: number) =>
        DevicePairing.removeUnfinished(database, new Date(Date.now() + hours * 3_600_000))
      yield* sweep(0)
      expect(yield* left).toEqual(new Set([asking.device.id, silent.device.id, online.device.id]))
      yield* sweep(25)
      expect(yield* left).toEqual(new Set([online.device.id]))
      expect(yield* devices.authenticate(silent.token)).toEqual(Option.none())
    }),
  )

  it.live("neither the secret nor the device token is stored, only its hash", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const { ada } = yield* team
      const connected = yield* connect(ada)
      const stored = JSON.stringify([
        yield* database.db.select().from(waiting),
        yield* database.db.select().from(table),
      ])
      expect(stored).toContain(connected.device.id)
      expect(stored).not.toContain(connected.started.secret)
      expect(stored).not.toContain(connected.token)
    }),
  )

  it.live("a code ends: after 10 minutes, after its approval and after a denial", () =>
    Effect.gen(function* () {
      const pairings = yield* DevicePairing.Service
      const { ada, grace } = yield* team
      const late = yield* pairings.start(laptop, home)
      yield* expire(late.id)
      expect(yield* tag(pairings.find(ada, late.code))).toBe("Primitive.NotFound")
      expect(yield* tag(pairings.approve(ada, late.id, choices(ada)))).toBe("Primitive.NotFound")
      expect(yield* pairings.claim(late.id, Redacted.make(late.secret))).toEqual({ status: "expired" })

      const used = yield* pairings.start(laptop, home)
      yield* pairings.approve(ada, used.id, choices(ada))
      expect(yield* tag(pairings.find(grace, used.code))).toBe("Primitive.NotFound")
      expect(yield* tag(pairings.approve(grace, used.id, choices(grace)))).toBe("Primitive.Conflict")
      expect(yield* tag(pairings.deny(used.id))).toBe("Primitive.NotFound")

      const denied = yield* pairings.start(laptop, home)
      yield* pairings.deny(denied.id)
      expect(yield* tag(pairings.approve(ada, denied.id, choices(ada)))).toBe("Primitive.Conflict")
      expect(yield* pairings.claim(denied.id, Redacted.make(denied.secret))).toEqual({ status: "denied" })
    }),
  )

  it.live("two people who approve one code at the same time make one device", () =>
    Effect.gen(function* () {
      const pairings = yield* DevicePairing.Service
      const database = yield* Database.Service
      const { ada, grace } = yield* team
      const started = yield* pairings.start(laptop, home)
      const results = yield* Effect.all(
        [ada, grace].map((actor) => Effect.result(pairings.approve(actor, started.id, choices(actor)))),
        { concurrency: 2 },
      )
      expect(results.map((result) => result._tag).toSorted()).toEqual(["Failure", "Success"])
      expect(yield* database.db.select({ id: table.id }).from(table)).toHaveLength(1)
    }),
  )

  it.live("tries are limited: codes that a person guesses, secrets of a pairing and new codes of one network", () =>
    Effect.gen(function* () {
      const pairings = yield* DevicePairing.Service
      const { ada, grace } = yield* team
      const started = yield* pairings.start(laptop, home)
      const guess = started.code === "AAAA-2222" ? "BBBB-2222" : "AAAA-2222"
      yield* Effect.repeat(tag(pairings.find(ada, guess)), { times: 9 })
      expect(yield* tag(pairings.find(ada, started.code))).toBe("DevicePairing.Limited")
      expect((yield* pairings.find(grace, started.code)).id).toBe(started.id)

      const wrong = Redacted.make("wrong")
      expect(yield* tag(pairings.claim(started.id, wrong))).toBe("Primitive.NotFound")
      yield* Effect.repeat(tag(pairings.claim(started.id, wrong)), { times: 8 })
      expect(yield* tag(pairings.claim(started.id, wrong))).toBe("DevicePairing.Limited")
      expect(yield* pairings.claim(started.id, Redacted.make(started.secret))).toEqual({ status: "waiting" })

      const more = yield* Effect.all(
        Array.from({ length: 20 }, () => Effect.result(pairings.start(laptop, home))),
        { concurrency: "unbounded" },
      )
      expect(more.filter((result) => result._tag === "Success")).toHaveLength(9)
      yield* Effect.repeat(pairings.start(laptop, Option.none()), { times: 11 })
      yield* pairings.start(laptop, Option.some("198.51.100.4"))
    }),
  )

  it.live("an agent cannot connect a computer to the person it works for", () =>
    Effect.gen(function* () {
      const pairings = yield* DevicePairing.Service
      const { ada, engineering } = yield* team
      const agentId = yield* Seed.agent({ organizationId: ada.organizationId, spaceId: engineering.id }, "build", {
        isSubagent: false,
      })
      const sessionId = yield* Seed.session({
        organizationId: ada.organizationId,
        spaceId: engineering.id,
        createdBy: ada.userId,
      })
      const agent = { ...ada, agent: { agentId, sessionId, spaceId: engineering.id, fence: null } }
      const started = yield* pairings.start(laptop, home)
      expect(yield* tag(pairings.approve(agent, started.id, choices(agent)))).toBe("Primitive.Forbidden")
    }),
  )

  it.live("the secret gives no new token after the device connected, so a leaked terminal cannot take it over", () =>
    Effect.gen(function* () {
      const pairings = yield* DevicePairing.Service
      const devices = yield* Device.Service
      const database = yield* Database.Service
      const { ada } = yield* team
      const connected = yield* connect(ada)
      yield* database.db.update(table).set({ executor_version: "1.0.0" }).where(eq(table.id, connected.device.id))
      const secret = Redacted.make(connected.started.secret)
      expect(yield* pairings.claim(connected.started.id, secret)).toEqual({ status: "expired" })
      expect(yield* devices.authenticate(connected.token)).toEqual(Option.some(connected.device.id))
    }),
  )
})

describe("Device", () => {
  it.live("only the owner changes a device; members of an allowed space see it without the owner's other spaces", () =>
    Effect.gen(function* () {
      const devices = yield* Device.Service
      const { ada, grace, admin, personal, engineering } = yield* team
      const { device } = yield* connect(ada)
      expect(yield* visible(grace)).toEqual([])
      expect(yield* tag(devices.get(grace, device.id))).toBe("Primitive.NotFound")
      expect(yield* tag(devices.update(grace, device.id, { name: "Mine" }))).toBe("Primitive.NotFound")
      expect(yield* tag(devices.archive(grace, device.id))).toBe("Primitive.NotFound")
      expect(yield* tag(devices.update(admin, device.id, { spaceIds: [] }, inBrowser))).toBe("Primitive.NotFound")

      const updated = yield* devices.update(
        ada,
        device.id,
        {
          name: "Work laptop",
          spaceIds: [personal.id, engineering.id],
          letsAgentsMove: false,
        },
        inBrowser,
      )
      expect(updated).toMatchObject({ name: "Work laptop", letsAgentsMove: false, keepsCheckpoints: true })
      expect(updated.spaceIds.toSorted()).toEqual([personal.id, engineering.id].toSorted())
      expect(yield* visible(grace)).toEqual([{ id: device.id, spaceIds: [engineering.id] }])
      expect(yield* tag(devices.update(grace, device.id, { name: "Mine" }))).toBe("Primitive.Forbidden")
      expect(yield* tag(devices.archive(grace, device.id))).toBe("Primitive.Forbidden")
      expect((yield* devices.list(grace, { ...page, owned: true })).items).toEqual([])
    }),
  )

  it.live("an owner shares only with spaces that they are in", () =>
    Effect.gen(function* () {
      const devices = yield* Device.Service
      const spaces = yield* Space.Service
      const { ada, grace, personal } = yield* team
      const { device } = yield* connect(ada)
      const other = yield* spaces.create(grace, { name: "Marketing" })
      const elsewhere = yield* Seed.space(yield* Seed.organization())
      yield* Seed.join(elsewhere, ada.userId)
      expect(yield* tag(devices.update(ada, device.id, { spaceIds: [other.id] }, inBrowser))).toBe("Primitive.Invalid")
      expect(yield* tag(devices.update(ada, device.id, { spaceIds: [elsewhere] }, inBrowser))).toBe("Primitive.Invalid")
      expect((yield* devices.get(ada, device.id)).spaceIds).toEqual([personal.id])
    }),
  )

  it.live("an agent sees a device only through its spaces, and manages none", () =>
    Effect.gen(function* () {
      const devices = yield* Device.Service
      const { ada, engineering, personal } = yield* team
      const { device } = yield* connect(ada)
      const agentId = yield* Seed.agent({ organizationId: ada.organizationId, spaceId: engineering.id }, "build", {
        isSubagent: false,
      })
      const sessionId = yield* Seed.session({
        organizationId: ada.organizationId,
        spaceId: engineering.id,
        createdBy: ada.userId,
      })
      const agent = { ...ada, agent: { agentId, sessionId, spaceId: engineering.id, fence: personal.id } }
      expect(yield* visible(agent)).toEqual([])
      yield* devices.update(ada, device.id, { spaceIds: [personal.id, engineering.id] }, inBrowser)
      expect(yield* visible(agent)).toEqual([{ id: device.id, spaceIds: [engineering.id] }])
      expect(yield* tag(devices.update(agent, device.id, { spaceIds: [engineering.id] }, inBrowser))).toBe(
        "Primitive.Forbidden",
      )
      expect(yield* tag(devices.archive(agent, device.id))).toBe("Primitive.Forbidden")
    }),
  )

  it.live(
    "a removed device loses its token and its spaces at once, by its owner, an admin or the computer itself",
    () =>
      Effect.gen(function* () {
        const devices = yield* Device.Service
        const pairings = yield* DevicePairing.Service
        const { ada, grace, admin, engineering } = yield* team
        const removals = [
          (id: DeviceSchema.ID) => devices.archive(ada, id),
          (id: DeviceSchema.ID) => devices.archive(admin, id),
          (id: DeviceSchema.ID) => devices.leave(id),
        ]
        yield* Effect.forEach(removals, (remove) =>
          Effect.gen(function* () {
            const connected = yield* connect(ada)
            yield* devices.update(ada, connected.device.id, { spaceIds: [engineering.id] }, inBrowser)
            yield* remove(connected.device.id)
            expect(yield* devices.authenticate(connected.token)).toEqual(Option.none())
            expect(yield* visible(ada)).toEqual([])
            expect(yield* visible(grace)).toEqual([])
            expect(yield* tag(devices.update(ada, connected.device.id, { name: "Back" }))).toBe("Primitive.NotFound")
            const secret = Redacted.make(connected.started.secret)
            expect(yield* pairings.claim(connected.started.id, secret)).toEqual({ status: "expired" })
            expect((yield* devices.archive(ada, connected.device.id)).archivedAt).not.toBeNull()
          }),
        )
      }),
  )

  it.live("a person who leaves a space takes their device out of it, and a new membership does not bring it back", () =>
    Effect.gen(function* () {
      const devices = yield* Device.Service
      const members = yield* SpaceMember.Service
      const { ada, grace, engineering, personal } = yield* team
      const { device, token } = yield* connect(ada)
      yield* devices.update(ada, device.id, { spaceIds: [personal.id, engineering.id] }, inBrowser)
      const membership = (yield* members.list(grace, { ...page, spaceId: engineering.id })).items.find(
        (member) => member.status === "active" && member.userId === ada.userId,
      )
      if (!membership) return yield* Effect.die(new Error("Ada is not in the space"))
      yield* members.archive(grace, membership.id)
      expect(yield* visible(grace)).toEqual([])
      yield* members.create(grace, { spaceId: engineering.id, userId: ada.userId })
      expect(yield* visible(grace)).toEqual([])
      expect((yield* devices.get(ada, device.id)).spaceIds).toEqual([personal.id])
      expect(yield* devices.authenticate(token)).toEqual(Option.some(device.id))
    }),
  )

  it.live("a member who leaves a space no longer sees the devices of its other members", () =>
    Effect.gen(function* () {
      const devices = yield* Device.Service
      const members = yield* SpaceMember.Service
      const { ada, grace, engineering } = yield* team
      const { device } = yield* connect(ada)
      yield* devices.update(ada, device.id, { spaceIds: [engineering.id] }, inBrowser)
      const membership = (yield* members.list(ada, { ...page, spaceId: engineering.id })).items.find(
        (member) => member.status === "active" && member.userId === grace.userId,
      )
      if (!membership) return yield* Effect.die(new Error("Grace is not in the space"))
      yield* members.archive(ada, membership.id)
      expect(yield* visible(grace)).toEqual([])
      expect(yield* tag(devices.get(grace, device.id))).toBe("Primitive.NotFound")
    }),
  )

  it.live(
    "the token of a person who is not in the organization any more stops, also when nothing removed the device",
    () =>
      Effect.gen(function* () {
        const devices = yield* Device.Service
        const database = yield* Database.Service
        const { ada } = yield* team
        const connected = yield* connect(ada)
        yield* database.db.delete(Database.Schema.member).where(eq(Database.Schema.member.userId, ada.userId))
        expect(yield* devices.authenticate(connected.token)).toEqual(Option.none())
      }),
  )

  it.live("an archived space can use no device any more", () =>
    Effect.gen(function* () {
      const devices = yield* Device.Service
      const spaces = yield* Space.Service
      const database = yield* Database.Service
      const { ada, engineering } = yield* team
      const { device } = yield* connect(ada)
      yield* devices.update(ada, device.id, { spaceIds: [engineering.id] }, inBrowser)
      yield* spaces.archive(ada, engineering.id)
      expect(yield* database.db.select().from(Database.Schema.device_space)).toEqual([])
    }),
  )

  it.live("a person who leaves the organization or deletes their account loses their devices at once", () =>
    Effect.gen(function* () {
      const devices = yield* Device.Service
      const provisioning = yield* SpaceProvisioning.Service
      const accounts = yield* AccountDeletion.Service
      const { ada, grace, organizationId } = yield* team
      const left = yield* connect(ada)
      const deleted = yield* connect(grace)
      yield* provisioning.archiveMemberships(organizationId, ada.userId)
      expect(yield* devices.authenticate(left.token)).toEqual(Option.none())
      expect(yield* devices.authenticate(deleted.token)).toEqual(Option.some(deleted.device.id))
      const enqueued = yield* Ref.make(false)
      yield* accounts.request({ id: grace.userId, email: grace.email }, { enqueue: Ref.set(enqueued, true) })
      expect(yield* Ref.get(enqueued)).toBe(true)
      expect(yield* devices.authenticate(deleted.token)).toEqual(Option.none())
    }),
  )
})
