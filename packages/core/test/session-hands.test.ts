import { describe, expect, setDefaultTimeout } from "bun:test"
import { Database } from "@ren/db/database"
import { Brain } from "@ren/schema/brain"
import { MachineTemplate } from "@ren/schema/machine-template"
import type { SessionHand } from "@ren/schema/session-hand"
import { SessionMessage } from "@ren/schema/session/message"
import { eq, sql } from "drizzle-orm"
import { Effect, Fiber, Latch, Layer } from "effect"
import { SqlClient, Statement } from "effect/sql"
import { HandChoices } from "../src/hand-choices.js"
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

  it.live("the space device cannot be picked while an awake brain from an older Ren has no executor", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const database = yield* Database.Service
      const registry = yield* Machines.Registry
      const service = yield* SessionHands.Service
      const s = yield* setup
      const brainId = Brain.ID.create()
      const until = (minutes: number) => new Date(Date.now() + minutes * 60_000)
      yield* Seed.brain({ ...s, brainId, scope: "space" }, { binding: {}, phase: "ready", keep_alive_until: until(10) })
      yield* sql`update brain set hand_placement = 'remote' where id = ${brainId}`
      const isOnline = Effect.map(service.offers(s.ada, s.spaceId), (offers) => offers.at(0)?.isOnline)
      const pick = database.transaction((transaction) =>
        HandChoices.checkPick(registry, transaction, s, {
          placement: "colocated",
        }),
      )
      expect([yield* isOnline, (yield* pick.pipe(Effect.flip))._tag]).toEqual([false, "Primitive.Conflict"])
      yield* Seed.updateMachine(brainId, { keep_alive_until: until(-1) })
      yield* pick
      expect(yield* isOnline).toBe(true)
    }),
  )

  it.live("a person cannot pick a hand that the space cannot use now", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const registry = yield* Machines.Registry
      const s = yield* setup
      const picks = [
        [{ placement: "standard" }, "Primitive.Invalid"],
        [{ placement: "remote", machineTemplateId: MachineTemplate.ID.create() }, "Primitive.Invalid"],
        [
          { placement: "remote", machineTemplateId: yield* Seed.machineTemplate(yield* Seed.organization()) },
          "Primitive.Invalid",
        ],
        [
          { placement: "device", deviceId: yield* Seed.device(s.grace, { name: "Private", spaceIds: [] }) },
          "Primitive.Forbidden",
        ],
        [
          {
            placement: "device",
            deviceId: yield* Seed.device(s.ada, { name: "Asleep", spaceIds: [s.spaceId], offlineSince: new Date() }),
          },
          "Primitive.Conflict",
        ],
      ] satisfies ReadonlyArray<
        readonly [SessionHand.Choice, "Primitive.Conflict" | "Primitive.Forbidden" | "Primitive.Invalid"]
      >
      const refused = yield* Effect.forEach(picks, (pick) =>
        database
          .transaction((transaction) => HandChoices.checkPick(registry, transaction, s, pick[0]))
          .pipe(Effect.flip),
      )
      expect(refused.map((error) => error._tag)).toEqual(picks.map((pick) => pick[1]))
    }),
  )
})

describe("the hands of a space whose brain cannot run a program", () => {
  const it = hands(false)

  it.live("a chat can name the default of its space, also while Ren cannot make that machine", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const service = yield* SessionHands.Service
      const sql = yield* SqlClient.SqlClient
      const s = yield* setup
      yield* sql`update space set hand_placement = 'standard' where id = ${s.spaceId}`
      const sessionId = yield* Seed.session({ ...s, createdBy: s.ada.userId })
      yield* database.transaction((transaction) =>
        service.start(transaction, { ...s, sessionId }, { placement: "standard" }),
      )
      expect(yield* handOf(sessionId)).toMatchObject([{ placement: "standard" }])
    }),
  )

  it.live("it offers no device of its own, no chat without a device and no type that this Ren cannot make", () =>
    Effect.gen(function* () {
      const service = yield* SessionHands.Service
      const s = yield* setup
      const template = yield* Seed.machineTemplate(s.organizationId)
      yield* Seed.machineTemplate(s.organizationId, { provider: "gone" })
      expect((yield* service.offers(s.ada, s.spaceId)).map((offer) => offer.hand)).toEqual([
        { placement: "remote", machineTemplateId: template },
      ])
    }),
  )
})

describe("the hand of a chat", () => {
  const it = testEffect(Configured.sessionLayer)

  const opened = Effect.gen(function* () {
    const s = yield* setup
    return {
      ...s,
      picked: yield* Seed.machineTemplate(s.organizationId),
      other: yield* Seed.machineTemplate(s.organizationId),
    }
  })

  it.live("create stores the pick, and a second create with the same id keeps the first one", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const s = yield* opened
      const id = Session.ID.create()
      const create = (machineTemplateId: MachineTemplate.ID) =>
        sessions.create(s.ada, { id, spaceId: s.spaceId, hand: { placement: "remote", machineTemplateId } })
      yield* create(s.picked)
      yield* create(s.other)
      expect(yield* handOf(id)).toMatchObject([{ placement: "remote", template_id: s.picked }])
    }),
  )

  it.live("a pick of a device type whose provider is gone is refused and makes no chat", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const s = yield* setup
      const id = Session.ID.create()
      const machineTemplateId = yield* Seed.machineTemplate(s.organizationId, { provider: "gone" })
      const refused = yield* sessions
        .create(s.ada, { id, spaceId: s.spaceId, hand: { placement: "remote", machineTemplateId } })
        .pipe(Effect.flip)
      expect(refused).toMatchObject({ _tag: "Primitive.Invalid", field: "hand" })
      expect(yield* handOf(id)).toEqual([])
    }),
  )

  it.live("a device that a person picks while a read replaces an archived type stays", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const sql = yield* SqlClient.SqlClient
      const s = yield* opened
      const id = yield* Seed.session({ ...s, createdBy: s.ada.userId })
      yield* Seed.bind({ sessionId: id }, s.picked)
      yield* sql`update machine_template set archived_at = now() where id = ${s.picked}`
      const isFound = yield* Latch.make()
      const mayLock = yield* Latch.make()
      const reading = yield* sessions.handInfo(s.ada, id).pipe(
        // oxlint-disable-next-line ren/no-comments -- Holds the read after it found the archived type, before it locks the chat.
        Effect.provideService(Statement.CurrentTransformer, (statement) => {
          const query = statement.compile()[0]
          return query.includes('from "agent_session"') && query.endsWith("for no key update nowait")
            ? isFound.open.pipe(Effect.andThen(mayLock.await), Effect.as(statement))
            : Effect.succeed(statement)
        }),
        Effect.forkScoped,
      )
      const deviceId = yield* Seed.device(s.grace, { name: "Laptop", spaceIds: [s.spaceId] })
      const hand = { placement: "device", deviceId } as const
      yield* isFound.await
      yield* sessions.setHand(s.grace, id, { hand }).pipe(Effect.ensuring(mayLock.open))
      yield* Fiber.join(reading)
      expect((yield* sessions.handInfo(s.grace, id)).hand).toEqual(hand)
    }),
  )

  it.live("a refused pick makes no chat, and an agent cannot pick", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const s = yield* opened
      const id = Session.ID.create()
      const deviceId = yield* Seed.device(s.grace, { name: "Private", spaceIds: [] })
      const input = { id, spaceId: s.spaceId, hand: { placement: "device", deviceId } } as const
      expect((yield* sessions.create(s.ada, input).pipe(Effect.flip))._tag).toBe("Primitive.Forbidden")
      expect((yield* sessions.get(s.ada, id).pipe(Effect.flip))._tag).toBe("Primitive.NotFound")
      const agent = {
        ...s.ada,
        agent: {
          agentId: yield* Seed.agent(s, "build", { isSubagent: false }),
          sessionId: id,
          spaceId: s.spaceId,
          fence: null,
        },
      }
      expect(yield* sessions.create(agent, input).pipe(Effect.flip)).toMatchObject({
        _tag: "Primitive.Invalid",
        field: "hand",
      })
    }),
  )

  it.live(
    "a chat that no brain has changes its hand at once; one that can have a message, also an unsaved one, needs a move by the same rules",
    () =>
      Effect.gen(function* () {
        const sessions = yield* Session.Service
        const s = yield* opened
        const id = Session.ID.create()
        yield* sessions.create(s.ada, { id, spaceId: s.spaceId })
        const hand = { placement: "remote", machineTemplateId: s.picked } as const
        expect(yield* sessions.setHand(s.grace, id, { hand })).toBe("done")
        expect(yield* sessions.handInfo(s.grace, id)).toMatchObject({ hand, name: "Sandbox" })
        expect(yield* handOf(id)).toMatchObject([{ placement: "remote", template_id: s.picked }])
        const asked = Session.ID.create()
        yield* sessions.create(s.ada, { id: asked, spaceId: s.spaceId })
        const unsaved = yield* handOf(asked)
        yield* Effect.flatMap(Database.Service, (database) =>
          database.db
            .update(Database.Schema.agent_session)
            .set({ started_at: sql`now()` })
            .where(eq(Database.Schema.agent_session.id, asked)),
        )
        expect(yield* sessions.setHand(s.ada, asked, { hand })).toBe("needsMove")
        expect(yield* handOf(asked)).toEqual(unsaved)
        const started = Session.ID.create()
        yield* sessions.create(s.ada, {
          id: started,
          spaceId: s.spaceId,
          message: { id: SessionMessage.ID.create(), text: "hello" },
        })
        const before = yield* handOf(started)
        expect(yield* sessions.setHand(s.ada, started, { hand })).toBe("needsMove")
        const foreign = { placement: "remote", machineTemplateId: MachineTemplate.ID.create() } as const
        expect((yield* sessions.setHand(s.ada, started, { hand: foreign }).pipe(Effect.flip))._tag).toBe(
          "Primitive.Invalid",
        )
        expect(yield* handOf(started)).toEqual(before)
      }),
  )

  it.live("a space takes a device as its default only while the owner allows it, also when it is offline", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const s = yield* opened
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
