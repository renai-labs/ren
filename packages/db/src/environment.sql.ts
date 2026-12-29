import type { MachineTemplate } from "@ren/schema/machine-template"
import type { Hand } from "@ren/schema/hand"
import type { Machine } from "@ren/schema/machine"
import type { Session } from "@ren/schema/session"
import type { Space } from "@ren/schema/space"
import { defineRelationsPart, sql } from "drizzle-orm"
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core"
import type { Schema } from "effect"
import { organization } from "./auth.sql.js"
import { environment_template } from "./environment-template.js"
import { machine_template } from "./machine-template.sql.js"
import { space } from "./space.sql.js"

export const environment = pgTable(
  "environment",
  {
    id: text().$type<Hand.ID>().primaryKey(),
    environment_template_id: text()
      .$type<MachineTemplate.ID>()
      .notNull()
      .references(() => machine_template.id, { onDelete: "cascade" }),
    // oxlint-disable-next-line ren/no-comments -- One space per environment; null on older ones.
    space_id: text()
      .$type<Space.ID>()
      .references(() => space.id, { onDelete: "cascade" }),
    binding: jsonb().$type<Schema.Json>(),
    // oxlint-disable-next-line ren/no-comments -- The columns of MachineLifecycle.Row: a remote hand's machine has the same state machine as a brain's.
    image: text(),
    image_template: jsonb().$type<{
      readonly environmentTemplateId: MachineTemplate.ID
      readonly config: Schema.Json
      readonly system: string | null
    }>(),
    egress: boolean().notNull().default(false),
    url: text(),
    generation: integer().notNull().default(1),
    run_epoch: integer().notNull().default(0),
    phase: text().$type<Exclude<Machine.Phase, "offline">>().notNull().default("creating"),
    failures: integer().notNull().default(0),
    failure: text(),
    keep_alive_until: timestamp(),
    last_active_at: timestamp(),
    last_progress_at: timestamp(),
    retry_at: timestamp(),
    retries: integer().notNull().default(0),
    unanswered_since: timestamp(),
    network_hosts: jsonb().$type<ReadonlyArray<string>>(),
    // oxlint-disable-next-line ren/no-comments -- The versions of Ren's bundles the machine started with; a newer one replaces it at its wake.
    bundles: jsonb().$type<Readonly<Record<"dependencies" | "executor", string>>>(),
    // oxlint-disable-next-line ren/no-comments -- The template version the machine was made for. Only chats bound to this version share it, and a replace makes this version again.
    target: jsonb().$type<Machine.OldVersion>().notNull(),
    created_at: timestamp().defaultNow().notNull(),
  },
  (table) => [
    index("environment_environment_template_id_created_at_idx").on(table.environment_template_id, table.created_at),
    index("environment_space_id_idx").on(table.space_id),
  ],
)

export const session_environment = pgTable(
  "session_environment",
  {
    session_id: text().$type<Session.ID>().primaryKey(),
    space_id: text()
      .$type<Space.ID>()
      .notNull()
      .references(() => space.id, { onDelete: "cascade" }),
    environment_template_id: text()
      .$type<MachineTemplate.ID>()
      .notNull()
      .references(() => machine_template.id, { onDelete: "cascade" }),
    environment_id: text()
      .$type<Hand.ID>()
      .references(() => environment.id, { onDelete: "set null" }),
    generation: integer().default(1).notNull(),
    // oxlint-disable-next-line ren/no-comments -- The template version of the hand the chat's brain applied. The chat gets a machine of this version only.
    target: jsonb().$type<Machine.OldVersion>().notNull(),
    // oxlint-disable-next-line ren/no-comments -- The chat holds a place on its machine until then. Each turn, and each file or diff request, moves it 3 days later; a machine with no place held is destroyed at the daily cleanup.
    reserved_until: timestamp(),
    created_at: timestamp().defaultNow().notNull(),
  },
  (table) => [
    index("session_environment_environment_id_idx").on(table.environment_id),
    check("session_environment_generation_check", sql`${table.generation} >= 1`),
  ],
)

export const environmentTemplateRelations = defineRelationsPart(
  { organization, space, environment_template, environment, session_environment },
  (r) => ({
    environment_template: {
      organization: r.one.organization({ from: r.environment_template.organization_id, to: r.organization.id }),
      environments: r.many.environment({ from: r.environment_template.id, to: r.environment.environment_template_id }),
    },
    environment: {
      environment_template: r.one.environment_template({
        from: r.environment.environment_template_id,
        to: r.environment_template.id,
      }),
    },
    session_environment: {
      space: r.one.space({ from: r.session_environment.space_id, to: r.space.id }),
      environment_template: r.one.environment_template({
        from: r.session_environment.environment_template_id,
        to: r.environment_template.id,
      }),
      environment: r.one.environment({ from: r.session_environment.environment_id, to: r.environment.id }),
    },
  }),
)
