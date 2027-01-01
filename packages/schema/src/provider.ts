export * as Provider from "./provider.js"

import { Schema } from "effect"
import { InferenceBackend } from "./inference-backend.js"
import { ModelTypes } from "./model-types.js"
import { Models } from "./models.js"
import { RenInference } from "./ren-inference.js"
import { SessionModel } from "./session/model.js"

export interface Key extends Schema.Schema.Type<typeof Key> {}
export const Key = Schema.Struct({
  last4: Schema.String.annotate({ description: "The last 4 characters of the key." }),
  savedBy: Schema.NullOr(RenInference.KeyOwner),
}).annotate({ identifier: "Provider.Key" })

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
  logo: Schema.optionalKey(Schema.String).annotate({ description: "The address of the provider’s logo." }),
  payer: InferenceBackend.Payer,
  builtIn: Schema.Boolean.annotate({
    description: "The provider needs no connection: the deployment holds its credential.",
  }),
  added: Schema.Boolean.annotate({
    description: "The organization added or changed the provider. A built-in provider is always added.",
  }),
  enabled: Schema.Boolean,
  method: Schema.optionalKey(Models.Method).annotate({
    description: "The connection chats use. Absent on a built-in provider.",
  }),
  methods: Schema.Array(Models.Method),
  paste: Schema.optionalKey(Schema.NonEmptyString).annotate({
    description: "What to paste back after signing in with a subscription, in the sign-in page’s words.",
  }),
  signIn: Schema.optionalKey(Schema.NonEmptyString).annotate({
    description: "The label of the button that starts a member’s sign-in, for a provider with the subscription method.",
  }),
  fields: Schema.Array(InferenceBackend.Field),
  key: Schema.NullOr(Key),
  subscriptions: Schema.Array(RenInference.Connection).annotate({
    description: "The members’ subscriptions, for a provider with the subscription method.",
  }),
  modelTypes: Schema.Record(Schema.String, Schema.Int).annotate({
    description:
      "How many of the provider’s models of each type are on; for a provider the organization did not add, how many it offers.",
  }),
  offers: Schema.Array(ModelTypes.Type).annotate({
    description: "The operations available through a confirmed connection to this provider.",
  }),
  canManage: Schema.Boolean.annotate({ description: "True for admins and owners (Providers P7)." }),
}).annotate({
  identifier: "Provider.Info",
  description: "One provider of the inference backends, with the organization’s settings of it.",
})

export interface Page extends Schema.Schema.Type<typeof Page> {}
export const Page = Schema.Struct({
  providers: Schema.Array(Info).annotate({
    description: "Every provider: the built-in ones first, then those the organization added, then the others.",
  }),
}).annotate({ identifier: "Provider.Page" })

export interface UpdateInput extends Schema.Schema.Type<typeof UpdateInput> {}
export const UpdateInput = Schema.Struct({
  enabled: Schema.optional(Schema.Boolean),
  method: Schema.optional(Models.Method),
}).annotate({ identifier: "Provider.UpdateInput" })

export interface KeyInput extends Schema.Schema.Type<typeof KeyInput> {}
export const KeyInput = Schema.Struct({
  fields: Schema.Record(
    Schema.String,
    Schema.RedactedFromValue(Schema.String.check(Schema.isMaxLength(20_000))),
  ).annotate({
    description:
      "The Connect form’s fields. Ren forwards them to the provider’s inference service once and never stores them.",
  }),
}).annotate({ identifier: "Provider.KeyInput" })

export interface Model extends Schema.Schema.Type<typeof Model> {}
export const Model = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
  type: Models.Type,
  input: Schema.Array(Models.Modality).annotate({ description: "What the model reads." }),
  reasoning: Schema.Boolean.annotate({ description: "The model has reasoning efforts." }),
  context: Schema.optional(Schema.Int).annotate({ description: "The context window, in tokens." }),
  released: Schema.optional(Schema.String).annotate({ description: "The release date, such as `2026-10-02`." }),
  price: Schema.optional(Models.Price).annotate({ description: "Absent for a model the organization pays itself." }),
  rate: Schema.optional(Models.Rate).annotate({
    description: "Absent when the price is not known, which is not free.",
  }),
  unconfirmed: Schema.optional(Schema.Literal(true)).annotate({ description: "Listed, but Ren can’t run it yet." }),
  free: Schema.Boolean,
  plans: Schema.optional(Schema.Array(Schema.String)).annotate({
    description: "A subscription model: the organization’s plans that serve it, such as `Max`.",
  }),
  description: Schema.optional(Schema.String).annotate({ description: "The vendor’s one-line description." }),
  enabled: Schema.Boolean,
}).annotate({ identifier: "Provider.Model" })

export interface ModelList extends Schema.Schema.Type<typeof ModelList> {}
export const ModelList = Schema.Struct({
  canManage: Schema.Boolean,
  models: Schema.Array(Model),
}).annotate({
  identifier: "Provider.ModelList",
  description: "A provider’s models and their switches, the latest release first. A new model is always on.",
})

export const Status = Schema.Literals(["limited", "revoked", "unconfirmed", "unsupported", "gone", "off"]).annotate({
  identifier: "Provider.Status",
  description:
    "Why a model can’t do an operation on its connection: `limited` the subscriptions are at their limit, `revoked` they need a new sign-in, `unconfirmed` Ren can’t confirm that it runs there or who pays, `unsupported` the model can’t do it, `gone` the connection no longer lists the model or it is off, `off` the provider is off or not connected.",
})
export type Status = typeof Status.Type

export interface Problem extends Schema.Schema.Type<typeof Problem> {}
export const Problem = Schema.Struct({ status: Status, reason: Schema.NonEmptyString }).annotate({
  identifier: "Provider.Problem",
})

export interface Choice extends Schema.Schema.Type<typeof Choice> {}
export const Choice = Schema.Struct({
  ...SessionModel.Choice.fields,
  payer: InferenceBackend.Payer,
  problem: Schema.optionalKey(Problem).annotate({ description: "Absent when the model can do the operation now." }),
}).annotate({
  identifier: "Provider.Choice",
  description:
    "A model on one connection that can do an operation. A model two connections serve is listed once for each.",
})

export interface ChoicesQuery extends Schema.Schema.Type<typeof ChoicesQuery> {}
export const ChoicesQuery = Schema.Struct({ operation: ModelTypes.Type }).annotate({
  identifier: "Provider.ChoicesQuery",
})

export interface Choices extends Schema.Schema.Type<typeof Choices> {}
export const Choices = Schema.Struct({ models: Schema.Array(Choice) }).annotate({ identifier: "Provider.Choices" })

export interface Default extends Schema.Schema.Type<typeof Default> {}
export const Default = Schema.Struct({
  operation: ModelTypes.Type,
  chosen: Schema.optionalKey(ModelTypes.ModelRef).annotate({
    description: "The organization’s choice. Absent: None, and agents don’t do the operation.",
  }),
  off: Schema.Boolean.annotate({ description: "An admin chose None. False when nobody chose yet." }),
  offered: Schema.Int.annotate({ description: "How many models on connected providers can do the operation now." }),
  choice: Schema.optionalKey(Choice).annotate({ description: "Absent when the connection no longer lists the model." }),
  problem: Schema.optionalKey(Problem).annotate({ description: "Why agents can’t use the choice now." }),
}).annotate({ identifier: "Provider.Default" })

export interface Defaults extends Schema.Schema.Type<typeof Defaults> {}
export const Defaults = Schema.Struct({
  canManage: Schema.Boolean,
  defaults: Schema.Array(Default),
}).annotate({
  identifier: "Provider.Defaults",
  description: "The organization’s model for each operation agents ask for. Ren never runs one on another connection.",
})

export interface DefaultInput extends Schema.Schema.Type<typeof DefaultInput> {}
export const DefaultInput = Schema.Struct({
  model: Schema.NullOr(ModelTypes.ModelRef).annotate({ description: "Null: None, which turns the operation off." }),
}).annotate({ identifier: "Provider.DefaultInput" })

export interface ModelsQuery extends Schema.Schema.Type<typeof ModelsQuery> {}
export const ModelsQuery = Schema.Struct({
  method: Schema.optional(Models.Method).annotate({ description: "The connection. Absent: the one chats use." }),
}).annotate({ identifier: "Provider.ModelsQuery" })

export interface DefaultParams extends Schema.Schema.Type<typeof DefaultParams> {}
export const DefaultParams = Schema.Struct({ operation: ModelTypes.Type }).annotate({
  identifier: "Provider.DefaultParams",
})

export interface ModelListInput extends Schema.Schema.Type<typeof ModelListInput> {}
export const ModelListInput = Schema.Struct({
  models: Schema.Array(Schema.Struct({ id: Schema.NonEmptyString, enabled: Schema.Boolean })),
}).annotate({ identifier: "Provider.ModelListInput" })
