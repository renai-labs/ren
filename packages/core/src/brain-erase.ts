export * as BrainErase from "./brain-erase.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import type { Brain } from "@ren/schema/brain"
import { and, asc, countDistinct, count, eq, inArray, lte, min, sql } from "drizzle-orm"
import { Clock, Duration, Effect, Option } from "effect"
import { MachineProvider } from "./machine-provider.js"
import { Machines } from "./machines.js"

const table = Database.Schema.brain_erase

type Row = typeof table.$inferSelect

// oxlint-disable-next-line ren/no-comments -- An organization can have thousands of brains, so a round takes a few at a time, and stops when the platform answers none of them.
const batch = 64

const atOnce = 8

// oxlint-disable-next-line ren/no-comments -- A row whose erase the platform confirmed is never due again. It stays, because the object keeps its number too: another brain with this ID must start at the next one.
export const isWaiting = sql<boolean>`isfinite(${table.next_try_at})`

// oxlint-disable-next-line ren/no-comments -- The trigger that adds a deleted brain has no other clock. With the time of this server, a database that is some milliseconds ahead would make a brain wait for the next sweep.
const databaseTime = sql`(clock_timestamp() at time zone 'utc')`

const firstTry = sql`${databaseTime} + interval '5 minutes'`

export interface Retired {
  readonly brainId: Brain.ID
  readonly organizationId: Auth.OrganizationID
  readonly provider: string | null
  readonly nextGeneration: number
}

// oxlint-disable-next-line ren/no-comments -- The messages of a brain stay at its platform until the platform confirms that it erased them. What the erase needs is kept until then, so a crash, an outage or a deleted organization loses none.
export const make = Effect.gen(function* () {
  const database = yield* Database.Service
  const registry = yield* Machines.Registry

  // oxlint-disable-next-line ren/no-comments -- An older Ren named no provider for a brain on a platform. The first provider of the deployment can be another one by now, so such a brain is erased at the platform. It answers also when it never had the brain.
  const lifeOf = (provider: string | null) =>
    Option.fromUndefinedOr(
      Machines.brains(registry)
        .flatMap((found) =>
          found.life._tag === "OnDemand" && (!provider || found.id === provider) ? [found.life] : [],
        )
        .at(0),
    )

  // oxlint-disable-next-line ren/no-comments -- A later generation can have been recorded during the call, and is not erased yet. When this write fails, the brain stays due: the next try erases it again, which changes nothing.
  const finish = (row: Pick<Row, "brain_id" | "next_generation">) =>
    database.db
      .update(table)
      .set({ next_try_at: sql`'infinity'`, attempts: 0 })
      .where(and(eq(table.brain_id, row.brain_id), lte(table.next_generation, row.next_generation)))
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning(`Brain ${row.brain_id} was erased, but Ren could not write it down. It tries again`, error),
        ),
        Effect.asVoid,
      )

  const erase = Effect.fn("BrainErase.erase")(function* (
    row: Pick<Row, "brain_id" | "organization_id" | "provider" | "next_generation">,
  ) {
    const life = lifeOf(row.provider)
    if (Option.isNone(life))
      return yield* new MachineProvider.Failed({
        message: `Brain ${row.brain_id} was not erased: this Ren has no ${row.provider ?? "default"} provider that can do it`,
      })
    yield* life.value.erase(
      { brainId: row.brain_id, organizationId: row.organization_id },
      { nextGeneration: row.next_generation },
    )
    yield* finish(row)
  })

  // oxlint-disable-next-line ren/no-comments -- The next try is set before the call, so a server that dies during it only delays the brain, and two servers do not take the same one.
  const claim = Effect.gen(function* () {
    return yield* database.db
      .update(table)
      .set({
        attempts: sql`${table.attempts} + 1`,
        next_try_at: sql`${databaseTime} + least(5 * power(2, least(${table.attempts}, 5)), 60) * interval '1 minute'`,
      })
      .where(
        inArray(
          table.brain_id,
          database.db
            .select({ id: table.brain_id })
            .from(table)
            .where(lte(table.next_try_at, databaseTime))
            .orderBy(asc(table.next_try_at))
            .limit(batch)
            .for("update", { skipLocked: true }),
        ),
      )
      .returning()
      .pipe(Effect.orDie)
  })

  const logLeft = Effect.gen(function* () {
    const left = (yield* database.db
      .select({ brains: count(), organizations: countDistinct(table.organization_id), since: min(table.created_at) })
      .from(table)
      .where(isWaiting)
      .pipe(Effect.orDie)).at(0)
    if (!left?.since) return
    const message = `The platform still holds the messages of ${left.brains} deleted or stopped brains of ${left.organizations} organizations, the oldest since ${left.since.toISOString()}. Ren tries again`
    const age = (yield* Clock.currentTimeMillis) - left.since.getTime()
    yield* age > Duration.toMillis(Duration.days(1)) ? Effect.logError(message) : Effect.logWarning(message)
  })

  const round = Effect.gen(function* () {
    const rows = yield* claim
    const erased = yield* Effect.forEach(
      rows,
      (row) =>
        erase(row).pipe(
          Effect.as(true),
          Effect.catch((error) => Effect.logInfo(error.message).pipe(Effect.as(false))),
        ),
      { concurrency: atOnce },
    )
    const done = erased.filter(Boolean).length
    return { hasMore: rows.length === batch && done > 0, hasFailed: done < rows.length }
  })

  const sweepFrom = (hadFailure: boolean): Effect.Effect<void> =>
    Effect.flatMap(round, (found) => {
      const hasFailed = hadFailure || found.hasFailed
      if (found.hasMore) return sweepFrom(hasFailed)
      return hasFailed ? logLeft : Effect.void
    })

  return {
    erase: (brain: Retired) =>
      erase({
        brain_id: brain.brainId,
        organization_id: brain.organizationId,
        provider: brain.provider,
        next_generation: brain.nextGeneration,
      }),
    // oxlint-disable-next-line ren/no-comments -- In the transaction that ends the generation. The caller erases right after it, so the first try of the sweep waits.
    record: Effect.fnUntraced(function* (transaction: Database.Transaction, brain: Retired) {
      // oxlint-disable-next-line ren/no-comments -- The default can be another provider by the time of the erase.
      const provider = brain.provider ?? Option.getOrNull(Option.map(registry.defaultBrain, (found) => found.id))
      yield* transaction
        .insert(table)
        .values({
          brain_id: brain.brainId,
          organization_id: brain.organizationId,
          provider,
          next_generation: brain.nextGeneration,
          next_try_at: firstTry,
        })
        .onConflictDoUpdate({
          target: table.brain_id,
          set: {
            provider,
            organization_id: brain.organizationId,
            next_generation: brain.nextGeneration,
            next_try_at: firstTry,
            created_at: sql`case when ${isWaiting} then ${table.created_at} else excluded.created_at end`,
          },
        })
    }),
    sweep: sweepFrom(false).pipe(Effect.withSpan("BrainErase.sweep")),
  }
})
