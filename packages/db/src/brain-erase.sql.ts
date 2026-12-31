import type { Auth } from "@ren/schema/auth"
import type { Brain } from "@ren/schema/brain"
import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core"

// oxlint-disable-next-line ren/no-comments -- The brains whose platform still holds their messages, although Ren deleted or stopped them. A trigger adds the ones that are deleted. It names no other table, because the organization, the space and the brain can be gone. When the platform confirmed the erase, `next_try_at` is `infinity`: the row stays, because a later brain with this ID must not start with an older generation than the platform knows.
export const brain_erase = pgTable(
  "brain_erase",
  {
    brain_id: text().$type<Brain.ID>().primaryKey(),
    organization_id: text().$type<Auth.OrganizationID>().notNull(),
    // oxlint-disable-next-line ren/no-comments -- Null for a brain on the default provider.
    provider: text(),
    next_generation: integer().notNull(),
    attempts: integer().notNull().default(0),
    next_try_at: timestamp().defaultNow().notNull(),
    created_at: timestamp().defaultNow().notNull(),
  },
  (table) => [index("brain_erase_next_try_at_idx").on(table.next_try_at)],
)
