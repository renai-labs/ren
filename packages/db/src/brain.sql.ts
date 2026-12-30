import { Auth } from "@ren/schema/auth"
import type { Brain } from "@ren/schema/brain"
import type { Machine } from "@ren/schema/machine"
import { Space } from "@ren/schema/space"
import { sql } from "drizzle-orm"
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core"
import { organization } from "./auth.sql.js"
import { machine } from "./machine.sql.js"
import { space } from "./space.sql.js"

export const brain = pgTable(
  "brain",
  {
    id: text().$type<Brain.ID>().primaryKey(),
    organization_id: text()
      .$type<Auth.OrganizationID>()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    space_id: text()
      .$type<Space.ID>()
      .notNull()
      .references(() => space.id, { onDelete: "cascade" }),
    scope: text().$type<Brain.Scope>().notNull(),
    // oxlint-disable-next-line ren/no-comments -- The machine that the brain runs on. Null only between the two inserts of a new brain.
    machine_id: text()
      .$type<Machine.ID>()
      .references(() => machine.id),
    key_ids: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // oxlint-disable-next-line ren/no-comments -- The space's hand when the machine was created. A brain made for a remote hand runs OpenCode's saved tool output, files and git on the hand; null on a machine made before this column, which runs them on its own disk.
    hand_placement: text().$type<Space.Hand["placement"]>(),
    // oxlint-disable-next-line ren/no-comments -- The hand the brain's chats use now, and the space's compute_revision it came from. Both change only at the brain's start or wake; null on a brain that has not applied one yet.
    hand: jsonb().$type<Space.AppliedHand>(),
    compute_revision: integer().notNull().default(0),
    // oxlint-disable-next-line ren/no-comments -- The parts of a pull's reply that the brain understood at its last pull. Empty for an older brain.
    features: jsonb().$type<ReadonlyArray<string>>().notNull().default([]),
    last_pulled_at: timestamp(),
    progress: jsonb().$type<Readonly<Record<string, string>>>(),
    created_at: timestamp().defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("brain_id_organization_id_space_id_uidx").on(table.id, table.organization_id, table.space_id),
    uniqueIndex("brain_space_id_uidx")
      .on(table.space_id)
      .where(sql`${table.scope} = 'space'`),
    index("brain_organization_id_idx").on(table.organization_id),
  ],
)
