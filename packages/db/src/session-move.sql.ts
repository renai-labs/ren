import type { Machine } from "@ren/schema/machine"
import type { Session } from "@ren/schema/session"
import type { SessionFiles } from "@ren/schema/session-files"
import type { SessionHand } from "@ren/schema/session-hand"
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core"
import { machine } from "./machine.sql.js"
import { agent_session } from "./session.sql.js"
import { session_hand } from "./session-hand.sql.js"

// oxlint-disable-next-line ren/no-comments -- A chat that goes to another hand. Until the switch nothing else points to the new hand, and a move that did not fail holds a place on it.
export const session_move = pgTable(
  "session_move",
  {
    id: text().$type<SessionFiles.MoveID>().primaryKey(),
    session_id: text()
      .$type<Session.ID>()
      .notNull()
      .references(() => agent_session.id, { onDelete: "cascade" }),
    from_hand_id: text()
      .$type<SessionHand.ID>()
      .notNull()
      .references(() => session_hand.id, { onDelete: "cascade" }),
    to_hand: jsonb().$type<typeof SessionHand.Choice.Encoded>().notNull(),
    to_machine_id: text()
      .$type<Machine.ID>()
      .references(() => machine.id, { onDelete: "set null" }),
    to_folder: text(),
    step: text().$type<SessionHand.Step>().notNull().default("check"),
    step_since: timestamp().defaultNow().notNull(),
    files: text().$type<SessionHand.Files>().notNull(),
    // oxlint-disable-next-line ren/no-comments -- How many repositories and other files the old hand had at the check. Fewer than one at the pack means that the folder is gone.
    found_files: integer().notNull().default(0),
    pack_key: text(),
    repositories: jsonb().$type<ReadonlyArray<SessionFiles.Repository>>(),
    left_behind: jsonb().$type<ReadonlyArray<string>>().notNull().default([]),
    renamed_folder: text(),
    is_waiting_for_device: boolean().notNull().default(false),
    was_running: boolean().notNull().default(false),
    asker: jsonb().$type<typeof SessionHand.Asker.Encoded>().notNull(),
    // oxlint-disable-next-line ren/no-comments -- When the brain stopped the chat for this move. Null: the brain was not awake.
    held_since: timestamp(),
    // oxlint-disable-next-line ren/no-comments -- How often the move began again, because the chat worked while its files were packed.
    restarts: integer().notNull().default(0),
    run_epoch: integer().notNull().default(0),
    failure: text(),
    failed_at: timestamp(),
    created_at: timestamp().defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("session_move_session_id_uidx").on(table.session_id),
    index("session_move_to_machine_id_idx").on(table.to_machine_id),
  ],
)
