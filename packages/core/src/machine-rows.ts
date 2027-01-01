export * as MachineRows from "./machine-rows.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import type { Hand } from "@ren/schema/hand"
import type { Machine } from "@ren/schema/machine"
import type { Session } from "@ren/schema/session"
import type { Space } from "@ren/schema/space"
import { and, eq, or, type SQL, sql } from "drizzle-orm"
import type { PgUpdateSetSource } from "drizzle-orm/pg-core"
import { EffectDrizzleQueryError } from "drizzle-orm/effect-core"
import { Cause, Effect, Option, Schedule, Schema } from "effect"
import { SqlError } from "effect/sql"

const table = Database.Schema.machine

export class Contended extends Schema.TaggedError<Contended>()("MachineRows.Contended", {}) {
  override get message() {
    return "Another request is changing this hand. Try again."
  }
}

export type Values = Omit<
  PgUpdateSetSource<typeof table>,
  "id" | "kind" | "old_id" | "phase_since" | "template_id" | "image_template"
> &
  Pick<typeof table.$inferInsert, "image_template">

// oxlint-disable-next-line ren/no-comments -- What names the machine outside this table: its provider's labels, its egress login and its token. A machine from before the table keeps its old id there until Ren replaces it.
export const workloadId = (row: Pick<typeof table.$inferSelect, "id" | "old_id">) => row.old_id ?? row.id

export const isWorkload = (id: Hand.ID | Machine.ID) => or(sql`${table.old_id} = ${id}`, sql`${table.id} = ${id}`)

// oxlint-disable-next-line ren/no-comments -- Every write of a machine that exists takes this lock first. A server from before the machine table writes the old row and then this one; without the lock, the two servers deadlock.
export const lock = (transaction: Database.Transaction, machineId: Machine.ID) =>
  transaction.execute(sql`select ren_lock_machine(${machineId})`)

// oxlint-disable-next-line ren/no-comments -- The same for the hands of chats, before a write of session_hand. An assignment locks its chat and then the template, so a transaction that holds the template or another chat must not wait here: it uses `noWait` inside writeHands.
export const lockHands = (
  transaction: Database.Transaction,
  sessionIds: ReadonlyArray<Session.ID>,
  options: { readonly noWait: boolean },
) => transaction.execute(sql`select ren_lock_session_hands(${sql.param([...sessionIds])}::text[], ${options.noWait})`)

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
          !(error.query.includes("ren_lock_session_hands(") || error.query.endsWith("for share nowait")) ||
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

// oxlint-disable-next-line ren/no-comments -- True when the machine exists and `where` holds.
export const update = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  machineId: Machine.ID,
  values: Values,
  where?: SQL,
) {
  yield* lock(transaction, machineId)
  const updated = yield* transaction
    .update(table)
    .set({
      ...values,
      // oxlint-disable-next-line ren/no-comments -- A hand keeps its assigned template even when the provider builds no image. A brain follows the image it actually runs.
      ...("image_template" in values && {
        template_id: sql`case when ${table.kind} = 'brain' then
          (select id from machine_template where id = ${values.image_template?.machineTemplateId ?? null})
          else ${table.template_id} end`,
      }),
      ...(values.phase && {
        phase_since: sql`case when ${table.phase} = ${values.phase} then ${table.phase_since} else now() end`,
      }),
    })
    .where(and(eq(table.id, machineId), where))
    .returning({ id: table.id })
  return updated.length > 0
})
