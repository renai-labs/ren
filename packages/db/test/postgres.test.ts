import { expect, test } from "bun:test"
import { Sync } from "@ren/schema/sync"
import { Config, ConfigProvider, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { Postgres } from "../src/postgres.js"

test("a message of the largest size that a save takes can be read again", async () => {
  const url = await Effect.runPromise(
    Config.String("DATABASE_URL").pipe(Config.withDefault("postgres://ren:ren@localhost:54320/ren")),
  )
  const rows = await Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return yield* sql<{ readonly data: string }>`select repeat('a', ${Sync.maxBodyBytes}::int) as data`
  }).pipe(
    Effect.provide(
      Postgres.layer.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ DATABASE_URL: url })))),
    ),
    Effect.runPromise,
  )
  expect(rows.at(0)?.data.length).toBe(Sync.maxBodyBytes)
})
