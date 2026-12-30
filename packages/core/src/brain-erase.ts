export * as BrainErase from "./brain-erase.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import type { Brain } from "@ren/schema/brain"
import { and, asc, countDistinct, count, eq, inArray, lte, min, sql } from "drizzle-orm"
import { Clock, DateTime, Duration, Effect, Option } from "effect"
import { MachineProvider } from "./machine-provider.js"
import { Machines } from "./machines.js"

const table = Database.Schema.brain_erase

type Row = typeof table.$inferSelect

// oxlint-disable-next-line ren/no-comments -- An organization can have thousands of brains, so a round takes a few at a time, and stops when the platform answers none of them.
const batch = 64

const atOnce = 8

const firstTry = Duration.minutes(5)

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

  const lifeOf = (provider: string | null) =>
    (provider ? Machines.brain(registry, provider) : registry.defaultBrain).pipe(
      Option.flatMap((found) => (found.life._tag === "OnDemand" ? Option.some(found.life) : Option.none())),
    )

  // oxlint-disable-next-line ren/no-comments -- A later generation can have been recorded during the call, and is not erased yet.
  const forget = (row: Pick<Row, "brain_id" | "next_generation">) =>
    database.db
      .delete(table)
      .where(and(eq(table.brain_id, row.brain_id), lte(table.next_generation, row.next_generation)))
      .pipe(Effect.orDie, Effect.asVoid)

  const erase = Effect.fn("BrainErase.erase")(function* (
    row: Pick<Row, "brain_id" | "organization_id" | "provider" | "next_generation">,
  ) {
    // oxlint-disable-next-line ren/no-comments -- A brain that names no provider never ran on Cloudflare if the deployment's first provider makes machines: nothing of it is left at a platform.
    if (!row.provider && Option.exists(registry.defaultBrain, (first) => !Machines.isOnDemand(first))) {
      yield* forget(row)
      return
    }
    const life = lifeOf(row.provider)
    if (Option.isNone(life))
      return yield* new MachineProvider.Failed({
        message: `Brain ${row.brain_id} was not erased: this Ren has no ${row.provider ?? "default"} provider that can do it`,
      })
    yield* life.value.erase(
      { brainId: row.brain_id, organizationId: row.organization_id },
      { nextGeneration: row.next_generation },
    )
    yield* forget(row)
  })

  // oxlint-disable-next-line ren/no-comments -- The next try is set before the call, so a server that dies during it only delays the brain, and two servers do not take the same one.
  const claim = Effect.gen(function* () {
    const at = DateTime.toDateUtc(yield* DateTime.now)
    return yield* database.db
      .update(table)
      .set({
        attempts: sql`${table.attempts} + 1`,
        next_try_at: sql`${at.toISOString()}::timestamp + least(5 * power(2, least(${table.attempts}, 5)), 60) * interval '1 minute'`,
      })
      .where(
        inArray(
          table.brain_id,
          database.db
            .select({ id: table.brain_id })
            .from(table)
            .where(lte(table.next_try_at, at))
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
      const nextTry = DateTime.toDateUtc(DateTime.addDuration(yield* DateTime.now, firstTry))
      yield* transaction
        .insert(table)
        .values({
          brain_id: brain.brainId,
          organization_id: brain.organizationId,
          provider,
          next_generation: brain.nextGeneration,
          next_try_at: nextTry,
        })
        .onConflictDoUpdate({
          target: table.brain_id,
          set: { provider, next_generation: brain.nextGeneration, next_try_at: nextTry },
        })
    }),
    sweep: sweepFrom(false).pipe(Effect.withSpan("BrainErase.sweep")),
  }
})
