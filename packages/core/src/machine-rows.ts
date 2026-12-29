export * as MachineRows from "./machine-rows.js"

import { Database } from "@ren/db/database"
import type { Hand } from "@ren/schema/hand"
import type { Machine } from "@ren/schema/machine"
import type { Session } from "@ren/schema/session"
import { and, eq, or, type SQL, sql } from "drizzle-orm"
import type { PgUpdateSetSource } from "drizzle-orm/pg-core"
import { Effect } from "effect"

const table = Database.Schema.machine

export type Values = Omit<PgUpdateSetSource<typeof table>, "id" | "kind" | "old_id" | "phase_since">

// oxlint-disable-next-line ren/no-comments -- What names the machine outside this table: its provider's labels, its egress login and its token. A machine from before the table keeps its old id there until Ren replaces it.
export const workloadId = (row: Pick<typeof table.$inferSelect, "id" | "old_id">) => row.old_id ?? row.id

export const isWorkload = (id: Hand.ID | Machine.ID) => or(sql`${table.old_id} = ${id}`, sql`${table.id} = ${id}`)

// oxlint-disable-next-line ren/no-comments -- Every write of a machine that exists takes this lock first. A server from before the machine table writes the old row and then this one; without the lock, the two servers deadlock.
export const lock = (transaction: Database.Transaction, machineId: Machine.ID) =>
  transaction.execute(sql`select ren_lock_machine(${machineId})`)

// oxlint-disable-next-line ren/no-comments -- The same for the hands of chats, before a write of session_hand.
export const lockHands = (transaction: Database.Transaction, sessionIds: ReadonlyArray<Session.ID>) =>
  transaction.execute(sql`select ren_lock_session_hands(${sql.param([...sessionIds])}::text[])`)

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
      ...(values.phase && {
        phase_since: sql`case when ${table.phase} = ${values.phase} then ${table.phase_since} else now() end`,
      }),
    })
    .where(and(eq(table.id, machineId), where))
    .returning({ id: table.id })
  return updated.length > 0
})
