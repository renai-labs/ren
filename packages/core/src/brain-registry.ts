export * as BrainRegistry from "./brain-registry.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import type { Session } from "@ren/schema/session"
import type { Space } from "@ren/schema/space"
import { and, eq, sql } from "drizzle-orm"
import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core"
import { Context, Effect, Layer, Option } from "effect"
import { Machines } from "./machines.js"
import { Primitive } from "./primitive.js"

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- Runs in the transaction that stores the chat: until its commit, a change of the space's brain cannot switch the chats, so it never misses this one.
  readonly assign: (
    transaction: Database.Transaction,
    placement: {
      readonly organizationId: Auth.OrganizationID
      readonly spaceId: Space.ID
      readonly sessionId: Session.ID
    },
  ) => Effect.Effect<Brain.ID, Primitive.Conflict | EffectDrizzleQueryError>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/BrainRegistry") {}

const erases = Database.Schema.brain_erase

// oxlint-disable-next-line ren/no-comments -- A deleted brain with this ID can still have the messages of another space at its platform. A brain of the first generation would read them; one of the next generation makes the platform erase them first.
export const firstGeneration = (id: Brain.ID) =>
  sql`coalesce((select ${erases.next_generation} from ${erases} where ${eq(erases.brain_id, id)}), 1)`

const unavailable = "This session ID is unavailable."

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const registry = yield* Machines.Registry

    const onDemandOf = (provider: string | null) =>
      (provider ? Machines.brain(registry, provider) : registry.defaultBrain).pipe(
        Option.filter(Machines.isOnDemand),
        Option.map((found) => found.id),
      )

    return Service.of({
      assign: Effect.fn("BrainRegistry.assign")(function* (transaction, placement) {
        const space = (yield* transaction
          .select({ scope: Database.Schema.space.brain_scope, provider: Database.Schema.space.brain_provider })
          .from(Database.Schema.space)
          .where(
            and(
              eq(Database.Schema.space.id, placement.spaceId),
              eq(Database.Schema.space.organization_id, placement.organizationId),
            ),
          )
          .for("share")).at(0)
        if (!space) return yield* Effect.die(new Error(`Space ${placement.spaceId} does not exist`))
        // oxlint-disable-next-line ren/no-comments -- During a deploy, this server can lack the new provider of the space. It would give the chat a brain of the wrong scope, which stays wrong on the other servers.
        if (space.provider && Option.isNone(Machines.brain(registry, space.provider)))
          return yield* new Primitive.Conflict({
            message: "Ren is changing where the brain of this space runs. Try again in a moment.",
          })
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
        if (made.length > 0) {
          const machineId = Machine.ofBrain(id)
          yield* transaction
            .insert(machine)
            .values({
              id: machineId,
              kind: "brain",
              ...owner,
              // oxlint-disable-next-line ren/no-comments -- Named from the start, because Ren never makes a machine that would name it. An erase needs it, also when the deployment has another first provider by then.
              provider: Option.getOrNull(onDemandOf(space.provider)),
              generation: firstGeneration(id),
            })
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
              eq(machine.kind, "brain"),
              eq(machine.space_id, placement.spaceId),
              eq(machine.organization_id, placement.organizationId),
            ),
          )).at(0)
        if (!found) return yield* new Primitive.Conflict({ message: unavailable })
        return found.id
      }),
    })
  }),
)
