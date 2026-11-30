export * as RenInferenceBackend from "./ren.js"

import { Config, Effect, Option } from "effect"
import type { InferenceBackend } from "../inference-backend.js"
import { RenInference } from "../ren-inference.js"

export const id = "ren-inference"

export const configured = Effect.map(Config.option(Config.String("REN_INFERENCE_URL")), Option.isSome)

const trimmed = (url: string) => url.replace(/\/+$/u, "")

export const backend = Effect.gen(function* () {
  const brainUrl = trimmed(
    yield* Config.String("REN_INFERENCE_BRAIN_URL").pipe(Config.withDefault(yield* Config.String("REN_INFERENCE_URL"))),
  )
  const inference = yield* RenInference.Service
  return {
    id,
    baseUrl: `${brainUrl}/v1`,
    headers: {},
    // oxlint-disable-next-line ren/no-comments -- The model gateway reads a virtual key from this header when Authorization carries another login.
    keyHeader: "x-litellm-api-key",
    providers: inference.providers,
    models: inference.models,
    mintBrainKey: inference.mintBrainKey,
    settings: inference.settings,
    subscriptions: inference.subscriptions,
    update: inference.update,
    switchModels: inference.switchModels,
    saveKey: inference.saveKey,
    removeKey: inference.removeKey,
    limits: inference.limits,
  } satisfies InferenceBackend.Backend
})
