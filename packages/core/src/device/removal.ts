export * as DeviceRemoval from "./removal.js"

import { Database } from "@ren/db/database"
import { and, inArray, isNull, type SQL, sql } from "drizzle-orm"
import { Effect } from "effect"

const device = Database.Schema.device
const shared = Database.Schema.device_space

// oxlint-disable-next-line ren/no-comments -- The token stops at once and no space can use the device. The row stays, because chats show its name.
export const remove = Effect.fnUntraced(function* (transaction: Database.Transaction, where: SQL | undefined) {
  const removed = yield* transaction
    .update(device)
    .set({ removed_at: sql`now()`, token_hash: null })
    .where(and(isNull(device.removed_at), where))
    .returning({ id: device.id })
  if (removed.length === 0) return
  yield* transaction.delete(shared).where(
    inArray(
      shared.device_id,
      removed.map((row) => row.id),
    ),
  )
})

// oxlint-disable-next-line ren/no-comments -- A space keeps no computer of a person who left it: they could no longer see who runs commands there.
export const unshare = (transaction: Database.Transaction, where: SQL | undefined) =>
  transaction.delete(shared).where(where)
