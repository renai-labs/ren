export * as ErrorCode from "./error-code.js"

// oxlint-disable typescript/no-misused-spread -- schema types are plain readonly structs; Struct.assign would lose the caller's error type

import { SessionError } from "@ren/schema/session/error"
import { Option, Schema } from "effect"

// oxlint-disable-next-line ren/no-comments -- Providers §9.4: the gateway's refusal codes (`gate.py`, `seat.py`) in Ren's words.
const gateway: Readonly<Record<string, SessionError.Code>> = {
  insufficient_credits: "out_of_credits",
  free_limit_reached: "free_limit",
  subscription_limit_reached: "subscription_limit",
  provider_credits_exhausted: "provider_credits",
  subscription_model_unsupported: "plan_excluded",
  provider_not_connected: "provider_not_connected",
  model_off: "model_off",
  entry_untagged: "model_unavailable",
  subscription_signed_out: "subscription_signed_out",
  subscription_blocked: "provider_blocked",
  provider_blocked: "provider_blocked",
  provider_unavailable: "provider_down",
  reasoning_refused: "provider_down",
  seat_unavailable: "seat_unavailable",
  ren_upstream_unavailable: "ren_models_down",
  inference_unavailable: "ren_unreachable",
  budget_unreadable: "ren_unreachable",
  context_window_exceeded: "context_too_long",
  subscription_request_unsupported: "subscription_unsupported",
}

// oxlint-disable-next-line ren/no-comments -- The gateway's refusal, `{ error: { code, retry?, resetsAt? } }`, which the model gateway answers under `error.provider_specific_fields` on both of its routes.
const Refusal = Schema.Struct({
  code: Schema.String,
  retry: Schema.optionalKey(Schema.Boolean),
  resetsAt: Schema.optionalKey(Schema.String),
})
const decodeBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ error: Schema.Struct({ provider_specific_fields: Schema.Struct({ error: Refusal }) }) }),
  ),
)

const fromBody = (body: string | undefined) =>
  Option.map(decodeBody(body), (decoded) => decoded.error.provider_specific_fields.error)

const instant = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})/u

// oxlint-disable-next-line ren/no-comments -- A brain's own refusal names Ren's code at the end of its message (`BrainSettings.unavailable`).
const isCode = Schema.is(SessionError.Code)

// oxlint-disable-next-line ren/no-comments -- The `claude` program passes on only an error's message, in its own words around the gateway's; the gateway ends its message with its code and names the reset in it.
const fromMessage = (message: string): Option.Option<typeof Refusal.Type> =>
  Option.map(
    Option.fromNullishOr(
      [...message.matchAll(/\(([a-z_]+)\)/gu)]
        .map((match) => match.at(1) ?? "")
        .findLast((code) => code in gateway || isCode(code)),
    ),
    (code) => {
      const resetsAt = instant.exec(message)?.at(0)
      return { code, ...(resetsAt && { resetsAt }) }
    },
  )

// oxlint-disable-next-line ren/no-comments -- A vendor's own answer, for calls on an organization's key or subscription: what it says, then OpenCode's kind of error. Every call reaches its model through Ren's gateway, so a lost connection is Ren's; a quota is the provider account's, since Ren's own upstream answers with the gateway's code.
const byText: ReadonlyArray<{ readonly matches: RegExp; readonly code: SessionError.Code }> = [
  {
    matches: /credit balance|insufficient[_ ]quota|exceeded your current quota|budget[\s\S]*exceed/iu,
    code: "provider_credits",
  },
  { matches: /usage limit|weekly limit|plan limit/iu, code: "usage_limit" },
  {
    matches:
      /not supported when using .* account|not included in your plan|your plan does not|not available on your plan/iu,
    code: "plan_excluded",
  },
  { matches: /do not have access to it|does not have access to (the )?model/iu, code: "no_access" },
  { matches: /model_not_found|does not exist|no such model|model not found/iu, code: "model_unavailable" },
  { matches: /context length|context window|too long|maximum context/iu, code: "context_too_long" },
  { matches: /subscription[\s\S]*(inactive|expired|cancel|not active|payment)/iu, code: "subscription_inactive" },
  { matches: /APIConnectionError|payload is not completed/iu, code: "provider_down" },
]

const byKind: Readonly<Record<string, SessionError.Code>> = {
  "provider.quota": "provider_credits",
  "provider.rate-limit": "rate_limited",
  "provider.auth": "auth_lost",
  "provider.no-route": "model_unavailable",
  "provider.content-filter": "content_blocked",
  "provider.timeout": "provider_down",
  "provider.internal": "provider_down",
  "provider.transport": "ren_unreachable",
}

// oxlint-disable-next-line ren/no-comments -- Final unless the gateway or the kind of error says the same call may work again.
const retryable = new Set<SessionError.Code>(["seat_unavailable", "ren_unreachable", "provider_down", "rate_limited"])

// oxlint-disable-next-line ren/no-comments -- Names what went wrong: the gateway's refusal first (its body, else the end of its message), then the vendor's answer. An error Ren cannot name keeps no code.
export const of = <E extends SessionError.Info>(error: E): E => {
  if (error.code) return error
  const refusal = Option.orElse(fromBody(error.response?.body), () => fromMessage(error.message))
  const named = Option.flatMap(refusal, (found) =>
    Option.map(Option.fromNullishOr(gateway[found.code] ?? (isCode(found.code) ? found.code : undefined)), (code) => ({
      ...found,
      code,
    })),
  )
  if (Option.isSome(named))
    return {
      ...error,
      code: named.value.code,
      retry: named.value.retry ?? retryable.has(named.value.code),
      ...(named.value.resetsAt && { resetsAt: named.value.resetsAt }),
    }
  const code =
    byText.find((rule) => rule.matches.test(error.message))?.code ??
    byKind[error.type] ??
    (error.type.startsWith("compaction.") ? "context_too_long" : undefined)
  return code ? { ...error, code, retry: retryable.has(code) } : error
}
