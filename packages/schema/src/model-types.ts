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
    description: "The endpoint ID: the provider’s connection, such as `openai` or `openai:subscription`.",
  }),
  modelId: Schema.NonEmptyString.annotate({
    description: "The model ID on the endpoint.",
  }),
}).annotate({ identifier: "ModelTypes.ModelRef" })

export const Defaults = Schema.Record(Type, Schema.optionalKey(ModelRef)).annotate({
  identifier: "ModelTypes.Defaults",
})
export type Defaults = typeof Defaults.Type
