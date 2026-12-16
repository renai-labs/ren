import { describe, expect } from "bun:test"
import { PgClient } from "@effect/sql-pg"
import { Testing } from "@ren/db/testing"
import { ConfigProvider, Effect, Exit, Layer, Queue, Redacted } from "effect"
import type { SqlError } from "effect/sql/SqlError"
import { Access } from "../src/access.js"
import { BrainPush } from "../src/brain-push.js"
import { Billing } from "../src/billing.js"
import { ModelLists } from "../src/model-lists.js"
import { InferenceBackend } from "../src/inference-backend.js"
import type { Provider } from "@ren/schema/provider"
import { ProviderSettings } from "../src/provider-settings.js"
import { RenInference } from "../src/ren-inference.js"
import { testEffect } from "./lib/effect.js"
import { TestInferenceBackend } from "./lib/inference-backend.js"
import { Seed } from "./lib/seed.js"

const it = testEffect(Testing.layer)

const secret = "good-own-key-never-stored-9f2c"

const fields = (value: string) => ({ apiKey: Redacted.make(value) })

const groq = TestInferenceBackend.provider("groq", {
  name: "Groq",
  payer: "customer",
  auth: [{ _tag: "key", fields: [{ name: "apiKey", label: "API key", secret: true }] }],
})

const listening = Effect.gen(function* () {
  const pg = yield* PgClient.PgClient
  const notifications = yield* pg.listen(BrainPush.channel)
  const until = (found: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<string>, SqlError> =>
    Queue.take(notifications).pipe(
      Effect.flatMap((next) => (next.payload === "barrier" ? Effect.succeed(found) : until([...found, next.payload]))),
    )
  return { collect: pg.notify(BrainPush.channel, "barrier").pipe(Effect.andThen(until([])), Effect.orDie) }
})

const setup = Effect.gen(function* () {
  const test = yield* TestInferenceBackend.make({ providers: [TestInferenceBackend.provider("ren"), groq] })
  yield* test.setModels("ren", {
    revision: "1",
    models: [
      { ...TestInferenceBackend.model("vendor/one"), gateway: "ren/vendor/one" },
      { ...TestInferenceBackend.model("vendor/two"), gateway: "ren/vendor/two" },
    ],
  })
  yield* test.setModels("groq", {
    revision: "1",
    models: [{ ...TestInferenceBackend.model("llama-5"), gateway: "groq/llama-5" }],
  })
  const organizationId = yield* Seed.organization()
  const other = yield* Seed.organization()
  const context = yield* Layer.build(
    ProviderSettings.layer.pipe(
      Layer.provideMerge(ModelLists.layer.pipe(Layer.provide(Billing.layerNone))),
      Layer.provideMerge(InferenceBackend.layer([Effect.succeed(test.backend)])),
      Layer.provideMerge(Access.layer),
      Layer.provide(RenInference.layerNone),
    ),
  )
  const lists = yield* ModelLists.Service.pipe(Effect.provideContext(context))
  return {
    test,
    organizationId,
    other,
    admin: yield* Seed.actor(organizationId, "admin"),
    member: yield* Seed.actor(organizationId, "member"),
    lists,
    providers: yield* ProviderSettings.Service.pipe(Effect.provideContext(context)),
  }
})

const providersOf = (entries: ReadonlyArray<ModelLists.Entry>) =>
  entries.map((entry) => [entry.id, entry.models.map((model) => model.id)])

describe("ProviderSettings (Providers P7, P17, P29)", () => {
  it.live("a member sees the page and is refused every change; the inference service hears nothing", () =>
    Effect.gen(function* () {
      const found = yield* setup
      const page = yield* found.providers.page(found.member)
      expect(
        page.providers.map((each) => [each.id, each.builtIn, each.added, each.modelTypes, each.canManage]),
      ).toEqual([
        ["ren", true, true, { chat: 2 }, false],
        ["groq", false, false, {}, false],
      ])
      const changes: ReadonlyArray<Effect.Effect<unknown, ProviderSettings.Failure>> = [
        found.providers.update(found.member, "ren", { enabled: false }),
        found.providers.saveKey(found.member, "groq", fields(secret)),
        found.providers.removeKey(found.member, "groq"),
        found.providers.updateModels(found.member, "ren", { models: [{ id: "ren/vendor/two", enabled: false }] }),
      ]
      for (const change of changes) expect((yield* Effect.flip(change))._tag).toBe("Primitive.Forbidden")
      expect(yield* found.test.backend.settings(found.organizationId)).toEqual({})
      expect(yield* found.test.keyOf("groq", found.organizationId)).toBeUndefined()
    }),
  )

  it.live(
    "a refused key saves nothing; a saved key reaches only the inference service, and Ren keeps its last 4 characters",
    () =>
      Effect.gen(function* () {
        const found = yield* setup
        const refused = yield* Effect.flip(found.providers.saveKey(found.admin, "groq", fields("bad-key")))
        expect(refused).toMatchObject({ _tag: "Primitive.Invalid", message: "Invalid API Key" })
        expect((yield* found.providers.page(found.admin)).providers.map((each) => [each.id, each.added])).toEqual([
          ["ren", true],
          ["groq", false],
        ])

        yield* found.providers.saveKey(found.admin, "groq", fields(secret))
        const page = yield* found.providers.page(found.admin)
        expect(page.providers.find((each) => each.id === "groq")).toMatchObject({
          enabled: true,
          method: "key",
          key: { last4: "9f2c" },
          added: true,
          modelTypes: { chat: 1 },
        })
        expect(yield* found.test.keyOf("groq", found.organizationId)).toBe(secret)
        const pg = yield* PgClient.PgClient
        const tables = yield* pg<{
          readonly table_name: string
        }>`select table_name from information_schema.tables where table_schema = 'public'`
        for (const row of tables) {
          const hits = yield* pg<{
            readonly count: number
          }>`select count(*)::int as count from ${pg(row.table_name)} t where t::text like ${`%${secret}%`}`
          expect([row.table_name, hits.at(0)?.count]).toEqual([row.table_name, 0])
        }
      }),
  )

  it.live(
    "a saved key adds the provider's models; the provider off removes them; each change notifies only its organization",
    () =>
      Effect.gen(function* () {
        const found = yield* setup
        const listener = yield* listening
        yield* listener.collect
        yield* found.providers.saveKey(found.admin, "groq", fields(secret))
        expect(providersOf(yield* found.lists.list(found.organizationId))).toEqual([
          ["ren", ["vendor/one", "vendor/two"]],
          ["groq", ["llama-5"]],
        ])
        expect(yield* listener.collect).toEqual([`org:${found.organizationId}`])

        yield* found.providers.update(found.admin, "groq", { enabled: false })
        expect((yield* found.test.backend.settings(found.organizationId)).groq).toMatchObject({
          enabled: false,
          off: [],
          key: { last4: "9f2c" },
        })
        expect(providersOf(yield* found.lists.list(found.organizationId))).toEqual([
          ["ren", ["vendor/one", "vendor/two"]],
        ])
        expect(yield* listener.collect).toEqual([`org:${found.organizationId}`])
        expect(providersOf(yield* found.lists.list(found.other))).toEqual([["ren", ["vendor/one", "vendor/two"]]])
      }),
  )

  it.live("a provider that is on without a key never reaches the organization's list", () =>
    Effect.gen(function* () {
      const found = yield* setup
      yield* found.providers.update(found.admin, "groq", { enabled: true })
      expect((yield* found.test.backend.settings(found.organizationId)).groq).toMatchObject({ enabled: true })
      expect(providersOf(yield* found.lists.list(found.organizationId))).toEqual([
        ["ren", ["vendor/one", "vendor/two"]],
      ])
    }),
  )

  it.live(
    "a provider's models list the vendor's order first, then the latest release, and a model with neither last",
    () =>
      Effect.gen(function* () {
        const found = yield* setup
        yield* found.test.setModels("groq", {
          revision: "2",
          models: [
            { ...TestInferenceBackend.model("undated"), gateway: "groq/undated" },
            { ...TestInferenceBackend.model("older"), gateway: "groq/older", released: "2025-01-23" },
            { ...TestInferenceBackend.model("newest"), gateway: "groq/newest", released: "2026-10-02" },
            { ...TestInferenceBackend.model("second"), gateway: "groq/second", rank: 2, released: "2024-01-01" },
            { ...TestInferenceBackend.model("first"), gateway: "groq/first", rank: 1 },
          ],
        })
        const listed = yield* found.providers.models(found.member, "groq")
        expect(listed.models.map((model) => model.id)).toEqual([
          "groq/first",
          "groq/second",
          "groq/newest",
          "groq/older",
          "groq/undated",
        ])
      }),
  )

  it.live("a model switched off leaves only its organization's list, after the inference service heard it", () =>
    Effect.gen(function* () {
      const found = yield* setup
      yield* found.providers.updateModels(found.admin, "ren", { models: [{ id: "ren/vendor/two", enabled: false }] })
      const after = yield* found.providers.models(found.admin, "ren")
      expect(after.models.map((model) => [model.id, model.enabled])).toEqual([
        ["ren/vendor/one", true],
        ["ren/vendor/two", false],
      ])
      expect((yield* found.test.backend.settings(found.organizationId)).ren).toEqual({
        enabled: true,
        off: ["ren/vendor/two"],
      })
      expect(providersOf(yield* found.lists.list(found.organizationId))).toEqual([["ren", ["vendor/one"]]])
      expect(providersOf(yield* found.lists.list(found.other))).toEqual([["ren", ["vendor/one", "vendor/two"]]])

      yield* found.providers.update(found.admin, "ren", { enabled: false })
      expect(yield* found.lists.list(found.organizationId)).toEqual([])
    }),
  )

  it.live("a model the provider does not list is refused, and the inference service hears nothing", () =>
    Effect.gen(function* () {
      const found = yield* setup
      const refused = yield* Effect.flip(
        found.providers.updateModels(found.admin, "ren", { models: [{ id: "ren/vendor/gone", enabled: false }] }),
      )
      expect(refused).toMatchObject({ _tag: "Primitive.Invalid", message: "Unknown models: ren/vendor/gone." })
      expect(yield* found.test.backend.settings(found.organizationId)).toEqual({})
    }),
  )

  it.live("a default model that is not <provider>/<model> stops Ren at start, not at each signup", () =>
    Effect.gen(function* () {
      const test = yield* TestInferenceBackend.make({ providers: [TestInferenceBackend.provider("ren")] })
      const built = yield* Effect.exit(
        Layer.build(
          ProviderSettings.layer.pipe(
            Layer.provideMerge(ModelLists.layer.pipe(Layer.provide(Billing.layerNone))),
            Layer.provideMerge(InferenceBackend.layer([Effect.succeed(test.backend)])),
            Layer.provideMerge(Access.layer),
            Layer.provide(RenInference.layerNone),
            Layer.provide(ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ REN_DEFAULT_MODEL: "default-model" }))),
          ),
        ),
      )
      expect(Exit.isFailure(built)).toBe(true)
    }),
  )
})

const openai = TestInferenceBackend.provider("openai", {
  name: "OpenAI",
  payer: "customer",
  auth: [
    { _tag: "key", fields: [{ name: "apiKey", label: "API key", secret: true }] },
    { _tag: "subscription", signIn: "Sign in", paste: "code" },
  ],
  models: "organization",
})

const image = (id: string, gateway: string, edits?: true) => ({
  ...TestInferenceBackend.model(id),
  type: "image" as const,
  protocol: "openai-images" as const,
  gateway,
  ...(edits && { edits }),
})

const seat = (availability: "ready" | "limited", availableAt: string | null = null) => ({
  id: `seat-${availability}`,
  label: "Design team",
  providerName: "OpenAI",
  providerId: "openai",
  iconUrl: "",
  status: { label: availability, tone: "ok" as const },
  availability,
  availableAt,
  canReconnect: false,
  canManage: true,
  limits: [],
})

const withMedia = Effect.gen(function* () {
  const found = yield* setup
  const test = yield* TestInferenceBackend.make({ providers: [TestInferenceBackend.provider("ren"), openai] })
  yield* test.setModels("ren", { revision: "1", models: [image("openai/gpt-image-2", "ren/openai/gpt-image-2", true)] })
  yield* test.setModels(
    "openai",
    { revision: "1", models: [image("gpt-image-2", "openai/gpt-image-2", true), image("dall-e-3", "openai/dall-e-3")] },
    found.organizationId,
    "key",
  )
  yield* test.setModels(
    "openai",
    { revision: "1", models: [image("gpt-image-2", "seat/openai/gpt-image-2")] },
    found.organizationId,
    "subscription",
  )
  yield* test.setSettings(found.organizationId, "openai", {
    enabled: true,
    method: "key",
    allowed: ["key", "subscription"],
    key: { last4: "4f2a" },
    off: [],
  })
  const context = yield* Layer.build(
    ProviderSettings.layer.pipe(
      Layer.provideMerge(ModelLists.layer.pipe(Layer.provide(Billing.layerNone))),
      Layer.provideMerge(InferenceBackend.layer([Effect.succeed(test.backend)])),
      Layer.provideMerge(Access.layer),
      Layer.provide(RenInference.layerNone),
    ),
  )
  return { ...found, test, providers: yield* ProviderSettings.Service.pipe(Effect.provideContext(context)) }
})

const routeOf = (found: Provider.Default | undefined) => [
  found?.chosen?.providerId,
  found?.chosen?.modelId,
  found?.problem?.status,
]

describe("ProviderSettings defaults (#733)", () => {
  it.live("a model served by two connections is listed once for each, with who pays and why it can't edit", () =>
    Effect.gen(function* () {
      const found = yield* withMedia
      const listed = yield* found.providers.choices(found.member, "image_edit")
      expect(listed.models.map((each) => [each.providerID, each.id, each.payer, each.problem?.status])).toEqual([
        ["ren", "openai/gpt-image-2", "ren", undefined],
        ["openai", "gpt-image-2", "customer", undefined],
        ["openai", "dall-e-3", "customer", "unsupported"],
        ["openai:subscription", "gpt-image-2", "customer", "unsupported"],
      ])
    }),
  )

  it.live("different models for making and editing images persist; one that can't edit is refused for edits", () =>
    Effect.gen(function* () {
      const found = yield* withMedia
      yield* found.providers.setDefault(found.admin, "image_generation", {
        providerId: "openai:subscription",
        modelId: "gpt-image-2",
      })
      yield* found.providers.setDefault(found.admin, "image_edit", { providerId: "openai", modelId: "gpt-image-2" })
      const refused = yield* Effect.flip(
        found.providers.setDefault(found.admin, "image_edit", { providerId: "openai", modelId: "dall-e-3" }),
      )
      expect(refused._tag).toBe("Primitive.Invalid")
      const forbidden = yield* Effect.flip(found.providers.setDefault(found.member, "image_edit", undefined))
      expect(forbidden._tag).toBe("Primitive.Forbidden")
      const defaults = (yield* found.providers.defaults(found.member)).defaults
      expect(routeOf(defaults.find((each) => each.operation === "image_generation"))).toEqual([
        "openai:subscription",
        "gpt-image-2",
        undefined,
      ])
      expect(routeOf(defaults.find((each) => each.operation === "image_edit"))).toEqual([
        "openai",
        "gpt-image-2",
        undefined,
      ])
    }),
  )

  it.live("the first defaults of an organization saved at the same time all persist", () =>
    Effect.gen(function* () {
      const found = yield* withMedia
      const saved = yield* Effect.forEach(
        Array.from({ length: 10 }),
        () =>
          Effect.gen(function* () {
            const organizationId = yield* Seed.organization()
            const admin = yield* Seed.actor(organizationId, "admin")
            yield* found.test.setModels(
              "openai",
              { revision: "1", models: [image("gpt-image-2", "openai/gpt-image-2", true)] },
              organizationId,
              "key",
            )
            yield* found.test.setSettings(organizationId, "openai", {
              enabled: true,
              method: "key",
              key: { last4: "4f2a" },
              off: [],
            })
            yield* Effect.all(
              (["image_generation", "image_edit"] as const).map((operation) =>
                found.providers.setDefault(admin, operation, { providerId: "openai", modelId: "gpt-image-2" }),
              ),
              { concurrency: "unbounded" },
            )
            return (yield* found.providers.defaults(admin)).defaults.filter((each) => each.chosen && !each.byRen).length
          }),
        { concurrency: "unbounded" },
      )
      expect(saved).toEqual(Array.from({ length: 10 }, () => 2))
    }),
  )

  it.live("a default whose connection is no longer allowed keeps its choice and says why", () =>
    Effect.gen(function* () {
      const found = yield* withMedia
      yield* found.providers.setDefault(found.admin, "image_edit", { providerId: "openai", modelId: "gpt-image-2" })
      yield* found.providers.update(found.admin, "openai", { allowed: ["subscription"] })
      const edit = (yield* found.providers.defaults(found.admin)).defaults.find(
        (each) => each.operation === "image_edit",
      )
      expect(routeOf(edit)).toEqual(["openai", "gpt-image-2", "off"])
      expect(edit?.choice).toBeUndefined()
    }),
  )

  it.live("a default on subscriptions that are all at their limit is limited until the first one frees", () =>
    Effect.gen(function* () {
      const found = yield* withMedia
      yield* found.providers.setDefault(found.admin, "image_generation", {
        providerId: "openai:subscription",
        modelId: "gpt-image-2",
      })
      yield* found.test.setSubscriptions([seat("limited", "2026-12-17T14:00:00.000Z")])
      const limited = (yield* found.providers.defaults(found.admin)).defaults.find(
        (each) => each.operation === "image_generation",
      )
      expect(routeOf(limited)).toEqual(["openai:subscription", "gpt-image-2", "limited"])
      yield* found.test.setSubscriptions([seat("limited"), seat("ready")])
      const ready = (yield* found.providers.defaults(found.admin)).defaults.find(
        (each) => each.operation === "image_generation",
      )
      expect(ready?.problem).toBeUndefined()
    }),
  )
})
