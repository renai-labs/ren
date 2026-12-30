export * as ModelAccess from "./model-access.js"

import { ModelsNotConfiguredError } from "@ren/brain-api/errors"
import { DateTime, Effect, Option } from "effect"
import { Brain } from "./brain.js"
import { CurrentToken } from "./current-token.js"
import { HotReload } from "./hot-reload.js"
import { ModelCatalog } from "./model-catalog.js"
import { ModelStore } from "./model-store.js"

// oxlint-disable-next-line ren/no-comments -- A brain without a valid brain token or without a model list pulls and reads the models at once, then answers.
const check = Effect.gen(function* () {
  const models = yield* ModelCatalog.Service
  const info = yield* Brain.Info
  const brainToken = yield* CurrentToken.Service
  if (info.vars.REN_URL && !(yield* brainToken.isValid))
    return Option.some(new ModelsNotConfiguredError({ message: "The brain’s token is missing or expired" }))
  const catalog = yield* models.current
  if (Option.isNone(catalog) || catalog.value.endpoints.length === 0)
    return Option.some(new ModelsNotConfiguredError({ message: "The brain has no model list: Ren sent none" }))
  const store = yield* ModelStore.Service
  const now = yield* DateTime.now
  const expired = Option.getOrUndefined(yield* store.read)?.endpoints.find((endpoint) =>
    Option.fromNullishOr(endpoint.apiKey.expiresAt).pipe(
      Option.exists((expiresAt) => DateTime.isLessThanOrEqualTo(expiresAt, now)),
    ),
  )
  if (expired?.apiKey.expiresAt)
    return Option.some(
      new ModelsNotConfiguredError({
        message: `The key for endpoint ${expired.id} expired at ${DateTime.formatIso(expired.apiKey.expiresAt)}`,
      }),
    )
  return Option.none()
})

export const ensure = Effect.gen(function* () {
  if (Option.isNone(yield* check)) return
  const hotReload = yield* HotReload.Service
  yield* hotReload.pull
  const harness = yield* Brain.acquire
  yield* harness.refreshModels
  const again = yield* check
  if (Option.isSome(again)) return yield* again.value
})
