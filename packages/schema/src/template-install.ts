export * as TemplateInstall from "./template-install.js"

import { Schema } from "effect"
import { Agent } from "./agent.js"
import { ChannelInstall } from "./channel-install.js"
import { Space } from "./space.js"
import { Primitive } from "./primitive.js"

export interface Input extends Schema.Schema.Type<typeof Input> {}
export const Input = Schema.Struct({
  slug: Primitive.Slug,
  destination: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("existing"), spaceId: Space.ID }),
    Schema.Struct({ kind: Schema.Literal("new"), name: Primitive.Name, slug: Primitive.Slug }),
  ]),
  agents: Schema.optionalKey(Schema.Array(Agent.Name).check(Schema.isUnique())),
  names: Schema.optionalKey(Schema.Record(Agent.Name, Agent.Name)),
  answers: Schema.optionalKey(Schema.Record(Primitive.Slug, Schema.NonEmptyString)),
  bindings: Schema.optionalKey(
    Schema.Record(
      Primitive.Slug,
      Schema.Struct({
        installId: ChannelInstall.ID,
        places: Schema.NonEmptyArray(Schema.NonEmptyString).check(Schema.isUnique()),
      }),
    ),
  ),
  chatOnly: Schema.optionalKey(Schema.Boolean),
}).annotate({ identifier: "TemplateInstall.Input" })

export interface Change extends Schema.Schema.Type<typeof Change> {}
export const Change = Schema.Struct({
  action: Schema.Literals(["create", "reuse", "skip"]),
  kind: Schema.String,
  name: Schema.String,
  description: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "TemplateInstall.Change" })
export interface Preview extends Schema.Schema.Type<typeof Preview> {}
export const Preview = Schema.Struct({
  digest: Schema.NonEmptyString,
  changes: Schema.Array(Change),
  problems: Schema.Array(Schema.String),
}).annotate({ identifier: "TemplateInstall.Preview" })
export interface Apply extends Schema.Schema.Type<typeof Apply> {}
export const Apply = Schema.Struct({
  ...Input.fields,
  digest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
}).annotate({ identifier: "TemplateInstall.Apply" })
export interface Receipt extends Schema.Schema.Type<typeof Receipt> {}
export const Receipt = Schema.Struct({
  spaceId: Space.ID,
  agentIds: Schema.Record(Agent.Name, Agent.ID),
  apps: Schema.Record(Primitive.Slug, Primitive.Slug).annotate({
    description: "The slug of each installed app, by its slug in the template.",
  }),
  factory: Schema.Boolean,
}).annotate({ identifier: "TemplateInstall.Receipt" })
