export * as InferenceBackend from "./inference-backend.js"

import { Schema } from "effect"
// ast-grep-ignore: no-import-alias -- this module's own Auth is how a provider connects
import { Auth as RenAuth } from "./auth.js"
import { ModelTypes } from "./model-types.js"
import { Models } from "./models.js"

export interface Field extends Schema.Schema.Type<typeof Field> {}
export const Field = Schema.Struct({
  name: Schema.NonEmptyString,
  label: Schema.NonEmptyString,
  secret: Schema.Boolean,
  multiline: Schema.optionalKey(Schema.Boolean),
  placeholder: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "InferenceBackend.Field", description: "One field of a provider’s Connect form." })

export const Auth = Schema.Union([
  Schema.TaggedStruct("key", { fields: Schema.Array(Field) }).annotate({
    description: "The organization’s own key: the person fills in these fields.",
  }),
  Schema.TaggedStruct("subscription", { signIn: Schema.NonEmptyString, paste: Schema.NonEmptyString }).annotate({
    description:
      "Each member signs in with their own subscription; `signIn` is the button’s label, `paste` what to paste back after signing in.",
  }),
  Schema.TaggedStruct("operator", {}).annotate({
    description: "No form: the deployment holds the credential.",
  }),
]).annotate({ identifier: "InferenceBackend.Auth" })
export type Auth = typeof Auth.Type

export const Payer = Schema.Literals(["ren", "customer"]).annotate({ identifier: "InferenceBackend.Payer" })
export type Payer = typeof Payer.Type

export const Scope = Schema.Literals(["shared", "organization"]).annotate({
  identifier: "InferenceBackend.Scope",
  description:
    "`shared`: the same models for every organization. `organization`: the models depend on the organization.",
})
export type Scope = typeof Scope.Type

export interface Provider extends Schema.Schema.Type<typeof Provider> {}
export const Provider = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
  payer: Payer,
  protocol: Models.Protocol.annotate({
    description: "How a brain calls the provider’s models, unless a model says otherwise.",
  }),
  auth: Schema.NonEmptyArray(Auth),
  models: Scope,
  operations: Schema.optionalKey(Schema.Array(ModelTypes.Type)),
  modelTypes: Schema.optionalKey(Schema.Record(Schema.String, Schema.Int)).annotate({
    description: "How many models of each type the provider offers, such as `{ chat: 30, image: 4 }`.",
  }),
  logo: Schema.optionalKey(Schema.String).annotate({ description: "The address of the provider’s logo." }),
}).annotate({
  identifier: "InferenceBackend.Provider",
  description: "One provider an inference backend offers, such as Ren, Anthropic or Groq.",
})

export interface Listed extends Schema.Schema.Type<typeof Listed> {}
export const Listed = Schema.Struct({
  revision: Schema.NonEmptyString,
  models: Schema.Array(Models.Info),
}).annotate({ identifier: "InferenceBackend.Listed", description: "A provider’s models for an organization." })

export interface Changed extends Schema.Schema.Type<typeof Changed> {}
export const Changed = Schema.Struct({
  provider: Schema.NonEmptyString,
  organizationId: Schema.NonEmptyString,
}).annotate({
  identifier: "InferenceBackend.Changed",
  description:
    "One organization’s models of a provider changed, such as after a seat sign-in. A change for every organization reaches brains at their next pull.",
})

export interface Window extends Schema.Schema.Type<typeof Window> {}
export const Window = Schema.Struct({
  key: Schema.NonEmptyString.annotate({ description: "The vendor’s window, such as `5h` or `7d`." }),
  title: Schema.String.annotate({
    description: "The inference service’s name of the window, such as “Weekly · Opus”.",
  }),
  percent: Schema.NullOr(Schema.Number).annotate({ description: "How much of the window is used, 0 to 100." }),
  resetsAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({ identifier: "InferenceBackend.Window", description: "One usage window of a subscription." })

export interface Seat extends Schema.Schema.Type<typeof Seat> {}
export const Seat = Schema.TaggedStruct("seat", {
  id: Schema.NonEmptyString,
  label: Schema.String,
  plan: Schema.optionalKey(Schema.String),
  connectedBy: Schema.optionalKey(Schema.String).annotate({
    description: "The Ren user who connected the subscription.",
  }),
  windows: Schema.Array(Window),
}).annotate({ description: "A subscription and its usage windows." })

export const Limit = Schema.Union([
  Schema.TaggedStruct("free", {
    used: Schema.Int,
    limit: Schema.Int,
    resetsAt: Schema.DateTimeUtc,
  }).annotate({ description: "The organization’s free-model requests of today." }),
  Seat,
]).annotate({
  identifier: "InferenceBackend.Limit",
  description:
    "A cap the inference service or a vendor enforces, with a reset: the free cap or a seat’s windows. Not the credit.",
})
export type Limit = typeof Limit.Type

export interface Settings extends Schema.Schema.Type<typeof Settings> {}
export const Settings = Schema.Struct({
  enabled: Schema.Boolean,
  method: Schema.optionalKey(Models.Method).annotate({ description: "The connection chats use." }),
  subscribed: Schema.optionalKey(Schema.Boolean).annotate({
    description: "The organization has a subscription of the provider. Absent from an older service.",
  }),
  key: Schema.optionalKey(Schema.Struct({ last4: Schema.String, savedBy: Schema.optionalKey(RenAuth.MemberID) })),
  off: Schema.Array(Schema.String),
}).annotate({ identifier: "InferenceBackend.Settings", description: "An organization’s settings of one provider." })

export const OrganizationSettings = Schema.Record(Schema.String, Settings)
export type OrganizationSettings = typeof OrganizationSettings.Type
