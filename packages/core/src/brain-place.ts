export * as BrainPlace from "./brain-place.js"

import { Database } from "@ren/db/database"
import type { Brain } from "@ren/schema/brain"
import { and, eq, exists, inArray, isNotNull, isNull, not, or, sql } from "drizzle-orm"
import { Effect, Option } from "effect"
import { Machines } from "./machines.js"

const brains = Database.Schema.brain
const machines = Database.Schema.machine
const spaces = Database.Schema.space
const chats = Database.Schema.agent_session

type Registry = Pick<Machines.Providers, "providers" | "defaultBrain">

// oxlint-disable-next-line ren/no-comments -- The platforms of this deployment that start brains themselves.
export const onDemandIds = (registry: Registry) =>
  Machines.brains(registry)
    .filter(Machines.isOnDemand)
    .map((provider) => provider.id)

// oxlint-disable-next-line ren/no-comments -- Where a brain runs: on the provider of its machine while it has one, else on the one of its space, else on the first of the deployment. A platform that starts brains itself gives no machine, so a brain that names one stays there: only a change of its space moves it.
export const providerOf = (
  row: { readonly binding: unknown; readonly provider: string | null; readonly spaceProvider: string | null },
  registry: Registry,
) =>
  (row.binding || onDemandIds(registry).some((id) => id === row.provider) ? row.provider : null) ??
  row.spaceProvider ??
  Option.getOrNull(Option.map(registry.defaultBrain, (found) => found.id))

// oxlint-disable-next-line ren/no-comments -- The brains whose platform starts them, for a query that reads their machines. The same rule as providerOf.
export const isOnDemand = (registry: Registry) => {
  const ids = onDemandIds(registry)
  const first = Option.getOrNull(Option.map(registry.defaultBrain, (found) => found.id))
  return ids.length === 0
    ? sql`false`
    : sql`(${isNull(machines.binding)} and (coalesce(${inArray(machines.provider, ids)}, false) or ${inArray(sql`coalesce((select ${spaces.brain_provider} from ${spaces} where ${eq(spaces.id, machines.space_id)}), ${first})`, ids)}))`
}

export const find = Effect.fnUntraced(function* (registry: Registry, brainId: Brain.ID) {
  const database = yield* Database.Service
  const row = (yield* database.db
    .select({ binding: machines.binding, provider: machines.provider, spaceProvider: spaces.brain_provider })
    .from(brains)
    .innerJoin(machines, eq(machines.id, brains.machine_id))
    .innerJoin(spaces, eq(spaces.id, brains.space_id))
    .where(eq(brains.id, brainId))
    .pipe(Effect.orDie)).at(0)
  if (!row) return yield* Effect.die(new Error(`Brain ${brainId} does not exist`))
  return Option.flatMap(Option.fromNullishOr(providerOf(row, registry)), (id) => Machines.brain(registry, id))
})

// oxlint-disable-next-line ren/no-comments -- Runs at each start of Ren, before anything reaches a brain. A space that names no provider follows the deployment's first one. When that changes between machines and a platform that starts brains itself, a space with chats names the provider that it had: only a change of the space stops the old brains, keeps the turns and erases what the old platform holds.
export const settle = Effect.gen(function* () {
  const database = yield* Database.Service
  const registry = yield* Machines.Registry
  const first = Option.getOrNull(registry.defaultBrain)
  const platform = onDemandIds(registry).at(0)
  if (!first || !platform) return
  // oxlint-disable-next-line ren/no-comments -- An older Ren did not name the platform of a brain. A brain that had a machine kept its image or its code. Where the deployment's first provider makes machines now, a brain counts as one of the platform if its chat started and no machine was ever active for it: each start on a machine sets `last_active_at`.
  yield* database.db
    .update(machines)
    .set({ provider: platform })
    .where(
      and(
        eq(machines.kind, "brain"),
        isNull(machines.provider),
        isNull(machines.image),
        isNull(machines.bundles),
        or(
          isOnDemand(registry),
          and(
            isNull(machines.binding),
            isNull(machines.last_active_at),
            exists(
              database.db
                .select({ id: chats.id })
                .from(chats)
                .innerJoin(brains, eq(brains.id, chats.brain_id))
                .where(and(eq(brains.machine_id, machines.id), isNotNull(chats.started_at))),
            ),
          ),
        ),
      ),
    )
    .pipe(Effect.orDie)
  const others = Machines.brains(registry)
    .filter((provider) => Machines.isOnDemand(provider) !== Machines.isOnDemand(first))
    .map((provider) => provider.id)
  const other = others.at(0)
  if (!other) return
  // oxlint-disable-next-line ren/no-comments -- A brain whose machine was destroyed names no provider until its next one.
  const had = database.db
    .select({ provider: sql`coalesce(${machines.provider}, ${other})` })
    .from(brains)
    .innerJoin(machines, eq(machines.id, brains.machine_id))
    .innerJoin(chats, eq(chats.brain_id, brains.id))
    .where(
      and(
        eq(brains.space_id, spaces.id),
        or(inArray(machines.provider, others), Machines.isOnDemand(first) ? isNull(machines.provider) : undefined),
      ),
    )
    .limit(1)
  // oxlint-disable-next-line ren/no-comments -- A machine that a brain has would be replaced at its next wake if its space named a platform, and its files would go. The chats of the platform stay there without it, because their brains name it.
  const bound = database.db
    .select({ id: machines.id })
    .from(machines)
    .where(and(eq(machines.space_id, spaces.id), eq(machines.kind, "brain"), isNotNull(machines.binding)))
  yield* database.db
    .update(spaces)
    .set({ brain_provider: sql`(${had})` })
    .where(and(isNull(spaces.brain_provider), exists(had), Machines.isOnDemand(first) ? undefined : not(exists(bound))))
    .pipe(Effect.orDie)
}).pipe(Effect.withSpan("BrainPlace.settle"))
