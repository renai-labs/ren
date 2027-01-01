export * as Postgres from "./postgres.js"

import { PgClient } from "@effect/sql-pg"
import { Sync } from "@ren/schema/sync"
import { Config } from "effect"

// oxlint-disable-next-line ren/no-comments -- Migrations hard-code this name in `pg_notify`; renaming it needs a migration.
export const brainsChannel = "ren_brains"

// oxlint-disable-next-line ren/no-comments -- A migration that drops what older servers use looks for their name, "@effect/sql-pg", in `pg_stat_activity`. So each server that can work without the tables from before `machine` has this one.
export const applicationName = "ren"

export const layer = PgClient.layerConfig({
  url: Config.Redacted("DATABASE_URL"),
  applicationName: Config.succeed(applicationName),
  // oxlint-disable-next-line ren/no-comments -- The driver closes the connection when one row is larger than this, 16 MiB by default. A saved message can have the size of a whole save, and it must be readable again. Twice that leaves room for the other columns. The driver takes only the memory that a row needs.
  maxMessageSize: Config.succeed(2 * Sync.maxBodyBytes),
})
