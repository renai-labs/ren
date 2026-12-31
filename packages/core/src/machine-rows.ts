export * as MachineRows from "./machine-rows.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import type { Brain } from "@ren/schema/brain"
import type { Hand } from "@ren/schema/hand"
import type { Machine } from "@ren/schema/machine"
import type { Session } from "@ren/schema/session"
import type { Space } from "@ren/schema/space"
import { and, eq, inArray, lt, ne, or, type SQL, sql } from "drizzle-orm"
import type { PgUpdateSetSource } from "drizzle-orm/pg-core"
import { EffectDrizzleQueryError } from "drizzle-orm/effect-core"
import { Cause, DateTime, Duration, Effect, Option, Schedule, Schema, Struct } from "effect"
import { SqlError } from "effect/sql"
import { MachineState } from "./machine-state.js"

const table = Database.Schema.machine

export class Contended extends Schema.TaggedError<Contended>()("MachineRows.Contended", {}) {
  override get message() {
    return "Another request is changing this hand. Try again."
  }
}

export type Values = Omit<PgUpdateSetSource<typeof table>, "id" | "kind" | "template_id" | "image_template"> &
  Pick<typeof table.$inferInsert, "image_template">

export const workloadId = (row: Pick<typeof table.$inferSelect, "id" | "old_id">) => row.old_id ?? row.id

export const isWorkload = (id: Hand.ID | Machine.ID) => or(sql`${table.old_id} = ${id}`, sql`${table.id} = ${id}`)

export const ownedByBrain = eq(table.id, Database.Schema.brain.machine_id)

export const ofBrain = Effect.fnUntraced(function* (client: Pick<Database.Transaction, "select">, brainId: Brain.ID) {
  const rows = yield* client
    .select({ brain: Database.Schema.brain, machine: table })
    .from(Database.Schema.brain)
    .innerJoin(table, ownedByBrain)
    .where(eq(Database.Schema.brain.id, brainId))
  return Option.fromNullishOr(rows.at(0))
})

export const madeFrom = (row: Pick<typeof table.$inferSelect, "kind" | "image" | "image_template" | "target">) => {
  const target = row.kind === "hand" && !row.image && !row.target?.image ? row.target : null
  return row.image_template ?? (target && Struct.omit(target, ["image"]))
}

export const lockHands = (
  transaction: Database.Transaction,
  sessionIds: ReadonlyArray<Session.ID>,
  options: { readonly noWait: boolean },
) => {
  const chats = Database.Schema.agent_session
  return transaction
    .select({ id: chats.id })
    .from(chats)
    .where(inArray(chats.id, [...sessionIds]))
    .orderBy(chats.id)
    .for("no key update", options.noWait ? { noWait: true } : {})
}

export const writeHands = <A, E>(
  database: Database.Interface,
  write: (transaction: Database.Transaction) => Effect.Effect<A, E>,
): Effect.Effect<A, Contended | Exclude<E, SqlError.SqlError | EffectDrizzleQueryError>> =>
  database.db.transaction(write).pipe(
    Effect.catchIf(
      (error): error is SqlError.SqlError | EffectDrizzleQueryError =>
        error instanceof SqlError.SqlError || error instanceof EffectDrizzleQueryError,
      (error) => {
        if (
          !(error instanceof EffectDrizzleQueryError) ||
          !(error.query.endsWith("for no key update nowait") || error.query.endsWith("for share nowait")) ||
          !Cause.isCause(error.cause)
        )
          return Effect.die(error)
        const failure = Cause.findErrorOption(error.cause)
        return Option.isSome(failure) &&
          SqlError.isSqlError(failure.value) &&
          failure.value.reason._tag === "LockTimeoutError"
          ? Effect.fail(new Contended())
          : Effect.die(error)
      },
      Effect.fail,
    ),
    Effect.retry({
      times: 8,
      schedule: Schedule.exponential("5 millis"),
      while: (error) => error instanceof Contended,
    }),
  )

export const isOf = (
  kind: Machine.Kind,
  row: { readonly organization_id: Auth.OrganizationID; readonly space_id: Space.ID },
) => and(eq(table.kind, kind), eq(table.organization_id, row.organization_id), eq(table.space_id, row.space_id))

export const lockBrain = (
  transaction: Database.Transaction,
  caller: {
    readonly brainId: Brain.ID
    readonly organizationId: Auth.OrganizationID
    readonly generation: number
  },
) => {
  const brains = Database.Schema.brain
  return transaction
    .select({ brain: brains, machine: table })
    .from(brains)
    .innerJoin(table, ownedByBrain)
    .where(
      and(
        eq(brains.id, caller.brainId),
        eq(brains.organization_id, caller.organizationId),
        eq(table.generation, caller.generation),
        ne(table.phase, "replacing"),
      ),
    )
    .for("no key update")
}

const isDeadlock = (error: unknown): boolean => {
  if (SqlError.isSqlError(error)) return error.reason._tag === "DeadlockError"
  if (!(error instanceof EffectDrizzleQueryError)) return false
  if (!Cause.isCause(error.cause)) return isDeadlock(error.cause)
  return Option.exists(Cause.findErrorOption(error.cause), isDeadlock)
}

export const transaction = <A, E>(
  database: Database.Interface,
  body: (transaction: Database.Transaction) => Effect.Effect<A, E>,
): Effect.Effect<A, Exclude<E, SqlError.SqlError | EffectDrizzleQueryError>> => {
  const written: Effect.Effect<A, E | SqlError.SqlError | EffectDrizzleQueryError> = database.db
    .transaction(body)
    .pipe(Effect.retry({ times: 8, schedule: Schedule.exponential("10 millis"), while: isDeadlock }))
  return Effect.catchIf(
    written,
    (error): error is SqlError.SqlError | EffectDrizzleQueryError =>
      error instanceof SqlError.SqlError || error instanceof EffectDrizzleQueryError,
    Effect.die,
    Effect.fail,
  )
}

export const change = <A, E>(
  database: Database.Interface,
  body: (transaction: Database.Transaction) => Effect.Effect<A, E>,
) => Effect.orDie(transaction(database, body))

export const isOverdue = (at: Date) => {
  const before = (ms: number) =>
    DateTime.toDateUtc(DateTime.subtractDuration(DateTime.makeUnsafe(at), Duration.millis(ms)))
  return or(
    lt(table.stopping_since, before(MachineState.limitsMs.stop)),
    and(
      inArray(table.phase, ["booting", "resuming", "updating", "waking", "replacing"]),
      lt(table.phase_since, before(MachineState.limitsMs.create)),
    ),
    and(eq(table.phase, "capacity"), lt(table.retry_at, before(MachineState.limitsMs.stop))),
  )
}

export const update = Effect.fnUntraced(function* (
  client: Pick<Database.Transaction, "update">,
  machineId: Machine.ID,
  values: Values,
  where?: SQL,
) {
  const updated = yield* client
    .update(table)
    .set({
      ...values,
      ...("image_template" in values && {
        template_id: sql`case when ${table.kind} = 'brain' then
          (select id from machine_template where id = ${values.image_template?.machineTemplateId ?? null})
          else ${table.template_id} end`,
      }),
      ...(values.phase &&
        !values.phase_since && {
          phase_since: sql`case when ${table.phase} = ${values.phase} then ${table.phase_since} else now() end`,
        }),
    })
    .where(and(eq(table.id, machineId), where))
    .returning({ id: table.id })
  return updated.length > 0
})
