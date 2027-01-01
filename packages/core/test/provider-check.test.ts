import { describe, expect } from "bun:test"
import { Testing } from "@ren/db/testing"
import { Database } from "@ren/db/database"
import { Brain } from "@ren/schema/brain"
import type { Space } from "@ren/schema/space"
import { eq, sql } from "drizzle-orm"
import { Effect, Layer, Logger } from "effect"
import { Machines } from "../src/machines.js"
import { MachineProvider } from "../src/machine-provider.js"
import { ProviderCheck } from "../src/provider-check.js"
import { testEffect } from "./lib/effect.js"
import { TestProvider } from "./lib/hand-provider.js"
import { Seed } from "./lib/seed.js"

const brains = Effect.map(TestProvider.make({ id: "brains", canColocate: true }), (probe) => probe.provider)

const it = testEffect(Machines.layer([brains]).pipe(Layer.provideMerge(Testing.layer)))

const message = Effect.map(Effect.flip(ProviderCheck.run), (error) => error.message)

describe("ProviderCheck", () => {
  it.live("Ren does not start when a brain runs on a provider it does not register, and says which it has", () =>
    Effect.gen(function* () {
      const organizationId = yield* Seed.organization()
      const brainId = Brain.ID.create()
      yield* Seed.brain(
        { organizationId, spaceId: yield* Seed.space(organizationId), brainId, scope: "space" },
        { provider: "brains", binding: { machineId: "one" } },
      )
      yield* ProviderCheck.run
      yield* Seed.updateMachine(brainId, { provider: "gone" })
      expect(yield* message).toBe(
        "Brains run on the providers gone, which this Ren does not register; it has brains. Register them again, or stop these brains first",
      )
      yield* Seed.updateMachine(brainId, { provider: null, binding: null })
      yield* ProviderCheck.run
    }),
  )

  it.live("a machine that Ren keeps for the work of chats stops the start when its provider is gone", () =>
    Effect.gen(function* () {
      const brainId = Brain.ofSession(yield* Seed.session(yield* Seed.owner()))
      const earlier = {
        provider: "gone",
        binding: { machineId: "one" },
        generation: 1,
        hasOldId: false,
        epoch: 0,
        triedMs: 0,
        beatAt: null,
        moving: [],
        held: [],
        until: null,
      }
      const now = { provider: "brains", binding: { machineId: "two" }, generation: 2 }
      const refused =
        "Machines that still have work of chats are at the providers gone, which this Ren does not register; it has brains. Register them again, or wait up to 7 days until Ren has removed these machines first"
      yield* Seed.updateMachine(brainId, { ...now, kept: [earlier] })
      expect(yield* message).toBe(refused)
      yield* Seed.updateMachine(brainId, { kept: [], previous: earlier })
      expect(yield* message).toBe(refused)
      yield* Seed.updateMachine(brainId, { previous: null })
      yield* ProviderCheck.run
    }),
  )

  it.live(
    "a platform that still holds a brain cannot leave the settings, but what nobody can act on only is an error in the log",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const owner = yield* Seed.owner()
        const brainId = Brain.ofSession(yield* Seed.session(owner))
        yield* Seed.updateMachine(brainId, { provider: "platform", binding: null, phase: "ready" })
        expect(yield* message).toContain("Chats are at the brain providers platform, which this Ren does not register")
        yield* Seed.updateMachine(brainId, { phase: "stopped" })
        yield* ProviderCheck.run
        const errors: Array<string> = []
        const logger = Logger.make((entry) => {
          if (entry.logLevel === "Error") errors.push(String(entry.message))
        })
        const start = ProviderCheck.run.pipe(Effect.provide(Logger.layer([logger])))
        yield* start
        expect(errors).toEqual([])
        yield* database.db.insert(Database.Schema.brain_erase).values([
          { brain_id: brainId, organization_id: owner.organizationId, provider: "platform", next_generation: 2 },
          {
            brain_id: Brain.ID.create(),
            organization_id: owner.organizationId,
            provider: "platform",
            next_generation: 2,
            next_try_at: sql`'infinity'`,
          },
        ])
        yield* start
        expect(errors).toEqual([expect.stringContaining("messages of 1 deleted or stopped brain at platform")])
        expect(yield* database.db.$count(Database.Schema.brain_erase)).toBe(2)
        yield* database.db.delete(Database.Schema.brain_erase)
        errors.length = 0
        yield* Seed.updateMachine(brainId, { phase: "ready" })
        yield* database.db.update(Database.Schema.space).set({ archived_at: new Date() })
        yield* start
        expect(errors).toEqual([expect.stringContaining("messages of 1 brain of archived spaces at platform")])
      }),
  )

  it.live("a space that names a removed provider stops the start, also when its brain has no machine", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const organizationId = yield* Seed.organization()
      const spaceId = yield* Seed.space(organizationId)
      const change = (values: Partial<typeof Database.Schema.space.$inferInsert>) =>
        database.db.update(Database.Schema.space).set(values).where(eq(Database.Schema.space.id, spaceId))
      yield* change({ brain_provider: MachineProvider.ID.make("gone") })
      expect(yield* message).toBe(
        "Spaces name the brain providers gone, which this Ren does not register; it has brains. Register them again, or pick another one in these spaces first",
      )
      yield* change({ archived_at: new Date() })
      yield* ProviderCheck.run
    }),
  )

  it.live("a hand machine on a removed provider stops the start, also when its template is archived", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const owner = yield* Seed.owner()
      const template = yield* Seed.machineTemplate(owner.organizationId, { provider: "gone" })
      yield* database.db
        .update(Database.Schema.machine_template)
        .set({ archived_at: new Date() })
        .where(eq(Database.Schema.machine_template.id, template))
      yield* ProviderCheck.run
      yield* Seed.hand(owner.spaceId, template, { phase: "ready", binding: { machineId: "one" } })
      expect(yield* message).toBe(
        "Hands run on the providers gone, which this Ren does not register; it has brains. Register them again, or shut these spaces down first",
      )
    }),
  )

  const starts = (first: "machine" | "platform") => {
    const machine = Effect.map(TestProvider.make({ id: "machine", canColocate: true }), (probe) => probe.provider)
    const both = [machine, TestProvider.platform("platform")]
    return ProviderCheck.run.pipe(Effect.provide(Machines.layer(first === "machine" ? both : both.toReversed())))
  }

  const chatWith = Effect.fnUntraced(function* (
    values: Parameters<typeof Seed.updateMachine>[1],
    options: { readonly isStarted: boolean } = { isStarted: true },
  ) {
    const database = yield* Database.Service
    const owner = yield* Seed.owner()
    const sessionId = yield* Seed.session(owner)
    yield* Seed.updateMachine(Brain.ofSession(sessionId), values)
    yield* database.db
      .update(Database.Schema.agent_session)
      .set({ started_at: options.isStarted ? new Date() : null })
      .where(eq(Database.Schema.agent_session.id, sessionId))
    return owner.spaceId
  })

  const named = Effect.fnUntraced(function* (spaceId: Space.ID) {
    const database = yield* Database.Service
    const rows = yield* database.db
      .select({ provider: Database.Schema.space.brain_provider })
      .from(Database.Schema.space)
      .where(eq(Database.Schema.space.id, spaceId))
    return rows.at(0)?.provider
  })

  const onMachine = MachineProvider.ID.make("machine")
  const onPlatform = MachineProvider.ID.make("platform")

  it.live("a new first provider on the other side of machines and a platform takes no space that has chats", () =>
    Effect.gen(function* () {
      const empty = (yield* Seed.owner()).spaceId
      const older = yield* chatWith({ provider: null }, { isStarted: false })
      yield* starts("platform")
      const running = yield* chatWith({ provider: "machine", binding: { machineId: "one" } })
      const destroyed = yield* chatWith({ image: "ren:1" })
      yield* starts("platform")
      expect([yield* named(running), yield* named(destroyed)]).toEqual([onMachine, onMachine])
      expect([yield* named(older), yield* named(empty)]).toEqual([null, null])
      yield* starts("machine")
      expect([yield* named(older), yield* named(empty)]).toEqual([onPlatform, null])
    }),
  )

  it.live("a machine provider in front of a platform leaves the older brains of the platform there", () =>
    Effect.gen(function* () {
      const older = yield* chatWith({ provider: null })
      const unstarted = yield* chatWith({ provider: null }, { isStarted: false })
      const hadMachine = yield* chatWith({ provider: null, last_active_at: new Date() })
      yield* starts("machine")
      expect([yield* named(older), yield* named(unstarted), yield* named(hadMachine)]).toEqual([onPlatform, null, null])
    }),
  )
})
