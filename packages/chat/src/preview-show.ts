export * as PreviewShow from "./preview-show.js"

import { Preview } from "@ren/schema/preview"
import type { SessionMessage } from "@ren/schema/session/message"
import { Schema } from "effect"
import { BrainTool } from "./brain-tool.js"

const Reference = Schema.Struct({
  id: Preview.ID,
  kind: Preview.Kind,
  name: Schema.String,
  address: Schema.String,
})
export type Reference = typeof Reference.Type

const isReference = Schema.is(Reference)

export const unique = (previews: ReadonlyArray<Reference>) => [
  ...new Map(previews.map((preview) => [preview.id, preview])).values(),
]

export const of = (content: SessionMessage.Tool): ReadonlyArray<Reference> =>
  unique(
    BrainTool.answers(content, "preview_show", isReference).map(({ id, kind, name, address }) => ({
      id,
      kind,
      name,
      address,
    })),
  )

export const shown = (content: SessionMessage.Tool) => of(content).length > 0
