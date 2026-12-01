export * as LiteLLMBackend from "./litellm.js"

import { Models } from "@ren/schema/models"
import { Config, Effect, Option, Redacted, Schedule, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import type { InferenceBackend } from "../inference-backend.js"
import { Primitive } from "../primitive.js"

export const id = "litellm"

export const configured = Effect.map(Config.option(Config.String("LITELLM_URL")), Option.isSome)

// oxlint-disable-next-line ren/no-comments -- What Ren needs of a model, set in LiteLLM's config as model_info.ren; LiteLLM's /model/info gives it back as it is. Without it, a model is a chat model on the OpenAI chat protocol.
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

// oxlint-disable-next-line ren/no-comments -- A self-hosted Ren's models: those of a LiteLLM (LITELLM_URL) that the deployment runs with its own keys. The models are read once at start, so a change to LiteLLM's config needs a restart of Ren. Every brain uses LiteLLM's key, which the egress adds; LITELLM_BRAIN_URL is where brains reach LiteLLM, when it differs from where Ren does.
export const backend: Effect.Effect<InferenceBackend.Backend, Config.ConfigError, HttpClient.HttpClient> = Effect.gen(
  function* () {
    const config = yield* Config.all({
      url: Config.String("LITELLM_URL").pipe(Config.map(trimmed)),
      key: Config.Redacted("LITELLM_KEY"),
      brainUrl: Config.option(Config.String("LITELLM_BRAIN_URL").pipe(Config.map(trimmed))),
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
