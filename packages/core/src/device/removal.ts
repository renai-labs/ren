export * as DeviceRemoval from "./removal.js"

import { Database } from "@ren/db/database"
import { and, inArray, isNotNull, isNull, type SQL, sql } from "drizzle-orm"
import type { Device } from "@ren/schema/device"
import { Effect } from "effect"

const device = Database.Schema.device
const shared = Database.Schema.device_space

// oxlint-disable-next-line ren/no-comments -- Saved with the removal, so the relay hears of it also when this server stops now. A device that never connected has no line. Whole milliseconds, because JavaScript compares this time later.
const tellRelay = (transaction: Database.Transaction, ids: ReadonlyArray<Device.ID>) =>
  transaction
    .update(device)
    .set({ relay_behind_since: sql`date_trunc('milliseconds', clock_timestamp())` })
    .where(and(inArray(device.id, [...new Set(ids)]), isNotNull(device.executor_version)))

// oxlint-disable-next-line ren/no-comments -- The token stops at once and no space can use the device. The row stays, because chats show its name.
export const remove = Effect.fnUntraced(function* (transaction: Database.Transaction, where: SQL | undefined) {
  const removed = yield* transaction
    .update(device)
    .set({ removed_at: sql`now()`, token_hash: null })
    .where(and(isNull(device.removed_at), where))
    .returning({ id: device.id })
  if (removed.length === 0) return
  const ids = removed.map((row) => row.id)
  yield* transaction.delete(shared).where(inArray(shared.device_id, ids))
  yield* tellRelay(transaction, ids)
})

// oxlint-disable-next-line ren/no-comments -- A space keeps no computer of a person who left it: they could no longer see who runs commands there.
export const unshare = Effect.fnUntraced(function* (transaction: Database.Transaction, where: SQL | undefined) {
  const ended = yield* transaction.delete(shared).where(where).returning({ id: shared.device_id })
  if (ended.length === 0) return
  yield* tellRelay(
    transaction,
    ended.map((row) => row.id),
  )
})
