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

// oxlint-disable-next-line ren/no-comments -- What names the machine outside this table: its provider's labels, its egress login and its token. A machine from before the table keeps its old id there until Ren replaces it: the write that raises its generation clears old_id.
export const workloadId = (row: Pick<typeof table.$inferSelect, "id" | "old_id">) => row.old_id ?? row.id

export const isWorkload = (id: Hand.ID | Machine.ID) => or(sql`${table.old_id} = ${id}`, sql`${table.id} = ${id}`)

// oxlint-disable-next-line ren/no-comments -- The template config that a machine runs. A hand from before `image_template`, of a provider that builds no image, has it only in its target.
export const madeFrom = (row: Pick<typeof table.$inferSelect, "kind" | "image" | "image_template" | "target">) => {
  const target = row.kind === "hand" && !row.image && !row.target?.image ? row.target : null
  return row.image_template ?? (target && Struct.omit(target, ["image"]))
}

// oxlint-disable-next-line ren/no-comments -- The chat survives an unbind. An assignment locks its chat and then the template, so a transaction that holds the template or another chat must not wait here: it uses `noWait` inside writeHands.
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

// oxlint-disable-next-line ren/no-comments -- NOWAIT on chats or a template can fail with 55P03. Release every lock before retrying the transaction.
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

// oxlint-disable-next-line ren/no-comments -- The machine that this row was read for. A brain's machine gets its ID from its chat, so after a row is deleted, another space can make one with the same ID.
export const isOf = (
  kind: Machine.Kind,
  row: { readonly organization_id: Auth.OrganizationID; readonly space_id: Space.ID },
) => and(eq(table.kind, kind), eq(table.organization_id, row.organization_id), eq(table.space_id, row.space_id))

// oxlint-disable-next-line ren/no-comments -- The brain and its machine, locked in the order of every write of a machine, while the machine is still the one that called. None: Ren retired it after it checked the brain's token, so what it reports is not about the machine that the brain has now.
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
    .innerJoin(table, eq(table.id, brains.machine_id))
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

// oxlint-disable-next-line ren/no-comments -- Requests lock the chats, the hands, the template and the machine in their own orders: a delete of a machine also writes the hands that point at it. Postgres then ends one of them with a deadlock, and that one runs again.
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

// oxlint-disable-next-line ren/no-comments -- Whether a machine is on its way for longer than any step takes. Its run can be lost, so it starts again. A machine in `creating` may never have had work, so it does not count.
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

// oxlint-disable-next-line ren/no-comments -- True when the machine exists and `where` holds.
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
      // oxlint-disable-next-line ren/no-comments -- A hand keeps its assigned template even when the provider builds no image. A brain follows the image it actually runs.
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
