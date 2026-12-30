import type { Session } from "@ren/schema/session"
import type { SessionFiles } from "@ren/schema/session-files"
import type { SessionHand } from "@ren/schema/session-hand"
import { bigint, index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core"
import { session_hand } from "./session-hand.sql.js"

// oxlint-disable-next-line ren/no-comments -- The last copy of a chat's unpushed work on a person's device. It belongs to one hand of the chat, so the next hand never sees it as its own, and it goes with the chat.
export const session_checkpoint = pgTable(
  "session_checkpoint",
  {
    session_id: text().$type<Session.ID>().primaryKey(),
    hand_id: text()
      .$type<SessionHand.ID>()
      .notNull()
      .references(() => session_hand.id, { onDelete: "cascade" }),
    storage_key: text(),
    size_bytes: bigint({ mode: "number" }),
    fingerprint: text(),
    repositories: jsonb().$type<ReadonlyArray<SessionFiles.Repository>>(),
    taken_at: timestamp(),
    // oxlint-disable-next-line ren/no-comments -- The upload that runs. `storage_key` changes only when it is complete.
    pending_key: text(),
    pending_since: timestamp(),
    failure: text(),
    failed_at: timestamp(),
    // oxlint-disable-next-line ren/no-comments -- How many copies failed one after the other. The next one waits longer each time.
    failures: integer().notNull().default(0),
    // oxlint-disable-next-line ren/no-comments -- The copy that a move reads. Its object stays until this time, also when a newer copy replaced it.
    pinned_key: text(),
    pinned_until: timestamp(),
  },
  (table) => [index("session_checkpoint_hand_id_idx").on(table.hand_id)],
)
