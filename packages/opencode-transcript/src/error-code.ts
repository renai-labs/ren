export * as ErrorCode from "./error-code.js"

// oxlint-disable typescript/no-misused-spread -- schema types are plain readonly structs; Struct.assign would lose the caller's error type

import { SessionError } from "@ren/schema/session/error"
import { Option, Schema } from "effect"

// oxlint-disable-next-line ren/no-comments -- The model gateway answers the gateway's refusal under `error.provider_specific_fields` on both of its routes.
const Refusal = Schema.Struct({
  code: SessionError.Code,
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

const isCode = Schema.is(SessionError.Code)

// oxlint-disable-next-line ren/no-comments -- The `claude` program passes on only an error's message, so the gateway ends its message with its code.
const fromMessage = (message: string): Option.Option<typeof Refusal.Type> =>
  Option.map(
    Option.fromNullishOr([...message.matchAll(/\(([a-z_]+)\)/gu)].map((match) => match.at(1) ?? "").findLast(isCode)),
    (code) => {
      const resetsAt = instant.exec(message)?.at(0)
      return { code, ...(resetsAt && { resetsAt }) }
    },
  )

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

const retryable = new Set<SessionError.Code>(["seat_unavailable", "ren_unreachable", "provider_down", "rate_limited"])

export const of = <E extends SessionError.Info>(error: E): E => {
  if (error.code) return error
  const refusal = Option.orElse(fromBody(error.response?.body), () => fromMessage(error.message))
  if (Option.isSome(refusal))
    return {
      ...error,
      code: refusal.value.code,
      retry: refusal.value.retry ?? retryable.has(refusal.value.code),
      ...(refusal.value.resetsAt && { resetsAt: refusal.value.resetsAt }),
    }
  const code = byKind[error.type] ?? (error.type.startsWith("compaction.") ? "context_too_long" : undefined)
  return code ? { ...error, code, retry: retryable.has(code) } : error
}
