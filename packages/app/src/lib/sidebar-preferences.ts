export * as SidebarPreferences from "./sidebar-preferences.js"

import { Record, Schema } from "effect"
import { Preference } from "./preference.js"

export const open = Preference.make("sidebar.open.v1", Schema.Boolean, true)

export const width = Preference.make("sidebar.width.v1", Schema.NullOr(Schema.Number), null)

const app = { spaces: true, chats: true }
const space = { work: true, agents: false, connections: false, space: false }

const toggles = <K extends string>(defaults: Record.ReadonlyRecord<K, boolean>) =>
  Schema.Struct(Record.map(defaults, () => Schema.Boolean))

export const sections = Preference.make("sidebar.sections.v1", toggles(app), app)

export const spaceGroups = Preference.make("sidebar.space-groups.v1", toggles(space), space)

export const chatFilters = Preference.make(
  "sidebar.chat-filters.v1",
  Schema.Record(Schema.String, Schema.mutable(Schema.Array(Schema.String))),
  { origin: ["chat"] },
)

export const pinned = Preference.make("sidebar.pinned.v1", Schema.Array(Schema.String), [])
