export * as SessionModel from "./model.js"

import { Schema, Struct } from "effect"
import { Models } from "../models.js"

export interface Ref extends Schema.Schema.Type<typeof Ref> {}
export const Ref = Schema.Struct({
  id: Schema.String,
  providerID: Schema.String,
  variant: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "SessionModel.Ref" })

export interface Variant extends Schema.Schema.Type<typeof Variant> {}
export const Variant = Schema.Struct({ id: Schema.String }).annotate({ identifier: "SessionModel.Variant" })

export interface Choice extends Schema.Schema.Type<typeof Choice> {}
export const Choice = Schema.Struct({
  id: Schema.String,
  providerID: Schema.String,
  name: Schema.String,
  variants: Schema.Array(Variant),
  providerName: Schema.optionalKey(Schema.String).annotate({
    description: "The provider the model comes from, as the Providers page names it. Omitted by an older Ren.",
  }),
  method: Schema.optionalKey(Models.Method),
  ...Struct.pick(Models.Info.fields, ["price", "rate", "free", "description", "defaultEffort", "rank", "featured"]),
}).annotate({ identifier: "SessionModel.Choice" })

export const listed = (
  endpoint: Pick<Models.CatalogEndpoint, "name" | "method">,
  model: Models.Info,
): Pick<
  Choice,
  "providerName" | "method" | "price" | "rate" | "free" | "description" | "defaultEffort" | "rank" | "featured"
> => ({
  ...(endpoint.name && { providerName: endpoint.name }),
  ...(endpoint.method && { method: endpoint.method }),
  ...(model.price && { price: model.price }),
  ...(model.rate && { rate: model.rate }),
  ...(model.free && { free: true }),
  ...(model.description && { description: model.description }),
  ...(model.defaultEffort && { defaultEffort: model.defaultEffort }),
  ...(model.rank && { rank: model.rank }),
  ...(model.featured && { featured: true }),
})

export const choice = (
  endpoint: Pick<Models.CatalogEndpoint, "id" | "name" | "method">,
  model: Models.Info,
): Choice => ({
  id: model.id,
  providerID: endpoint.id,
  name: model.name ?? model.id,
  variants: (model.efforts ?? []).map((effort) => ({ id: effort })),
  ...listed(endpoint, model),
})

export const choices = (
  endpoints: ReadonlyArray<Pick<Models.CatalogEndpoint, "id" | "name" | "method" | "models">>,
  type: Models.Type,
): ReadonlyArray<Choice> =>
  endpoints.flatMap((endpoint) =>
    endpoint.models.filter((model) => model.type === type).map((model) => choice(endpoint, model)),
  )

export interface Choices extends Schema.Schema.Type<typeof Choices> {}
export const Choices = Schema.Struct({
  models: Schema.Array(Choice),
  default: Schema.optionalKey(Ref).annotate({ description: "The model a session starts with when it names none." }),
}).annotate({ identifier: "SessionModel.Choices" })

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  ...Choice.fields,
  input: Schema.Array(Schema.String),
  limit: Schema.Struct({ context: Schema.Int, output: Schema.Int }),
}).annotate({ identifier: "SessionModel.Info" })

export const key = (ref: Pick<Ref, "id" | "providerID">) => `${ref.providerID}/${ref.id}`
