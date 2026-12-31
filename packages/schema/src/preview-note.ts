export * as PreviewNote from "./preview-note.js"

import { Schema } from "effect"
import { Identifier } from "./identifier.js"

export const PreviewID = Identifier.make("prv", "Preview.ID")
export type PreviewID = typeof PreviewID.Type

export const ID = Schema.String.check(Schema.isPattern(/^note_[a-z0-9]{8}$/u)).annotate({
  identifier: "PreviewNote.ID",
})
export type ID = typeof ID.Type

const text = (maximumLength: number) => Schema.String.check(Schema.isMaxLength(maximumLength))

export interface Target extends Schema.Schema.Type<typeof Target> {}
export const Target = Schema.Struct({
  route: text(500).annotate({ description: "The page or screen, without values that can be secret." }),
  role: text(60),
  label: text(120),
  stableId: Schema.optionalKey(text(120)),
  isRepeated: Schema.optionalKey(Schema.Boolean),
  parent: Schema.optionalKey(
    Schema.Struct({ role: text(60), label: text(120), stableId: Schema.optionalKey(text(120)) }),
  ),
  selector: Schema.optionalKey(text(500)),
  source: Schema.optionalKey(
    Schema.Struct({
      component: Schema.optionalKey(text(120)),
      file: Schema.optionalKey(text(500)),
      line: Schema.optionalKey(Schema.Int),
    }),
  ),
}).annotate({ identifier: "PreviewNote.Target", description: "The element of an app that a note is about." })

export const Issue = Schema.Struct({
  status: Schema.Literals(["missing", "ambiguous", "changed", "unchecked"]),
  current: Schema.optionalKey(text(2000)),
}).annotate({
  identifier: "PreviewNote.Issue",
  description: "Why the note no longer fits the app. `current` is the text that the app shows now.",
})
export type Issue = typeof Issue.Type

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  id: ID,
  number: Schema.Int.annotate({ description: "The number on the note’s pin. It is unique in the chat." }),
  previewID: PreviewID,
  preview: Schema.String.annotate({ description: "What people call the app." }),
  target: Target,
  edit: Schema.optionalKey(Schema.Struct({ before: text(2000), after: text(2000) })).annotate({
    description: "New words that the person proposes for the element.",
  }),
  issue: Schema.optionalKey(Issue),
}).annotate({ identifier: "PreviewNote.Info" })
