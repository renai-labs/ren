export * as SelfHostLiteLLM from "./self-host-litellm.js"

import { Models } from "@ren/schema/models"
import { Config, Effect, Option, Redacted, Schedule, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import type { InferenceBackend } from "../inference-backend.js"
import { Primitive } from "../primitive.js"

export const id = "self-host-litellm"

export const configured = Effect.map(Config.option(Config.String("SELF_HOST_LITELLM_URL")), Option.isSome)

// oxlint-disable-next-line ren/no-comments -- Ren's metadata for a model, from model_info.ren in LiteLLM's config.
const Ren = Schema.Struct({
  name: Schema.optionalKey(Schema.NonEmptyString),
  protocol: Schema.optionalKey(Models.Protocol),
  context: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
  output: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
  efforts: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  input: Schema.optionalKey(Schema.Array(Models.Modality)),
})

const ModelInfo = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      model_name: Schema.NonEmptyString,
      litellm_params: Schema.optional(Schema.NullOr(Schema.Struct({ model: Schema.optional(Schema.String) }))),
      model_info: Schema.optional(Schema.NullOr(Schema.Struct({ ren: Schema.optional(Schema.NullOr(Ren)) }))),
    }),
  ),
})

const modelOf = (entry: (typeof ModelInfo.Type)["data"][number]): Models.Info => {
  const ren = entry.model_info?.ren ?? {}
  return {
    id: entry.model_name,
    type: "chat",
    ...(ren.name && { name: ren.name }),
    protocol: ren.protocol ?? "openai-chat",
    ...(ren.context && ren.output && { limit: { context: ren.context, output: ren.output } }),
    ...(ren.efforts && { efforts: ren.efforts }),
    ...(ren.input && { input: ren.input }),
    // oxlint-disable-next-line ren/no-comments -- LiteLLM passes `prompt_cache_key` on to OpenAI, which keeps a chat's prompt cache by it; another upstream may refuse the field.
    ...(entry.litellm_params?.model?.startsWith("openai/") && { client: { promptCacheKey: true } }),
  }
}

const provider: InferenceBackend.Provider = {
  id,
  name: "LiteLLM",
  payer: "customer",
  protocol: "openai-chat",
  auth: [{ _tag: "operator" }],
  models: "shared",
}

const trimmed = (url: string) => url.replace(/\/+$/u, "")

const managedInConfig = () =>
  Effect.fail(new Primitive.Invalid({ message: "This Ren’s models and keys are set in LiteLLM’s config." }))

// oxlint-disable-next-line ren/no-comments -- Models are read once at start; brains use LiteLLM's key, which the egress adds.
export const backend: Effect.Effect<InferenceBackend.Backend, Config.ConfigError, HttpClient.HttpClient> = Effect.gen(
  function* () {
    const config = yield* Config.all({
      url: Config.String("SELF_HOST_LITELLM_URL").pipe(Config.map(trimmed)),
      key: Config.Redacted("SELF_HOST_LITELLM_KEY"),
      brainUrl: Config.option(Config.String("SELF_HOST_LITELLM_BRAIN_URL").pipe(Config.map(trimmed))),
    })
    const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
    const models = yield* http
      .execute(
        HttpClientRequest.get(`${config.url}/model/info`).pipe(
          HttpClientRequest.bearerToken(Redacted.value(config.key)),
        ),
      )
      .pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(ModelInfo)),
        Effect.timeout("10 seconds"),
        Effect.tapError((error) => Effect.logWarning(`LiteLLM at ${config.url} did not list its models yet`, error)),
        Effect.retry({ schedule: Schedule.spaced("2 seconds"), times: 30 }),
        Effect.map((found) => found.data.map(modelOf)),
        Effect.mapError((error) => new Error(`LiteLLM at ${config.url} did not list its models: ${error.message}`)),
        Effect.orDie,
      )
    const listed: InferenceBackend.Listed = {
      revision: Bun.hash(JSON.stringify(models)).toString(16),
      models,
    }
    return {
      id,
      baseUrl: `${Option.getOrElse(config.brainUrl, () => config.url)}/v1`,
      headers: {},
      providers: Effect.succeed([provider]),
      models: () => Effect.succeed(listed),
      mintBrainKey: () => Effect.succeed({ key: config.key }),
      settings: () => Effect.succeed({}),
      subscriptions: () => Effect.succeed([]),
      update: managedInConfig,
      switchModels: managedInConfig,
      saveKey: managedInConfig,
      removeKey: managedInConfig,
      limits: () => Effect.succeed([]),
    } satisfies InferenceBackend.Backend
  },
)
