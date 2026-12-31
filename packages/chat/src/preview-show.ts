export * as PreviewShow from "./preview-show.js"

import { Preview } from "@ren/schema/preview"
import type { SessionMessage } from "@ren/schema/session/message"
import { Option, Predicate, Schema } from "effect"
import { ToolState } from "./tool-state.js"

const Reference = Schema.Struct({
  id: Preview.ID,
  kind: Preview.Kind,
  name: Schema.String,
  address: Schema.String,
})
export type Reference = typeof Reference.Type

const isReference = Schema.is(Reference)
const parse = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))
const calls = Schema.decodeUnknownOption(Schema.Array(Schema.Struct({ tool: Schema.String, status: Schema.String })))

const called = (content: SessionMessage.Tool) =>
  content.name.endsWith("_preview_show") ||
  (content.name === "execute" &&
    Option.exists(calls(ToolState.metadata(content).toolCalls), (list) =>
      list.some((call) => call.status === "completed" && call.tool === "ren.preview_show"),
    ))

const references = (value: unknown): ReadonlyArray<Reference> => {
  if (isReference(value)) return [{ id: value.id, kind: value.kind, name: value.name, address: value.address }]
  if (typeof value === "string") return Option.match(parse(value), { onNone: () => [], onSome: references })
  return Predicate.isObjectOrArray(value) ? Object.values(value).flatMap(references) : []
}

export const unique = (previews: ReadonlyArray<Reference>) => [
  ...new Map(previews.map((preview) => [preview.id, preview])).values(),
]

export const of = (content: SessionMessage.Tool): ReadonlyArray<Reference> =>
  content.state.status === "completed" && called(content) ? unique(references(ToolState.output(content))) : []

export const shown = (content: SessionMessage.Tool) => of(content).length > 0
