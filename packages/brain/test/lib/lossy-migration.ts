export * as LossyMigration from "./lossy-migration.js"

import { Effect, Schedule, Schema } from "effect"
import { Harness } from "../../src/harness/harness.js"
import { Sync } from "../../src/sync.js"

const Count = Schema.Struct({ count: Schema.Int })

const Created = Schema.Struct({ sql: Schema.String })

// oxlint-disable-next-line ren/no-comments -- What a migration of OpenCode does that rebuilds a table while OpenCode opens. A Durable Object deletes the rows that refer to the old table.
export const run = Effect.fnUntraced(function* (storage: DurableObjectStorage, table: string) {
  const harness = yield* Harness.Service
  const sync = yield* Sync.Service
  const parts = Effect.sync(
    () => Schema.decodeUnknownSync(Count)(storage.sql.exec("select count(*) as count from session_part").one()).count,
  )
  yield* harness.close.pipe(
    Effect.andThen(harness.state),
    Effect.repeat({ until: (state) => !state.isOpen, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("10 seconds"),
  )
  yield* sync.beforeMigration
  const before = yield* parts
  yield* Effect.sync(() =>
    storage.transactionSync(() => {
      const created = Schema.decodeUnknownSync(Created)(
        storage.sql.exec("select sql from sqlite_master where name = ?", table).one(),
      )
      storage.sql.exec("pragma defer_foreign_keys = on")
      storage.sql.exec(created.sql.replace(table, `new_${table}`))
      storage.sql.exec(`insert into new_${table} select * from ${table}`)
      storage.sql.exec(`drop table ${table}`)
      storage.sql.exec(`alter table new_${table} rename to ${table}`)
      if (table === "session_message") storage.sql.exec("alter table session_part drop column call_id")
    }),
  )
  const after = yield* parts
  yield* Effect.scoped(harness.get)
  return { before, after }
})
