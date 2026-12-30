export * as ClaudeRequests from "./claude-requests.js"

import { DateTime, Duration, Effect, Option, Redacted } from "effect"
import { Entry } from "../entry.js"
import { ModelCatalog } from "../model-catalog.js"
import { ModelRefresh } from "../model-refresh.js"
import { ModelStore } from "../model-store.js"

const paths = new Set(["/v1/messages", "/v1/messages/count_tokens"])

const keyLasts = Duration.minutes(10)

const keyFor = Effect.fnUntraced(function* (endpointId: string) {
  const access = yield* (yield* ModelStore.Service).read
  const stored = Option.flatMap(access, (found) =>
    Option.fromNullishOr(found.endpoints.find((endpoint) => endpoint.id === endpointId)?.apiKey),
  )
  const until = DateTime.addDuration(yield* DateTime.now, keyLasts)
  if (Option.exists(stored, (key) => !key.expiresAt || DateTime.isGreaterThan(key.expiresAt, until))) return stored
  const refresh = yield* ModelRefresh.Service
  return yield* refresh(endpointId)
})

// oxlint-disable-next-line ren/no-comments -- A request of `claude`, whose address names the endpoint and whose key is a placeholder. The real key goes in here, outside the container, and the request can go only to an endpoint that runs Claude.
export const forward = Effect.fn("ClaudeRequests.forward")(function* (request: Request) {
  const url = new URL(request.url)
  const [, id = ""] = url.pathname.split("/")
  const path = url.pathname.slice(id.length + 1)
  const catalog = yield* (yield* ModelCatalog.Service).current
  const endpoint = Option.flatMap(catalog, (found) =>
    Option.fromNullishOr(
      found.endpoints.find(
        (each) => each.id === decodeURIComponent(id) && each.models.some((model) => model.runtime === "claude"),
      ),
    ),
  )
  if (Option.isNone(endpoint) || request.method !== "POST" || !paths.has(path))
    return Entry.forbidden("Claude can only ask its models")
  const key = yield* keyFor(endpoint.value.id)
  if (Option.isNone(key)) return Entry.forbidden("The key for this model has expired")
  const headers = new Headers(request.headers)
  const bearer = `Bearer ${Redacted.value(key.value.key)}`
  for (const name of ["host", "x-api-key", "cookie"]) headers.delete(name)
  for (const [name, value] of Object.entries(endpoint.value.headers ?? {})) headers.set(name, value)
  headers.set("authorization", bearer)
  if (endpoint.value.keyHeader) headers.set(endpoint.value.keyHeader, bearer)
  const target = `${endpoint.value.baseUrl.replace(/\/v1\/?$/u, "")}${path}${url.search}`
  return yield* Effect.promise(() =>
    fetch(target, { method: "POST", headers, body: request.body, redirect: "manual", signal: request.signal }),
  )
})
