export * as CompareMachines from "./compare-machines.js"

import { Effect, Schema } from "effect"
import type { SqlClient } from "effect/sql"

// oxlint-disable-next-line ren/no-comments -- The statements of the script that runs in production, one at a time, as psql sends them.
const statements = (await Bun.file(new URL("../../script/compare-machines.sql", import.meta.url)).text())
  .split(/;$/mu)
  .map((statement) => statement.trim())
  .filter((statement) => statement.length > 0)

const Difference = Schema.Struct({ in_table: Schema.String, id: Schema.String, difference: Schema.String })

export const run = Effect.fnUntraced(function* (sql: SqlClient.SqlClient) {
  const connection = yield* sql.reserve
  const results = yield* Effect.forEach(statements, (statement) =>
    connection.execute(statement, [], undefined),
  )
  return Schema.decodeUnknownSync(Schema.Array(Difference))(results.flat())
}, Effect.scoped)
