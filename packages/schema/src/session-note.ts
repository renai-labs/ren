export * as SessionNote from "./session-note.js"

import { Schema } from "effect"
import { SessionMessage } from "./session/message.js"

export const source = "ren.note"

export const Info = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("brainReplaced"),
    stoppedSubagents: Schema.Array(Schema.String),
    isFilesLost: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("turnStopped"),
    reason: Schema.Literals(["machineLostTwice", "tooManyTries"]),
  }),
]).annotate({
  identifier: "SessionNote.Info",
  description: "The agent reads a text made from it. The app shows it as a marker.",
})
export type Info = typeof Info.Type

export interface Pending extends Schema.Schema.Type<typeof Pending> {}
export const Pending = Schema.Struct({
  id: SessionMessage.ID.annotate({
    description: "The id of the synthetic message. The brain adds each id once.",
  }),
  text: Schema.String,
  description: Schema.String,
  note: Schema.Json.annotate({
    description: "A SessionNote.Info. The brain copies it into the metadata and does not read it.",
  }),
  continues: Schema.Boolean.annotate({
    description: "True: it starts a turn. False: it waits for the next message.",
  }),
}).annotate({ identifier: "SessionNote.Pending" })
