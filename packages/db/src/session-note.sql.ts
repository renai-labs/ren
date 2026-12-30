import type { Auth } from "@ren/schema/auth"
import type { Session } from "@ren/schema/session"
import type { SessionMessage } from "@ren/schema/session/message"
import type { SessionNote } from "@ren/schema/session-note"
import { sql } from "drizzle-orm"
import { boolean, index, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core"
import { user } from "./auth.sql.js"
import { agent_session } from "./session.sql.js"

// oxlint-disable-next-line ren/no-comments -- Notes that wait for a chat's brain. A note goes when the brain saved a message or a queued message with its id.
export const session_note = pgTable(
  "session_note",
  {
    id: text().$type<SessionMessage.ID>().primaryKey(),
    session_id: text()
      .$type<Session.ID>()
      .notNull()
      .references(() => agent_session.id, { onDelete: "cascade" }),
    sender_id: text()
      .$type<Auth.UserID>()
      .references(() => user.id, { onDelete: "set null" }),
    note: jsonb().$type<typeof SessionNote.Info.Encoded>().notNull(),
    // oxlint-disable-next-line ren/no-comments -- The note starts a turn. A chat has at most one such note.
    continues: boolean().notNull(),
    created_at: timestamp().defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("session_note_session_id_continues_uidx")
      .on(table.session_id)
      .where(sql`${table.continues}`),
    index("session_note_session_id_created_at_idx").on(table.session_id, table.created_at),
  ],
)
