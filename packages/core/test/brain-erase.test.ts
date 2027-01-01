import { describe, expect, setDefaultTimeout } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { eq } from "drizzle-orm"
import { Effect, Logger, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { BrainErase } from "../src/brain-erase.js"
import { MachineProvider } from "../src/machine-provider.js"
import { Machines } from "../src/machines.js"
import { testEffect } from "./lib/effect.js"
import { TestProvider } from "./lib/hand-provider.js"
import { Seed } from "./lib/seed.js"

setDefaultTimeout(60_000)

const it = testEffect(Testing.layer)

// oxlint-disable-next-line ren/no-comments -- A platform that starts brains by itself and holds what they store until an erase reaches it.
const platformWith = Effect.fnUntraced(function* (others: ReadonlyArray<MachineProvider.Provider> = []) {
  const erased: Array<{ readonly brainId: string; readonly nextGeneration: number }> = []
  const state = { isUp: true, calls: 0, running: 0, most: 0 }
  const provider = MachineProvider.make({
    id: MachineProvider.ID.make("cloudflare"),
    title: "Objects",
    usage: [{ _tag: "Unmetered", part: "Test", reason: "It runs in the test" }],
    description: "Brains in the test’s memory.",
    config: Schema.Struct({}),
    binding: Schema.Struct({ brainId: Brain.ID, organizationId: Auth.OrganizationID }),
    life: {
      _tag: "OnDemand",
      address: () => Effect.die(new Error("not used")),
      erase: (binding, retired) =>
        Effect.gen(function* () {
          state.calls += 1
          state.running += 1
          state.most = Math.max(state.most, state.running)
          yield* Effect.yieldNow
          state.running -= 1
          if (!state.isUp) return yield* new MachineProvider.Failed({ message: "The object did not answer" })
          erased.push({ brainId: binding.brainId, nextGeneration: retired.nextGeneration })
        }),
    },
    brain: { _tag: "NeedsHand" },
    egress: [],
    canMount: false,
  })
  const objects = yield* BrainErase.make.pipe(
    Effect.provide(Machines.layer([...others, provider].map((each) => Effect.succeed(each)))),
  )
  return { state, erased, objects }
})

const platform = platformWith()

const left = Effect.gen(function* () {
  const database = yield* Database.Service
  return yield* database.db.select().from(Database.Schema.brain_erase).where(BrainErase.isWaiting)
})

const deleteOrganization = Effect.fnUntraced(function* (organizationId: Auth.OrganizationID) {
  const database = yield* Database.Service
  yield* database.db.delete(Database.Schema.organization).where(eq(Database.Schema.organization.id, organizationId))
})

// oxlint-disable-next-line ren/no-comments -- The rows carry the time of the database, so a later time is the same rows with earlier times.
const pass = (duration: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) =>
      sql`update brain_erase set next_try_at = next_try_at - ${duration}::interval, created_at = created_at - ${duration}::interval`,
  )

describe("BrainErase", () => {
  it.live("a brain deleted by hand while no Ren of this version ran is erased by the next one, at its generation", () =>
    Effect.gen(function* () {
      const owner = yield* Seed.owner()
      const brainId = Brain.ofSession(yield* Seed.session(owner))
      yield* Seed.updateMachine(brainId, { generation: 4 })
      yield* deleteOrganization(owner.organizationId)
      const { objects, erased } = yield* platform
      yield* objects.sweep
      expect(erased).toEqual([{ brainId, nextGeneration: 5 }])
      expect(yield* left).toEqual([])
    }),
  )

  it.effect("a brain is erased by the next sweep, also when the clock of the database is ahead of this server", () =>
    Effect.gen(function* () {
      const owner = yield* Seed.owner()
      const brainId = Brain.ofSession(yield* Seed.session(owner))
      yield* deleteOrganization(owner.organizationId)
      const { objects, erased } = yield* platform
      yield* objects.sweep
      expect(erased).toEqual([{ brainId, nextGeneration: 2 }])
    }),
  )

  it.live("the brains of a deleted space are erased, and those of another space stay", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const owner = yield* Seed.owner()
      const brainId = Brain.ofSession(yield* Seed.session(owner))
      yield* Seed.session(yield* Seed.owner())
      yield* database.db.delete(Database.Schema.space).where(eq(Database.Schema.space.id, owner.spaceId))
      const { objects, erased } = yield* platform
      yield* objects.sweep
      expect(erased).toEqual([{ brainId, nextGeneration: 2 }])
      expect(yield* left).toEqual([])
    }),
  )

  it.live(
    "a platform that does not answer for a day is asked again until it erased the brain, and the log says so",
    () =>
      Effect.gen(function* () {
        const owner = yield* Seed.owner()
        yield* Seed.session(owner)
        yield* deleteOrganization(owner.organizationId)
        const { objects, erased, state } = yield* platform
        state.isUp = false
        const logged: Array<string> = []
        const look = objects.sweep.pipe(Effect.andThen(pass("5 minutes")))
        yield* look.pipe(
          Effect.repeat({ times: 25 * 12 }),
          Effect.provide(
            Logger.layer([Logger.make((entry) => void logged.push(`${entry.logLevel} ${String(entry.message)}`))]),
          ),
        )
        expect(state.calls).toBeGreaterThan(24)
        expect(state.calls).toBeLessThan(32)
        expect(yield* left).toHaveLength(1)
        expect(logged.find((line) => line.startsWith("Warn"))).toContain(
          "1 deleted or stopped brains of 1 organizations",
        )
        expect(logged.some((line) => line.startsWith("Error") && line.includes("the oldest since"))).toBe(true)
        state.isUp = true
        yield* look.pipe(Effect.repeat({ times: 12 }))
        expect(erased).toHaveLength(1)
        expect(yield* left).toEqual([])
      }),
  )

  it.live("an organization with 5,000 brains is erased a few at a time, and an outage does not ask all of them", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const organizationId = yield* Seed.organization()
      yield* sql`insert into machine (id, kind, organization_id)
        select 'mch_01ABCDEFGHJKMNPQRST' || lpad(n::text, 7, '0'), 'brain', ${organizationId} from generate_series(1, 5000) n`
      yield* deleteOrganization(organizationId)
      const { objects, erased, state } = yield* platform
      state.isUp = false
      yield* objects.sweep
      expect(state.calls).toBe(64)
      state.isUp = true
      yield* pass("10 minutes")
      yield* objects.sweep
      expect(new Set(erased.map((each) => each.brainId)).size).toBe(5000)
      expect(state.most).toBeLessThanOrEqual(8)
      expect(yield* left).toEqual([])
    }),
  )

  it.live("a generation that ends during the erase of an earlier one is erased too", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const { objects, erased } = yield* platform
      const brain = {
        brainId: Brain.ID.create(),
        organizationId: Auth.OrganizationID.create(),
        provider: null,
        nextGeneration: 2,
      }
      const record = (nextGeneration: number) =>
        database.transaction((transaction) => objects.record(transaction, { ...brain, nextGeneration }))
      yield* record(2)
      yield* record(3)
      yield* objects.erase(brain)
      expect(yield* left).toMatchObject([{ brain_id: brain.brainId, provider: "cloudflare", next_generation: 3 }])
      yield* objects.erase({ ...brain, nextGeneration: 3 })
      expect([yield* left, erased.length]).toEqual([[], 2])
    }),
  )

  it.live("a brain without a provider is erased at the platform, also when the first provider makes machines now", () =>
    Effect.gen(function* () {
      const owner = yield* Seed.owner()
      const brainId = Brain.ofSession(yield* Seed.session(owner))
      yield* deleteOrganization(owner.organizationId)
      expect(yield* left).toMatchObject([{ brain_id: brainId, provider: null }])
      const { objects, erased, state } = yield* platformWith([
        (yield* TestProvider.make({ canColocate: true })).provider,
      ])
      state.isUp = false
      yield* objects.sweep
      expect(yield* left).toHaveLength(1)
      state.isUp = true
      yield* pass("10 minutes")
      yield* objects.sweep
      expect([erased, yield* left]).toEqual([[{ brainId, nextGeneration: 2 }], []])
    }),
  )

  it.live("an erase that Ren cannot write down stays waiting, and is asked again", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const sql = yield* SqlClient.SqlClient
      const { objects, erased } = yield* platform
      const brain = {
        brainId: Brain.ID.create(),
        organizationId: Auth.OrganizationID.create(),
        provider: null,
        nextGeneration: 2,
      }
      yield* database.transaction((transaction) => objects.record(transaction, brain))
      yield* sql`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'the database is gone'; end $$`
      yield* sql`create trigger refuse before update or delete on brain_erase for each row execute function refuse()`
      yield* objects.erase(brain)
      expect([yield* left, erased.length]).toMatchObject([[{ brain_id: brain.brainId }], 1])
      yield* sql`drop trigger refuse on brain_erase`
      yield* pass("10 minutes")
      yield* objects.sweep
      expect([yield* left, erased.length]).toEqual([[], 2])
    }),
  )
})
