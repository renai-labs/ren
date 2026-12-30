export * as Shared from "./shared.js"

import { BunBrain } from "./bun-brain.js"
import { FakeRen } from "./ren.js"
import { StubModel } from "./stub-model.js"
import { TestToken } from "./token.js"
import { Wrangler } from "./wrangler.js"
import { Brain } from "@ren/schema/brain"
import type { Models } from "@ren/schema/models"
import { Context, DateTime, Effect, Layer, Redacted, Schedule } from "effect"
import type { Harness } from "../../src/harness/harness.js"

export interface Runtime extends Pick<Wrangler.Instance, "url" | "start" | "kill" | "logs" | "dispose"> {
  readonly kind: "bun" | "wrangler"
  readonly ren: FakeRen.Instance
  readonly brain: () => Brain.ID
}

export class Service extends Context.Service<Service, Runtime>()("@ren/brain/test/Shared") {}

export const kind = (): Runtime["kind"] => (process.env.BRAIN_RUNTIME === "wrangler" ? "wrangler" : "bun")

export const make = async (
  options: {
    readonly vars?: Readonly<Record<string, string>>
    readonly worker?: string
    readonly containers?: boolean
  } = {},
): Promise<Runtime> => {
  const runtime = options.worker ? "wrangler" : kind()
  const ren = FakeRen.start()
  ren.models(access())
  const env = { ...vars(), REN_URL: ren.url, ...options.vars }
  if (runtime === "bun") {
    const brain = Brain.ID.create()
    const instance = await BunBrain.make(env, { brain })
    return {
      ...instance,
      kind: runtime,
      ren,
      brain: () => brain,
      dispose: async () => {
        await instance.dispose()
        await ren.stop()
      },
    }
  }
  const instance = await Wrangler.make(env, options.worker, { containers: options.containers ?? false })
  return {
    ...instance,
    kind: runtime,
    ren,
    brain: () => Brain.ID.create(),
    dispose: async () => {
      await instance.dispose()
      await ren.stop()
    },
  }
}

export const layer = Layer.effect(
  Service,
  Effect.acquireRelease(
    Effect.promise(() => make()),
    (instance) => Effect.promise(instance.dispose),
  ),
)

const state: { stub: StubModel.Server | undefined } = {
  stub: undefined,
}

export const stub = () => (state.stub ??= StubModel.start())

export const vars = (baseURL = stub().url, models: Readonly<Record<string, unknown>> = {}) => ({
  ...TestToken.vars,
  ALARM_INTERVAL_MS: "1000",
  PARK_AFTER_MS: "2000",
  OPENCODE_CONFIG: JSON.stringify({
    model: "stub/stub-model",
    providers: {
      stub: {
        package: "@ai-sdk/openai-compatible",
        settings: { baseURL, apiKey: "stub-key" },
        models: {
          "stub-model": { name: "Stub", limit: { context: 100_000, output: 4000 }, variants: [{ id: "high" }] },
          "stub-other": { name: "Stub Other", limit: { context: 100_000, output: 4000 } },
          ...models,
        },
      },
      anthropic: {
        package: "@ai-sdk/anthropic",
        settings: { baseURL },
        models: { "stub-claude": { name: "Stub Claude", limit: { context: 100_000, output: 4000 } } },
      },
    },
  }),
})

const limit = { context: 100_000, output: 4000 }

const endpoints: Readonly<Record<string, Pick<Models.Endpoint, "protocol" | "models">>> = {
  stub: {
    protocol: "openai-chat",
    models: [
      { id: "stub-model", type: "chat", protocol: "openai-chat", name: "Stub", limit },
      { id: "stub-other", type: "chat", protocol: "openai-chat", name: "Stub Other", limit },
    ],
  },
  anthropic: {
    protocol: "anthropic-messages",
    models: [{ id: "stub-claude", type: "chat", protocol: "anthropic-messages", name: "Stub Claude", limit }],
  },
}

export const apiKey = (key: string, expiresAtMs?: number): Models.ApiKey => ({
  key: Redacted.make(key),
  ...(expiresAtMs !== undefined && { expiresAt: DateTime.makeUnsafe(expiresAtMs) }),
})

export const access = (
  apiKeys: Readonly<Record<string, Models.ApiKey>> = { stub: apiKey("stub-key") },
  baseUrl = stub().url,
): Models.Access => ({
  endpoints: Object.entries(apiKeys).map((entry) => ({
    id: entry[0],
    protocol: endpoints[entry[0]]?.protocol ?? "openai-chat",
    baseUrl,
    apiKey: entry[1],
    models: endpoints[entry[0]]?.models ?? [
      { id: "stub-model", type: "chat", protocol: "openai-chat", name: "Stub", limit },
    ],
  })),
})

// oxlint-disable-next-line ren/no-comments -- A catalog change reloads OpenCode's servers in the background; a test that needs the new tools waits for that reload.
export const appsSettled = (instance: Pick<Harness.Instance, "configuration">) =>
  instance.configuration.pipe(
    Effect.repeat({
      until: (all) => all.every((location) => !location.appsReloading),
      schedule: Schedule.spaced("10 millis"),
    }),
    Effect.asVoid,
  )

export const dispose = async () => {
  await state.stub?.stop()
}
