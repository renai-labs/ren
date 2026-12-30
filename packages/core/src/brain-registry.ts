export * as BrainRegistry from "./brain-registry.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import type { Session } from "@ren/schema/session"
import type { Space } from "@ren/schema/space"
import { and, eq, sql } from "drizzle-orm"
import { Context, Effect, Layer } from "effect"
import { Machines } from "./machines.js"
import { Primitive } from "./primitive.js"

export interface Interface {
  readonly assign: (placement: {
    readonly organizationId: Auth.OrganizationID
    readonly spaceId: Space.ID
    readonly sessionId: Session.ID
  }) => Effect.Effect<Brain.ID, Primitive.Conflict>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/BrainRegistry") {}

const unavailable = "This session ID is unavailable."

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const registry = yield* Machines.Registry

    return Service.of({
      assign: Effect.fn("BrainRegistry.assign")(function* (placement) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const space = (yield* transaction
              .select({ scope: Database.Schema.space.brain_scope, provider: Database.Schema.space.brain_provider })
              .from(Database.Schema.space)
              .where(
                and(
                  eq(Database.Schema.space.id, placement.spaceId),
                  eq(Database.Schema.space.organization_id, placement.organizationId),
                ),
              )).at(0)
            if (!space) return yield* Effect.die(new Error(`Space ${placement.spaceId} does not exist`))
            const scope = Machines.scopeOf(registry, space)
            const brain = Database.Schema.brain
            const machine = Database.Schema.machine
            const id = scope === "session" ? Brain.ofSession(placement.sessionId) : Brain.ID.create()
            const owner = { organization_id: placement.organizationId, space_id: placement.spaceId }
            const insert = transaction.insert(brain).values({ id, ...owner, scope })
            const made = yield* (
              scope === "session"
                ? insert.onConflictDoNothing({ target: brain.id })
                : insert.onConflictDoNothing({ target: brain.space_id, where: sql`${brain.scope} = 'space'` })
            ).returning({ id: brain.id })
            const owned = and(
              eq(machine.kind, "brain"),
              eq(machine.space_id, placement.spaceId),
              eq(machine.organization_id, placement.organizationId),
            )
            if (made.length > 0) {
              const machineId = Machine.ofBrain(id)
              yield* transaction
                .insert(machine)
                .values({ id: machineId, kind: "brain", ...owner })
                .pipe(Effect.catch(Primitive.uniqueConflict("machine_pkey", unavailable)))
              yield* transaction.update(brain).set({ machine_id: machineId }).where(eq(brain.id, id))
              return id
            }
            const found = (yield* transaction
              .select({ id: brain.id })
              .from(brain)
              .innerJoin(machine, eq(machine.id, brain.machine_id))
              .where(
                and(
                  eq(brain.space_id, placement.spaceId),
                  eq(brain.organization_id, placement.organizationId),
                  eq(brain.scope, scope),
                  scope === "session" ? eq(brain.id, id) : undefined,
                  owned,
                ),
              )).at(0)
            if (!found) return yield* new Primitive.Conflict({ message: unavailable })
            return found.id
          }),
        )
      }),
    })
  }),
)
