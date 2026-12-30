export * as SessionNote from "./session-note.js"

import { Schema } from "effect"

export const source = "ren.note"

export const Info = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("turnStopped"),
    reason: Schema.Literals(["machineLostTwice", "tooManyTries"]),
  }),
]).annotate({
  identifier: "SessionNote.Info",
  description: "The agent reads a text made from it. The app shows it as a marker.",
})
export type Info = typeof Info.Type
