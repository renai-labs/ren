import { describe, expect } from "bun:test"
import { Testing } from "@ren/db/testing"
import { Database } from "@ren/db/database"
import { Brain } from "@ren/schema/brain"
import { eq } from "drizzle-orm"
import { Effect, Layer } from "effect"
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
      yield* Seed.updateMachine(brainId, { binding: null })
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
})
