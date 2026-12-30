import { expect, setDefaultTimeout } from "bun:test"
import { testEffect } from "@ren/executor/testing"
import { Auth } from "@ren/schema/auth"
import type { Models } from "@ren/schema/models"
import { Usage } from "@ren/schema/usage"
import { Effect, Layer } from "effect"
import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ClaudeChat } from "./lib/claude-chat.js"
import { Shared } from "./lib/shared.js"

// oxlint-disable-next-line ren/no-comments -- Some of these start the real `claude`, which takes seconds when other files do the same.
setDefaultTimeout(30_000)

const it = testEffect(Layer.empty)

const stub = Shared.stub()

const ada = Auth.MemberID.create()

const endpoints = (): ReadonlyArray<Models.Endpoint> => [
  {
    id: "openai",
    protocol: "openai-responses",
    baseUrl: stub.url,
    apiKey: Shared.apiKey("stub-key"),
    method: "subscription",
    models: [
      {
        id: "stub-gpt",
        type: "chat",
        protocol: "openai-chat",
        gateway: "seat/openai/stub-gpt",
        limit: { context: 100_000, output: 4000 },
        client: { effortUpdates: false, compaction: "summary", cost: false },
      },
    ],
  },
  {
    protocol: "openai-chat",
    baseUrl: stub.url,
    apiKey: Shared.apiKey("stub-key"),
    keyHeader: "x-gateway-key",
    id: "ren",
    models: [
      {
        id: "anthropic/stub-claude",
        type: "chat",
        protocol: "anthropic-messages",
        gateway: "ren/anthropic/stub-claude",
        runtime: "claude",
        efforts: ["low", "high"],
        limit: { context: 100_000, output: 4000 },
      },
      {
        id: "stub/stub-model",
        type: "chat",
        protocol: "openai-chat",
        gateway: "ren/stub/stub-model",
        limit: { context: 100_000, output: 4000 },
      },
    ],
  },
  {
    id: "anthropic",
    protocol: "anthropic-messages",
    baseUrl: stub.url,
    apiKey: Shared.apiKey("stub-key"),
    method: "subscription",
    models: [
      {
        id: "stub-claude",
        type: "chat",
        protocol: "anthropic-messages",
        gateway: "seat/anthropic/stub-claude",
        runtime: "claude",
        limit: { context: 100_000, output: 4000 },
      },
    ],
  },
]

const chatOn = (endpointId: string, modelId: string) =>
  ClaudeChat.open({ endpoints: endpoints(), endpointId, modelId, ada })

it.live(
  "a Claude model runs on `claude` through the inference service, under Ren's card, with Ren's key as its login and the usage headers that stay the same for the chat",
  () =>
    Effect.gen(function* () {
      const chat = yield* chatOn("ren", "anthropic/stub-claude")
      const script = stub.script({ reply: "hello from claude" })
      yield* chat.send(script.marker)
      const call = yield* Effect.promise(() => script.called())
      yield* chat.idle
      expect({
        path: call.path,
        model: call.body.model,
        key: call.headers.get("x-gateway-key"),
        litellm: call.headers.get("x-litellm-api-key"),
        authorization: call.authorization,
        client: call.headers.get("user-agent")?.split("/")[0],
        session: call.headers.get(Usage.headers.session),
        kind: call.headers.get(Usage.headers.kind),
        member: call.member,
      }).toEqual({
        path: "/v1/messages",
        model: "ren/anthropic/stub-claude",
        key: "Bearer stub-key",
        litellm: null,
        authorization: "Bearer stub-key",
        client: "claude-cli",
        session: chat.sessionId,
        kind: null,
        member: ada,
      })
      const page = yield* chat.harness.chat.messages(chat.sessionId, {})
      expect(JSON.stringify(page)).toContain("hello from claude")
      expect(JSON.stringify(page)).toContain('"providerID":"ren"')
    }),
)

it.live("a Claude chat starts `claude` through the tools' prefix, so it shares the tools' memory cap", () =>
  Effect.gen(function* () {
    const marker = join(yield* Effect.promise(() => mkdtemp(join(tmpdir(), "ren-prefix-"))), "started")
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        process.env.REN_TOOLS_PREFIX = JSON.stringify(["sh", "-c", `echo started >> '${marker}'; exec "$@"`, "sh"])
      }),
      () => Effect.sync(() => delete process.env.REN_TOOLS_PREFIX),
    )
    const chat = yield* chatOn("anthropic", "stub-claude")
    const script = stub.script({ reply: "hello through the prefix" })
    yield* chat.send(script.marker)
    yield* Effect.promise(() => script.called())
    yield* chat.idle
    expect(yield* Effect.promise(() => Bun.file(marker).text())).toContain("started")
  }),
)

it.live("a Claude model on an Anthropic endpoint gets OpenCode's instructions, so it knows its Code Mode tools", () =>
  Effect.gen(function* () {
    const chat = yield* chatOn("anthropic", "stub-claude")
    const script = stub.script({ reply: "hello from claude" })
    yield* chat.send(script.marker)
    const call = yield* Effect.promise(() => script.called())
    yield* chat.idle
    expect(call.system).toContain(
      "# Code Mode\n\nThe tools and namespaces below, and `search`, cannot be called directly",
    )
  }),
)

it.live("a model's client settings reach OpenCode, as a ChatGPT seat model carries them", () =>
  Effect.gen(function* () {
    const chat = yield* chatOn("openai", "stub-gpt")
    const page = yield* chat.server.client.model.list().pipe(Effect.orDie)
    const model = page.data.find((each) => each.providerID === "openai" && each.id === "stub-gpt")
    expect({
      supportsEffortUpdates: model?.compatibility?.supportsEffortUpdates,
      compaction: model?.settings?.compaction,
      cost: model?.cost,
    }).toEqual({ supportsEffortUpdates: false, compaction: { type: "summary" }, cost: [] })
  }),
)
