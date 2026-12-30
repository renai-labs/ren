import type { Auth } from "@ren/schema/auth"
import type { Device } from "@ren/schema/device"
import type { Machine } from "@ren/schema/machine"
import type { Space } from "@ren/schema/space"
import { sql } from "drizzle-orm"
import { boolean, index, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core"
import { organization, user } from "./auth.sql.js"
import { machine } from "./machine.sql.js"
import { space } from "./space.sql.js"

export const device = pgTable(
  "device",
  {
    id: text().$type<Device.ID>().primaryKey(),
    organization_id: text()
      .$type<Auth.OrganizationID>()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    owner_user_id: text()
      .$type<Auth.UserID>()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    machine_id: text()
      .$type<Machine.ID>()
      .notNull()
      .references(() => machine.id, { onDelete: "cascade" }),
    name: text().notNull(),
    os: text().$type<Device.Os>().notNull(),
    arch: text().$type<Device.Arch>().notNull(),
    root: text(),
    abilities: jsonb().$type<Machine.Abilities>().notNull().default([]),
    executor_version: text(),
    browsers: jsonb().$type<ReadonlyArray<string>>().notNull().default([]),
    token_hash: text(),
    connection_id: text(),
    online_since: timestamp(),
    relay_behind_since: timestamp(),
    keeps_checkpoints: boolean().notNull().default(true),
    lets_agents_move: boolean().notNull().default(true),
    created_at: timestamp().defaultNow().notNull(),
    removed_at: timestamp(),
  },
  (table) => [
    uniqueIndex("device_machine_id_uidx").on(table.machine_id),
    uniqueIndex("device_token_hash_uidx").on(table.token_hash),
    index("device_organization_id_idx").on(table.organization_id),
    index("device_owner_user_id_idx").on(table.owner_user_id),
  ],
)

export const device_space = pgTable(
  "device_space",
  {
    device_id: text()
      .$type<Device.ID>()
      .notNull()
      .references(() => device.id, { onDelete: "cascade" }),
    space_id: text()
      .$type<Space.ID>()
      .notNull()
      .references(() => space.id, { onDelete: "cascade" }),
    created_at: timestamp().defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.device_id, table.space_id] }),
    index("device_space_space_id_idx").on(table.space_id),
  ],
)

export const device_pairing = pgTable(
  "device_pairing",
  {
    id: text().$type<Device.PairingID>().primaryKey(),
    code: text().notNull(),
    secret_hash: text().notNull(),
    name: text().notNull(),
    os: text().$type<Device.Os>().notNull(),
    arch: text().$type<Device.Arch>().notNull(),
    address: text(),
    status: text().$type<"waiting" | "approved" | "denied">().notNull().default("waiting"),
    device_id: text()
      .$type<Device.ID>()
      .references(() => device.id, { onDelete: "cascade" }),
    expires_at: timestamp().notNull(),
    created_at: timestamp().defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("device_pairing_code_waiting_uidx")
      .on(table.code)
      .where(sql`${table.status} = 'waiting'`),
    index("device_pairing_expires_at_idx").on(table.expires_at),
  ],
)
