import { describe, expect, setDefaultTimeout } from "bun:test"
import { Database } from "@ren/db/database"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { Machines } from "../src/machines.js"
import { Session } from "../src/session.js"
import { SessionHands } from "../src/session-hands.js"
import { Space } from "../src/space.js"
import { Configured } from "./lib/configured.js"
import { testEffect } from "./lib/effect.js"
import { TestProvider } from "./lib/hand-provider.js"
import { Seed } from "./lib/seed.js"
import { Testing } from "@ren/db/testing"

setDefaultTimeout(60_000)

const providers = (canColocate: boolean) =>
  Machines.layer([Effect.map(TestProvider.make({ canColocate }), (made) => made.provider)])

const hands = (canColocate: boolean) =>
  testEffect(SessionHands.layer.pipe(Layer.provideMerge(providers(canColocate)), Layer.provideMerge(Testing.layer)))

const setup = Effect.gen(function* () {
  const organizationId = yield* Seed.organization()
  const spaceId = yield* Seed.space(organizationId)
  const ada = yield* Seed.user({ name: "Ada" })
  const grace = yield* Seed.user({ name: "Grace" })
  yield* Effect.forEach([ada, grace], (person) =>
    Seed.member(organizationId, person.id, "member").pipe(Effect.andThen(Seed.join(spaceId, person.id))),
  )
  return {
    organizationId,
    spaceId,
    ada: { organizationId, userId: ada.id, roles: ["member"] },
    grace: { organizationId, userId: grace.id, roles: ["member"] },
  }
})

const handOf = Effect.fnUntraced(function* (sessionId: Session.ID) {
  const sql = yield* SqlClient.SqlClient
  return yield* sql`select placement, template_id, device_id, machine_id is not null as "hasMachine"
    from session_hand where session_id = ${sessionId}`
})

describe("the hands that a space offers", () => {
  const it = hands(true)

  it.live("a device is only in a space that its owner allows, under the caller's own or with its owner's name", () =>
    Effect.gen(function* () {
      const service = yield* SessionHands.Service
      const s = yield* setup
      const template = yield* Seed.machineTemplate(s.organizationId)
      const offlineSince = new Date("2026-12-29T22:10:00Z")
      const mac = yield* Seed.device(s.ada, { name: "Ada’s MacBook", spaceIds: [s.spaceId], offlineSince })
      const mini = yield* Seed.device(s.grace, { name: "Mac mini", spaceIds: [s.spaceId] })
      yield* Seed.device(s.ada, { name: "Private", spaceIds: [] })
      const offers = yield* service.offers(s.ada, s.spaceId)
      expect(
        offers.map((offer) => [offer.group, offer.hand, offer.ownerName, offer.isOnline, offer.sessionsPerMachine]),
      ).toEqual([
        ["cloud", { placement: "colocated" }, null, true, null],
        ["cloud", { placement: "remote", machineTemplateId: template }, null, true, expect.any(Number)],
        ["own", { placement: "device", deviceId: mac }, null, false, null],
        ["shared", { placement: "device", deviceId: mini }, "Grace", true, null],
        ["none", { placement: "none" }, null, true, null],
      ])
      expect(offers.filter((offer) => offer.isDefault).map((offer) => offer.name)).toEqual(["Space device"])
    }),
  )

  it.live("a default device that its owner took back is no default any more, and a new chat gets the brain's", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const database = yield* Database.Service
      const service = yield* SessionHands.Service
      const s = yield* setup
      const mini = yield* Seed.device(s.grace, { name: "Mac mini", spaceIds: [s.spaceId], offlineSince: new Date() })
      yield* sql`update space set hand_placement = 'device', hand_device_id = ${mini} where id = ${s.spaceId}`
      const chat = Effect.gen(function* () {
        const sessionId = yield* Seed.session({ ...s, createdBy: s.ada.userId })
        yield* database.transaction((transaction) => service.start(transaction, { ...s, sessionId }, undefined))
        return yield* handOf(sessionId)
      })
      expect(yield* chat).toEqual([{ placement: "device", template_id: null, device_id: mini, hasMachine: true }])
      yield* sql`delete from device_space`
      expect(yield* chat).toEqual([{ placement: "colocated", template_id: null, device_id: null, hasMachine: false }])
      expect((yield* service.offers(s.ada, s.spaceId)).find((offer) => offer.isDefault)?.name).toBe("Space device")
    }),
  )

  it.live("a space whose brain provider this Ren does not know keeps the brain's own machine as its default", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const database = yield* Database.Service
      const service = yield* SessionHands.Service
      const s = yield* setup
      yield* sql`update space set brain_provider = 'newer', hand_placement = 'device' where id = ${s.spaceId}`
      const sessionId = yield* Seed.session({ ...s, createdBy: s.ada.userId })
      yield* database.transaction((transaction) => service.start(transaction, { ...s, sessionId }, undefined))
      expect(yield* handOf(sessionId)).toMatchObject([{ placement: "colocated" }])
      expect((yield* service.offers(s.ada, s.spaceId)).map((offer) => offer.name)).toEqual(["Space device"])
    }),
  )

  it.live("a device of a person who left the organization is offered to nobody and is no default", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const service = yield* SessionHands.Service
      const s = yield* setup
      const mini = yield* Seed.device(s.grace, { name: "Mac mini", spaceIds: [s.spaceId] })
      yield* sql`update space set hand_placement = 'device', hand_device_id = ${mini} where id = ${s.spaceId}`
      const names = Effect.map(service.offers(s.ada, s.spaceId), (offers) =>
        offers.map((offer) => [offer.name, offer.isDefault]),
      )
      expect(yield* names).toEqual([
        ["Space device", false],
        ["Mac mini", true],
        ["No device", false],
      ])
      yield* sql`delete from member where user_id = ${s.grace.userId}`
      expect(yield* names).toEqual([
        ["Space device", true],
        ["No device", false],
      ])
    }),
  )
})

describe("the hands of a space whose brain cannot run a program", () => {
  const it = hands(false)

  it.live("it offers no device of its own and no chat without a device", () =>
    Effect.gen(function* () {
      const service = yield* SessionHands.Service
      const s = yield* setup
      const template = yield* Seed.machineTemplate(s.organizationId)
      expect((yield* service.offers(s.ada, s.spaceId)).map((offer) => offer.hand)).toEqual([
        { placement: "remote", machineTemplateId: template },
      ])
    }),
  )
})

describe("the hand of a chat", () => {
  const it = testEffect(Configured.sessionLayer)

  it.live("a create that names the default of the space works; another hand is refused and makes no chat", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const spaces = yield* Space.Service
      const s = yield* setup
      const hand = { placement: "remote", machineTemplateId: yield* Seed.machineTemplate(s.organizationId) } as const
      const id = Session.ID.create()
      expect(yield* sessions.create(s.ada, { id, spaceId: s.spaceId, hand }).pipe(Effect.flip)).toMatchObject({
        _tag: "Primitive.Invalid",
        field: "hand",
      })
      expect((yield* sessions.get(s.ada, id).pipe(Effect.flip))._tag).toBe("Primitive.NotFound")
      yield* spaces.update(s.ada, s.spaceId, { hand })
      yield* sessions.create(s.ada, { id, spaceId: s.spaceId, hand })
      expect(yield* handOf(id)).toMatchObject([{ placement: "remote", template_id: hand.machineTemplateId }])
    }),
  )

  it.live("a space takes a device as its default only while the owner allows it, also when it is offline", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const s = yield* setup
      const offline = yield* Seed.device(s.grace, { name: "Mac", spaceIds: [s.spaceId], offlineSince: new Date() })
      const refused = yield* Seed.device(s.grace, { name: "Private", spaceIds: [] })
      const pick = (deviceId: typeof offline) =>
        spaces.update(s.ada, s.spaceId, { hand: { placement: "device", deviceId } })
      expect(yield* pick(refused).pipe(Effect.flip)).toMatchObject({ _tag: "Primitive.Invalid", field: "hand" })
      expect(yield* pick(offline)).toMatchObject({
        defaultHand: { placement: "device", deviceId: offline },
        hand: { placement: "colocated" },
        isDefaultDeviceGone: false,
      })
    }),
  )
})
