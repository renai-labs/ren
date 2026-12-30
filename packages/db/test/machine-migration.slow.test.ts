import { expect, test } from "bun:test"
import { Effect, Latch } from "effect"
import { SqlClient } from "effect/sql"
import { Migration } from "./lib/migration.js"

// oxlint-disable-next-line ren/no-comments -- The request holds one table until the tenth try of the migration waits for it, then asks for a table that comes earlier in the migration. A migration that held that one while it waits would be in a deadlock with the request.
test("a request that crosses the tenth try of the migration ends neither of them", async () => {
  await Migration.before("machine", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const isHeld = yield* Latch.make()
      const waits = new Set<string>()
      const tenthTry = sql<{ readonly start: string }>`select waitstart::text as start from pg_locks
        where not granted and relation = 'environment'::regclass and waitstart is not null`.pipe(
        Effect.tap(Effect.forEach((row) => Effect.sync(() => waits.add(row.start)), { discard: true })),
        Effect.repeat({ until: () => waits.size === 10 }),
      )
      const request = sql.withTransaction(
        sql`lock table environment in row exclusive mode`.pipe(
          Effect.andThen(isHeld.open),
          Effect.andThen(tenthTry),
          Effect.andThen(sql`lock table agent_session in row exclusive mode`),
        ),
      )
      yield* Effect.all([request, isHeld.await.pipe(Effect.andThen(run))], { concurrency: 2 })
      expect(yield* sql`select to_regclass('machine') is not null as migrated`).toEqual([{ migrated: true }])
    }),
  )
}, 40_000)
