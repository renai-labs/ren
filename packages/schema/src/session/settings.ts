export * as SessionSettings from "./settings.js"

import { Schema } from "effect"
import { Primitive } from "../primitive.js"
import { Settings } from "../settings.js"
import { Skill } from "../skill.js"

export const Skills = Schema.Record(Primitive.Slug, Skill.Content).annotate({
  identifier: "SessionSettings.Skills",
  description: "The skills Ren writes itself, by name. Every chat lists them, beside the skills of its apps.",
})
export type Skills = typeof Skills.Type

export const RenRow = Schema.Struct({ skills: Schema.optionalKey(Skills) }).annotate({
  identifier: "SessionSettings.RenRow",
  description: "What the Ren settings row keeps beside its settings.",
})

export interface Layer extends Schema.Schema.Type<typeof Layer> {}
export const Layer = Schema.Struct({
  hash: Schema.NullOr(Schema.String),
  settings: Schema.optionalKey(Settings.Info),
  skills: Schema.optionalKey(Skills.annotate({ description: "Only the Ren layer has skills." })),
}).annotate({ identifier: "SessionSettings.Layer" })

export interface AgentLayer extends Schema.Schema.Type<typeof AgentLayer> {}
export const AgentLayer = Schema.Struct({
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  isSubagent: Schema.Boolean,
  hash: Schema.String,
  settings: Settings.Info,
}).annotate({ identifier: "SessionSettings.AgentLayer" })

export interface Layers extends Schema.Schema.Type<typeof Layers> {}
export const Layers = Schema.Struct({
  ren: Layer,
  organization: Layer,
  space: Layer,
  agents: Schema.Array(AgentLayer),
}).annotate({ identifier: "SessionSettings.Layers" })
