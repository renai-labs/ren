import type { Machine } from "@ren/schema/machine"
import type { MachineTemplate } from "@ren/schema/machine-template"
import type { Session } from "@ren/schema/session"
import type { SessionHand } from "@ren/schema/session-hand"
import { sql } from "drizzle-orm"
import { check, index, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core"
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
    template_id: text()
      .$type<MachineTemplate.ID>()
      .references(() => machine_template.id, { onDelete: "cascade" }),
    machine_id: text()
      .$type<Machine.ID>()
      .references(() => machine.id, { onDelete: "set null" }),
    target: jsonb().$type<Machine.Version>(),
    // oxlint-disable-next-line ren/no-comments -- The chat's folder on the machine. Null: the folder with the chat's id in the root of the hand.
    folder: text(),
    reserved_until: timestamp(),
    created_at: timestamp().defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("session_hand_session_id_current_uidx")
      .on(table.session_id)
      .where(sql`${table.state} = 'current'`),
    index("session_hand_machine_id_idx").on(table.machine_id),
    check("session_hand_state_check", sql`${table.state} in ('current', 'leaving')`),
  ],
)
