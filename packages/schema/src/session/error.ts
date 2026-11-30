export * as SessionError from "./error.js"

import { Schema } from "effect"

export const Code = Schema.Literals([
  "out_of_credits",
  "free_limit",
  "subscription_limit",
  "provider_credits",
  "usage_limit",
  "plan_excluded",
  "provider_not_connected",
  "model_off",
  "model_unavailable",
  "auth_lost",
  "subscription_signed_out",
  "provider_blocked",
  "no_access",
  "subscription_inactive",
  "provider_down",
  "rate_limited",
  "seat_unavailable",
  "ren_models_down",
  "ren_unreachable",
  "context_too_long",
  "content_blocked",
  "subscription_unsupported",
]).annotate({ identifier: "SessionError.Code" })
export type Code = typeof Code.Type

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  type: Schema.String,
  message: Schema.String,
  status: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 599 }))),
  response: Schema.optionalKey(Schema.Struct({ body: Schema.String })),
  code: Schema.optionalKey(Code),
  retry: Schema.optionalKey(Schema.Boolean),
  resetsAt: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "SessionError.Info" })
