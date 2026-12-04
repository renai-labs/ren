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
  start: Schema.optionalKey(
    Schema.Struct({
      schedules: Schema.optionalKey(Schema.Array(Primitive.Slug).check(Schema.isUnique())),
      webhooks: Schema.optionalKey(Schema.Array(Primitive.Slug).check(Schema.isUnique())),
    }).annotate({
      description:
        "The schedules and webhooks of a new space to turn on right after the install. The others start paused, or in debug mode.",
    }),
  ),
}).annotate({ identifier: "TemplateInstall.Input" })

export interface Change extends Schema.Schema.Type<typeof Change> {}
export const Change = Schema.Struct({
  action: Schema.Literals(["create", "reuse", "skip"]),
  kind: Schema.String,
  name: Schema.String,
  description: Schema.optionalKey(Schema.String),
  startable: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "For a schedule or webhook the install creates: whether `start` can turn it on.",
    }),
  ),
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
export interface Created extends Schema.Schema.Type<typeof Created> {}
export const Created = Schema.Struct({
  kind: Schema.String.annotate({ description: "The kind of resource, as in the preview." }),
  id: Schema.String,
  name: Schema.String,
  source: Schema.optionalKey(Schema.String.annotate({ description: "Its key in the template." })),
}).annotate({ identifier: "TemplateInstall.Created" })
export interface Receipt extends Schema.Schema.Type<typeof Receipt> {}
export const Receipt = Schema.Struct({
  spaceId: Space.ID,
  created: Schema.Array(Created).annotate({ description: "What the install created, in order." }),
}).annotate({ identifier: "TemplateInstall.Receipt" })
