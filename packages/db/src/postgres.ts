export * as Postgres from "./postgres.js"

import { PgClient } from "@effect/sql-pg"
import { Sync } from "@ren/schema/sync"
import { Config } from "effect"

// oxlint-disable-next-line ren/no-comments -- Migrations hard-code this name in `pg_notify`; renaming it needs a migration.
export const brainsChannel = "ren_brains"

export const applicationName = "ren"

export const layer = PgClient.layerConfig({
  url: Config.Redacted("DATABASE_URL"),
  applicationName: Config.succeed(applicationName),
  maxMessageSize: Config.succeed(2 * Sync.maxBodyBytes),
})
