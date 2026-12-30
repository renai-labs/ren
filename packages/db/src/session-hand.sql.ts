import type { Device } from "@ren/schema/device"
import type { Machine } from "@ren/schema/machine"
import type { MachineProvider } from "@ren/schema/machine-provider"
import type { MachineTemplate } from "@ren/schema/machine-template"
import type { Session } from "@ren/schema/session"
import type { SessionHand } from "@ren/schema/session-hand"
import { sql } from "drizzle-orm"
import { boolean, check, index, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core"
import { device } from "./device.sql.js"
import { machine } from "./machine.sql.js"
import { machine_template } from "./machine-template.sql.js"
import { agent_session } from "./session.sql.js"

export const session_hand = pgTable(
  "session_hand",
  {
    id: text().$type<SessionHand.ID>().primaryKey(),
    session_id: text()
      .$type<Session.ID>()
      .notNull()
      .references(() => agent_session.id, { onDelete: "cascade" }),
    state: text().$type<"current" | "leaving">().notNull().default("current"),
    // oxlint-disable-next-line ren/no-comments -- The default is for a server from before this column: it writes a row only for a machine of a template.
    placement: text().$type<MachineProvider.Placement>().notNull().default("remote"),
    template_id: text()
      .$type<MachineTemplate.ID>()
      .references(() => machine_template.id, { onDelete: "cascade" }),
    // oxlint-disable-next-line ren/no-comments -- Null with the placement device: the device is gone.
    device_id: text()
      .$type<Device.ID>()
      .references(() => device.id, { onDelete: "set null" }),
    machine_id: text()
      .$type<Machine.ID>()
      .references(() => machine.id, { onDelete: "set null" }),
    target: jsonb().$type<Machine.Version>(),
    // oxlint-disable-next-line ren/no-comments -- The chat's folder on the machine. Null: the folder with the chat's id in the root of the hand.
    folder: text(),
    reserved_until: timestamp(),
    // oxlint-disable-next-line ren/no-comments -- The name of the machine template that the chat used before an admin archived it. The chat got the default of its space then.
    replaced_name: text(),
    // oxlint-disable-next-line ren/no-comments -- When a tool call of the chat's last turn failed because its device was offline. The chat goes on by itself when the device is back. DeviceWaits writes it.
    waiting_since: timestamp(),
    // oxlint-disable-next-line ren/no-comments -- When Ren continued the chat because its device was back, in the last 24 hours.
    continued_at: timestamp()
      .array()
      .notNull()
      .default(sql`'{}'::timestamp[]`),
    // oxlint-disable-next-line ren/no-comments -- The chat's files are still on the machine that this one replaces.
    is_work_pending: boolean().notNull().default(false),
    created_at: timestamp().defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("session_hand_session_id_current_uidx")
      .on(table.session_id)
      .where(sql`${table.state} = 'current'`),
    uniqueIndex("session_hand_device_id_folder_uidx").on(table.device_id, sql`lower(${table.folder})`),
    index("session_hand_machine_id_idx").on(table.machine_id),
    check("session_hand_state_check", sql`${table.state} in ('current', 'leaving')`),
    check(
      "session_hand_placement_check",
      sql`case ${table.placement} when 'remote' then ${table.template_id} is not null when 'device' then true when 'colocated' then true when 'standard' then true when 'none' then true else false end`,
    ),
  ],
)
