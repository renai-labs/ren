import type { Auth } from "@ren/schema/auth"
import type { Brain } from "@ren/schema/brain"
import type { Bundle } from "@ren/schema/bundle"
import type { Hand } from "@ren/schema/hand"
import type { Machine } from "@ren/schema/machine"
import type { MachineTemplate } from "@ren/schema/machine-template"
import type { Space } from "@ren/schema/space"
import { sql } from "drizzle-orm"
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core"
import type { Schema } from "effect"
import { organization } from "./auth.sql.js"
import { machine_template } from "./machine-template.sql.js"
import { space } from "./space.sql.js"

// oxlint-disable-next-line ren/no-comments -- Every computer that Ren tracks.
export const machine = pgTable(
  "machine",
  {
    id: text().$type<Machine.ID>().primaryKey(),
    kind: text().$type<Machine.Kind>().notNull(),
    provider: text(),
    organization_id: text()
      .$type<Auth.OrganizationID>()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    space_id: text()
      .$type<Space.ID>()
      .references(() => space.id, { onDelete: "cascade" }),
    template_id: text()
      .$type<MachineTemplate.ID>()
      .references(() => machine_template.id, { onDelete: "cascade" }),
    // oxlint-disable-next-line ren/no-comments -- The env_ id of a machine from before this table. While it is set, everything outside this table uses it: the hand token, the egress login, the labels at the provider and the variables on the machine.
    old_id: text().$type<Hand.ID>(),
    phase: text().$type<Machine.Phase>().notNull().default("creating"),
    phase_since: timestamp().defaultNow().notNull(),
    attempt: integer().notNull().default(0),
    generation: integer().notNull().default(1),
    run_epoch: integer().notNull().default(0),
    binding: jsonb().$type<Schema.Json>(),
    url: text(),
    image: text(),
    image_template: jsonb().$type<Pick<Machine.Version, "machineTemplateId" | "config" | "system">>(),
    target: jsonb().$type<Machine.Version>(),
    bundles: jsonb().$type<Readonly<Partial<Record<Bundle.Kind, string>>>>(),
    egress: boolean().notNull().default(false),
    network_hosts: jsonb().$type<ReadonlyArray<string>>(),
    stopping: text().$type<"shutdown" | "move" | "replace">(),
    stopping_since: timestamp(),
    keeps_work: boolean().notNull().default(false),
    retired_at: timestamp(),
    refusals: jsonb()
      .$type<
        ReadonlyArray<{
          readonly brain: Brain.ID
          readonly before: number
          readonly confirmedAt: number | null
        }>
      >()
      .notNull()
      .default([]),
    // oxlint-disable-next-line ren/no-comments -- The machine of the generation before, while the unpushed work of its chats moves to this one.
    previous: jsonb().$type<Machine.Previous>(),
    // oxlint-disable-next-line ren/no-comments -- Earlier machines that keep the work that could not move, each until its own date.
    kept: jsonb().$type<ReadonlyArray<Machine.Previous>>().notNull().default([]),
    keep_alive_until: timestamp(),
    last_active_at: timestamp(),
    last_progress_at: timestamp(),
    unanswered_since: timestamp(),
    offline_since: timestamp(),
    failures: integer().notNull().default(0),
    failure: text(),
    retry_at: timestamp(),
    retries: integer().notNull().default(0),
    lost_at: timestamp(),
    created_at: timestamp().defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("machine_old_id_uidx").on(table.old_id),
    index("machine_organization_id_idx").on(table.organization_id),
    index("machine_space_id_template_id_created_at_idx").on(table.space_id, table.template_id, table.created_at),
    index("machine_phase_idx").on(table.phase),
    check("machine_kind_check", sql`${table.kind} in ('brain', 'hand')`),
    check("machine_generation_check", sql`${table.generation} >= 1`),
  ],
)
