import type { Auth } from "@ren/schema/auth"
import type { MachineTemplate } from "@ren/schema/machine-template"
import type { MachineProvider } from "@ren/schema/machine-provider"
import { integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core"
import type { Schema } from "effect"

// oxlint-disable-next-line ren/no-comments -- The view that gives machine_template its old name, for the code that still uses it. Postgres writes through it. It is a table here because Drizzle writes only to tables, and outside of the *.sql.ts files because it has no migration of its own.
export const environment_template = pgTable("environment_template", {
  id: text().$type<MachineTemplate.ID>().primaryKey(),
  organization_id: text().$type<Auth.OrganizationID>().notNull(),
  name: text().notNull(),
  description: text(),
  provider: text().$type<MachineProvider.ID>().notNull(),
  config: jsonb().$type<Schema.Json>().notNull(),
  sessions_per_environment: integer().notNull(),
  networking: jsonb().$type<MachineTemplate.Networking>().notNull().default({ type: "unrestricted" }),
  build_status: text().$type<MachineTemplate.BuildStatus>().notNull().default("ready"),
  image: text(),
  image_config: jsonb().$type<Schema.Json>(),
  image_system: text(),
  build_error: text(),
  config_version: integer().notNull().default(0),
  build_id: text(),
  build_version: integer(),
  build_epoch: integer().notNull().default(0),
  created_at: timestamp().defaultNow().notNull(),
  updated_at: timestamp().defaultNow().notNull(),
  archived_at: timestamp(),
})
