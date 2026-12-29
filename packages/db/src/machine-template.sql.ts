import type { Auth } from "@ren/schema/auth"
import { MachineTemplate } from "@ren/schema/machine-template"
import type { MachineProvider } from "@ren/schema/machine-provider"
import { Primitive } from "@ren/schema/primitive"
import { sql } from "drizzle-orm"
import { check, index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core"
import type { Schema } from "effect"
import { organization } from "./auth.sql.js"

export const machine_template = pgTable(
  "machine_template",
  {
    id: text().$type<MachineTemplate.ID>().primaryKey(),
    organization_id: text()
      .$type<Auth.OrganizationID>()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text().notNull(),
    description: text(),
    provider: text().$type<MachineProvider.ID>().notNull(),
    config: jsonb().$type<Schema.Json>().notNull(),
    sessions_per_machine: integer().notNull(),
    networking: jsonb().$type<MachineTemplate.Networking>().notNull().default({ type: "unrestricted" }),
    build_status: text().$type<MachineTemplate.BuildStatus>().notNull().default("ready"),
    image: text(),
    // oxlint-disable-next-line ren/no-comments -- The config that built `image`; a machine updates in place from the config of its image.
    image_config: jsonb().$type<Schema.Json>(),
    // oxlint-disable-next-line ren/no-comments -- The provider's system image that `image` was built on, without its dependencies.
    image_system: text(),
    build_error: text(),
    // oxlint-disable-next-line ren/no-comments -- Each saved config gets the next number; a build counts only while the template still has the config of its number.
    config_version: integer().notNull().default(0),
    // oxlint-disable-next-line ren/no-comments -- The provider's id of the build in progress, and the config_version it builds. Null when none runs.
    build_id: text(),
    build_version: integer(),
    build_epoch: integer().notNull().default(0),
    created_at: timestamp().defaultNow().notNull(),
    updated_at: timestamp().defaultNow().notNull(),
    archived_at: timestamp(),
  },
  (table) => [
    index("machine_template_organization_id_created_at_id_idx").on(table.organization_id, table.created_at, table.id),
    check(
      "machine_template_name_length_check",
      sql`char_length(${table.name}) between 1 and ${sql.raw(String(Primitive.maximumNameLength))}`,
    ),
    check(
      "machine_template_build_status_check",
      sql`${table.build_status} in ('queued', 'building', 'ready', 'failed')`,
    ),
    check(
      "machine_template_sessions_per_machine_check",
      sql`${table.sessions_per_machine} between 1 and ${sql.raw(String(MachineTemplate.maximumSessionsPerEnvironment))}`,
    ),
  ],
)
