import { describe, expect } from "bun:test"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Space } from "@ren/schema/space"
import { ConfigProvider, Effect, Layer, Redacted } from "effect"
import { FetchHttpClient } from "effect/http"
import { SelfHostLiteLLM } from "../src/inference-backend/self-host-litellm.js"
import { testEffect } from "./lib/effect.js"

const modelInfo = {
  data: [
    {
      model_name: "claude-sonnet-5-5",
      litellm_params: { model: "anthropic/claude-sonnet-5-5" },
      model_info: {
        id: "a1",
        ren: {
          name: "Claude Sonnet 5.5",
          protocol: "anthropic-messages",
          context: 1_000_000,
          output: 128_000,
          efforts: ["low", "medium", "high"],
          input: ["text", "image", "pdf"],
        },
      },
    },
    {
      model_name: "gpt-6-sol",
      litellm_params: { model: "openai/gpt-6-sol" },
      model_info: { id: "b2", ren: { protocol: "openai-responses" } },
    },
    { model_name: "kimi-k3", litellm_params: { model: "openrouter/moonshotai/kimi-k3" }, model_info: { id: "c3" } },
    {
      model_name: "gpt-6-luna",
      litellm_params: { model: "openai/responses/gpt-6-luna" },
      model_info: null,
    },
  ],
}

const litellm = Bun.serve({
  port: 0,
  fetch: (request) =>
    new URL(request.url).pathname === "/model/info" && request.headers.get("authorization") === "Bearer sk-master"
      ? Response.json(modelInfo)
      : new Response(null, { status: 401 }),
})

const it = testEffect(
  Layer.mergeAll(
    FetchHttpClient.layer,
    ConfigProvider.layer(
      ConfigProvider.fromUnknown({
        SELF_HOST_LITELLM_URL: `http://127.0.0.1:${litellm.port}`,
        SELF_HOST_LITELLM_KEY: "sk-master",
        SELF_HOST_LITELLM_BRAIN_URL: "http://litellm:4000",
      }),
    ),
  ),
)

describe("the LiteLLM inference backend", () => {
  it.live(
    "offers LiteLLM's models with the protocol of each, names the chat in the calls to an OpenAI model, and gives brains LiteLLM's key",
    () =>
      Effect.gen(function* () {
        const backend = yield* SelfHostLiteLLM.backend
        expect(backend.baseUrl).toBe("http://litellm:4000/v1")
        expect((yield* backend.providers).map((provider) => provider.auth)).toEqual([[{ _tag: "operator" }]])
        expect((yield* backend.models(SelfHostLiteLLM.id)).models).toEqual([
          {
            id: "claude-sonnet-5-5",
            type: "chat",
            name: "Claude Sonnet 5.5",
            protocol: "anthropic-messages",
            limit: { context: 1_000_000, output: 128_000 },
            efforts: ["low", "medium", "high"],
            input: ["text", "image", "pdf"],
          },
          { id: "gpt-6-sol", type: "chat", protocol: "openai-responses", client: { promptCacheKey: true } },
          { id: "kimi-k3", type: "chat", protocol: "openai-chat" },
          { id: "gpt-6-luna", type: "chat", protocol: "openai-chat", client: { promptCacheKey: true } },
        ])
        const key = yield* backend.mintBrainKey({
          brainId: Brain.ID.create(),
          organizationId: Auth.OrganizationID.create(),
          spaceId: Space.ID.create(),
        })
        expect(Redacted.value(key.key)).toBe("sk-master")
      }),
  )
})
