import type { Session } from "@ren/schema/session"
import type { SessionHand } from "@ren/schema/session-hand"
import type { SessionMessage } from "@ren/schema/session/message"
import { jsonb, pgTable, text } from "drizzle-orm/pg-core"
import { agent_session } from "./session.sql.js"

// oxlint-disable-next-line ren/no-comments -- The last message that let an agent move its chat. A message of a person allows one move, also when a person ends that one.
export const session_agent_move = pgTable("session_agent_move", {
  session_id: text()
    .$type<Session.ID>()
    .primaryKey()
    .references(() => agent_session.id, { onDelete: "cascade" }),
  message_id: text().$type<SessionMessage.ID>().notNull(),
  to_hand: jsonb().$type<typeof SessionHand.Choice.Encoded>().notNull(),
})
