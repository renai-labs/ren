export * as Postgres from "./postgres.js"

import { PgClient } from "@effect/sql-pg"
import { Config } from "effect"

// oxlint-disable-next-line ren/no-comments -- Migrations hard-code this name in `pg_notify`; renaming it needs a migration.
export const brainsChannel = "ren_brains"

// oxlint-disable-next-line ren/no-comments -- A migration that drops what older servers use looks for their name, "@effect/sql-pg", in `pg_stat_activity`. So each server that can work without the tables from before `machine` has this one.
export const applicationName = "ren"

export const layer = PgClient.layerConfig({
  url: Config.Redacted("DATABASE_URL"),
  applicationName: Config.succeed(applicationName),
})
