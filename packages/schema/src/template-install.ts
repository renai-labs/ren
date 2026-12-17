export * as TemplateInstall from "./template-install.js"

import { Schema } from "effect"
import { Agent } from "./agent.js"
import { ChannelInstall } from "./channel-install.js"
import { Space } from "./space.js"
import { Session } from "./session.js"
import { Primitive } from "./primitive.js"

export interface Input extends Schema.Schema.Type<typeof Input> {}
export const Input = Schema.Struct({
  slug: Primitive.Slug,
  destination: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("existing"), spaceId: Space.ID }),
    Schema.Struct({ kind: Schema.Literal("new"), name: Primitive.Name, slug: Primitive.Slug }),
  ]),
  agents: Schema.optional(Schema.Array(Agent.Name).check(Schema.isUnique())),
  names: Schema.optional(Schema.Record(Agent.Name, Agent.Name)),
  bindings: Schema.optional(
    Schema.Record(
      Primitive.Slug,
      Schema.Struct({
        installId: ChannelInstall.ID,
        places: Schema.NonEmptyArray(Schema.NonEmptyString).check(Schema.isUnique()),
      }),
    ),
  ),
  chatOnly: Schema.optional(Schema.Boolean),
  start: Schema.optional(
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
  source: Schema.optionalKey(Schema.String.annotate({ description: "For an agent: its key in the template." })),
  description: Schema.optionalKey(Schema.String),
  startable: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "For a schedule or webhook the install creates: whether `start` can turn it on.",
    }),
  ),
}).annotate({ identifier: "TemplateInstall.Change" })

export const ProblemCode = Schema.Literals([
  "unknown-agent",
  "agent-subset",
  "duplicate-agent-name",
  "reserved-agent-name",
  "agent-name-taken",
  "binding-skipped-channel",
  "unknown-schedule",
  "unknown-webhook",
  "webhook-secret",
  "space-slug-taken",
  "app-unlisted",
  "app-account",
  "channel-connect",
  "channel-destination",
  "channel-install",
  "channel-trigger",
  "channel-place-unreachable",
  "channel-place-bound",
  "channel-place-repeated",
  "nothing-to-add",
]).annotate({ identifier: "TemplateInstall.ProblemCode" })
export type ProblemCode = typeof ProblemCode.Type

export interface Problem extends Schema.Schema.Type<typeof Problem> {}
export const Problem = Schema.Struct({
  code: ProblemCode,
  message: Schema.String.annotate({ description: "What stops the install, written for the person." }),
  subject: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "What the problem is about: an agent name, a schedule, webhook or channel slug of the template, a registry app slug, a space slug or a channel provider.",
    }),
  ),
}).annotate({ identifier: "TemplateInstall.Problem", description: "A problem that stops the install." })

export interface Preview extends Schema.Schema.Type<typeof Preview> {}
export const Preview = Schema.Struct({
  digest: Schema.NonEmptyString,
  changes: Schema.Array(Change),
  problems: Schema.Array(Problem),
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
  onboardingSessionId: Schema.optionalKey(
    Session.ID.annotate({
      description: "The chat where the installed agent onboards the person, when Ren started one.",
    }),
  ),
  created: Schema.Array(Created).annotate({ description: "What the install created, in order." }),
}).annotate({ identifier: "TemplateInstall.Receipt" })
