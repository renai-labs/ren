export * as Postgres from "./postgres.js"

import { PgClient } from "@effect/sql-pg"
import { Config } from "effect"

// oxlint-disable-next-line ren/no-comments -- The migrations' triggers send on this channel too: `org:<id>`, `space:<id>` or `all`.
export const brainsChannel = "ren_brains"

export const layer = PgClient.layerConfig({
  url: Config.Redacted("DATABASE_URL"),
})
