export * as ModelTypes from "./model-types.js"

import { Schema } from "effect"
import { Models } from "./models.js"

export const Type = Schema.Literals([
  "image_generation",
  "image_edit",
  "video_generation",
  "video_edit",
  "audio_speech",
  "audio_transcription",
  "decisions",
  "realtime",
]).annotate({
  identifier: "ModelTypes.Type",
  description: "An operation an agent asks a model for, such as making or editing an image.",
})
export type Type = typeof Type.Type

// oxlint-disable-next-line ren/no-comments -- What agents have a tool for. Editing a video and realtime audio have none yet, so no page offers them and no setting turns them on.
export const released: ReadonlyArray<Type> = Type.literals.filter(
  (operation) => operation !== "video_edit" && operation !== "realtime",
)

export const modelType = {
  image_generation: "image",
  image_edit: "image",
  video_generation: "video",
  video_edit: "video",
  audio_speech: "speech",
  audio_transcription: "transcription",
  decisions: "decision",
  realtime: "realtime",
} satisfies Record<Type, Models.Type>

export const serves = (model: Pick<Models.Info, "type" | "edits">, type: Type) =>
  model.type === modelType[type] && (!(type === "image_edit" || type === "video_edit") || model.edits === true)

export interface ModelRef extends Schema.Schema.Type<typeof ModelRef> {}
export const ModelRef = Schema.Struct({
  providerId: Schema.NonEmptyString.annotate({
    description:
      "The provider and how it is paid, such as `openai:key` or `openai:subscription`; `ren` for Ren credits.",
  }),
  modelId: Schema.NonEmptyString.annotate({
    description: "The model ID on the endpoint.",
  }),
}).annotate({ identifier: "ModelTypes.ModelRef" })

// oxlint-disable-next-line ren/no-comments -- None is a reference no connection lists, so a release that does not know it still decodes the settings and calls nothing.
export const none: ModelRef = { providerId: "none", modelId: "none" }

export const isNone = (ref: ModelRef) => ref.providerId === none.providerId

export const connectionId = (providerId: string, method: Models.Method | undefined) =>
  method ? `${providerId}:${method}` : providerId

export const connectionOf = (id: string): { readonly providerId: string; readonly method?: Models.Method } => {
  const at = id.lastIndexOf(":")
  const method = at === -1 ? undefined : id.slice(at + 1)
  return method === "key" || method === "subscription" ? { providerId: id.slice(0, at), method } : { providerId: id }
}

export const Defaults = Schema.Record(Type, Schema.optionalKey(ModelRef)).annotate({
  identifier: "ModelTypes.Defaults",
})
export type Defaults = typeof Defaults.Type
