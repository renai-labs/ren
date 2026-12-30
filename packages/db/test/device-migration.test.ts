import { expect, test } from "bun:test"
import { Effect, Latch } from "effect"
import { SqlClient } from "effect/sql"
import { Migration } from "./lib/migration.js"

test("a save that holds a space can still read its brain's machine while the device tables are added", async () => {
  await Migration.before("device", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`insert into organization (id, name, slug, created_at) values ('org_a', 'A', 'a', now())`
      yield* sql`insert into space (id, organization_id, name, slug) values ('spc_a', 'org_a', 'Team', 'team')`
      yield* sql`insert into machine (id, kind, organization_id, space_id) values ('mch_a', 'brain', 'org_a', 'spc_a')`
      const saving = yield* Latch.make()
      const writing = yield* Latch.make()
      const save = sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`update space set name = 'Renamed' where id = 'spc_a'`
          yield* saving.open
          yield* writing.await
          return yield* sql`select id from machine where space_id = 'spc_a'`
        }),
      )
      const observer = saving.await.pipe(
        Effect.andThen(
          sql<{ waiting: string }>`select wait_event as waiting from pg_stat_activity where datname = current_database()
          and pid <> pg_backend_pid() and state = 'active' and (wait_event = 'PgSleep' or wait_event_type = 'Lock')`.pipe(
            Effect.repeat({ until: (rows) => rows.length > 0 }),
          ),
        ),
        Effect.ensuring(writing.open),
      )
      const result = yield* Effect.all([save, saving.await.pipe(Effect.andThen(run)), observer], { concurrency: 3 })
      expect(result[0]).toEqual([{ id: "mch_a" }])
      expect(result[2]).toEqual([{ waiting: "PgSleep" }])
      expect(yield* sql`select name from space where id = 'spc_a'`).toEqual([{ name: "Renamed" }])
      expect(yield* sql`select id from device`).toEqual([])
    }),
  )
}, 20_000)
