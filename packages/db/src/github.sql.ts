import type { Auth } from "@ren/schema/auth"
import { pgTable, text, timestamp } from "drizzle-orm/pg-core"
import { organization, session, user } from "./auth.sql.js"

export const github_link_state = pgTable("github_link_state", {
  state: text().primaryKey(),
  user_id: text()
    .$type<Auth.UserID>()
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  session_id: text()
    .notNull()
    .references(() => session.id, { onDelete: "cascade" }),
  organization_id: text()
    .$type<Auth.OrganizationID>()
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  code_verifier: text().notNull(),
  created_at: timestamp().defaultNow().notNull(),
  expires_at: timestamp().notNull(),
  consumed_at: timestamp(),
})

export const github_handle = pgTable("github_handle", {
  user_id: text()
    .$type<Auth.UserID>()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  account_id: text().notNull(),
  login: text().notNull(),
  updated_at: timestamp().defaultNow().notNull(),
})
