export * as ChatPreferences from "./chat-preferences.js"

import { ChatSettings, ComposerHistory } from "@ren/chat"
import { Record, Schema } from "effect"
import { Preference } from "./preference.js"

export const timelineDetail = Preference.from(ChatSettings.timelineDetail)

export const timelineWidth = Preference.choice("chat.timeline-width.v1", ["comfortable", "wide"], "comfortable")

export const steps = Preference.choice("chat.steps.v1", ["panel", "chat", "all"], "panel")

export const followUp = Preference.choice("chat.follow-up.v1", ["steer", "queue"], "queue")

export const fileWrap = Preference.make("chat.file-wrap.v1", Schema.Boolean, false)

export const diffStyle = Preference.choice("chat.diff-style.v1", ["unified", "split"], "unified")

export const diffWrap = Preference.make("chat.diff-wrap.v1", Schema.Boolean, true)

export const backgroundActivity = Preference.choice(
  "chat.background-activity.v1",
  ["off", "left", "center", "right"],
  "left",
)

const alerts = {
  finished: { enabled: false, title: "Ren finishes", description: "When Ren is done." },
  permissions: { enabled: true, title: "Permissions", description: "When Ren needs a permission." },
  questions: { enabled: true, title: "Questions", description: "When Ren asks a question." },
  errors: { enabled: false, title: "Errors", description: "When a turn fails." },
  sound: { enabled: true, title: "Play a sound", description: "With every notification." },
}
export const notificationRows = Record.toEntries(alerts)
export const notifications = Preference.make(
  "chat.notifications.v1",
  Schema.Struct(Record.map(alerts, () => Schema.Boolean)),
  Record.map(alerts, (alert) => alert.enabled),
)

export type NotificationKind = Exclude<keyof typeof alerts, "sound">

export const foldMessages = Preference.from(ChatSettings.foldMessages)

export const homeSpace = Preference.make("chat.home-space.v1", Schema.NullOr(Schema.String), null)

export const shellHistory = Preference.make("chat.shell-history.v1", Schema.Array(ComposerHistory.Entry), [])

export const modelRecent = Preference.make("chat.model-recent.v1", Schema.Array(Schema.String), [])

export const skipCreditWarning = (userId: string) =>
  Preference.make(`chat.skip-credit-warning.${userId}.v1`, Schema.Boolean, false)

export const panelWidth = Preference.make("chat.panel-width.v1", Schema.NullOr(Schema.Number), null)

export const fileTree = Preference.make("chat.file-tree.v1", Schema.Boolean, true)

export const fileTreeWidth = Preference.make("chat.file-tree-width.v1", Schema.Number, 240)
