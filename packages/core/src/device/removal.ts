export * as DeviceRemoval from "./removal.js"

import { Database } from "@ren/db/database"
import { HandToken } from "@ren/hand-api/hand-token"
import { and, inArray, isNotNull, isNull, type SQL, sql } from "drizzle-orm"
import type { Device } from "@ren/schema/device"
import type { Space } from "@ren/schema/space"
import { Effect } from "effect"

const device = Database.Schema.device
const machine = Database.Schema.machine
const brain = Database.Schema.brain
const shared = Database.Schema.device_space

// oxlint-disable-next-line ren/no-comments -- One minute longer than a hand token lives: then every token that an entry refuses has expired.
export const refusedForSeconds = HandToken.lifetimeSeconds.hand + 60

// oxlint-disable-next-line ren/no-comments -- Every brain of the space, not only those with a chat on the device now: a chat that moved away or was deleted leaves a token that still works. The time is read after the space lost the device, so Ren signed each such token before it.
const refuseBrains = (transaction: Database.Transaction, spaceId: Space.ID, ids: ReadonlyArray<Device.ID>) => {
  const now = sql`ceil(extract(epoch from clock_timestamp()))`
  const ofSpace = transaction
    .select({ id: brain.id })
    .from(brain)
    .where(sql`${brain.space_id} = ${spaceId}`)
  return transaction
    .update(machine)
    .set({
      refusals: sql`(select coalesce(jsonb_agg(entry), '[]') from (
        select entry from jsonb_array_elements(${machine.refusals}) entry
        where (entry ->> 'before')::bigint > ${now} - ${refusedForSeconds}::int and entry ->> 'brain' not in ${ofSpace}
        union all
        select jsonb_build_object('brain', refused.id, 'before', ${now}, 'confirmedAt', null) from ${ofSpace} refused
      ) entries)`,
    })
    .where(
      inArray(
        machine.id,
        transaction
          .select({ id: device.machine_id })
          .from(device)
          .where(inArray(device.id, [...ids])),
      ),
    )
}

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
  const ended = yield* transaction
    .delete(shared)
    .where(where)
    .returning({ id: shared.device_id, spaceId: shared.space_id })
  if (ended.length === 0) return
  yield* tellRelay(
    transaction,
    ended.map((row) => row.id),
  )
  yield* Effect.forEach(
    Map.groupBy(ended, (row) => row.spaceId),
    ([spaceId, rows]) =>
      refuseBrains(
        transaction,
        spaceId,
        rows.map((row) => row.id),
      ),
    { discard: true },
  )
})
