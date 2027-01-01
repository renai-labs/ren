import { describe, expect } from "bun:test"
import { PgClient } from "@effect/sql-pg"
import { Testing } from "@ren/db/testing"
import { eq } from "drizzle-orm"
import { ConfigProvider, Deferred, Effect, Exit, Fiber, Layer, Queue, Redacted } from "effect"
import type { SqlError } from "effect/sql/SqlError"
import { Access } from "../src/access.js"
import { BrainPush } from "../src/brain-push.js"
import { Billing } from "../src/billing.js"
import { ModelLists } from "../src/model-lists.js"
import { InferenceBackend } from "../src/inference-backend.js"
import { Database } from "@ren/db/database"
import { ModelTypes } from "@ren/schema/model-types"
import type { Provider } from "@ren/schema/provider"
import { SettingsRows } from "../src/settings/rows.js"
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
  modelTypes: { video: 1, image: 1 },
  operations: ["image_generation"],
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
        ["groq", false, false, { video: 1, image: 1 }, false],
      ])
      expect(page.providers.find((each) => each.id === "groq")?.offers).toEqual(["image_generation"])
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

const both = { enabled: true, method: "subscription" as const, subscribed: true, key: { last4: "4f2a" }, off: [] }

const withMedia = Effect.gen(function* () {
  const found = yield* setup
  const test = yield* TestInferenceBackend.make({ providers: [TestInferenceBackend.provider("ren"), openai] })
  yield* test.setModels("ren", { revision: "1", models: [image("gpt-image-2", "ren/gpt-image-2", true)] })
  yield* test.setModels(
    "openai",
    {
      revision: "1",
      models: [
        TestInferenceBackend.model("gpt-6"),
        image("gpt-image-2", "openai/gpt-image-2", true),
        image("dall-e-3", "openai/dall-e-3"),
        { ...image("unproven", "openai/unproven", true), unconfirmed: true as const },
      ],
    },
    found.organizationId,
    "key",
  )
  yield* test.setModels(
    "openai",
    {
      revision: "1",
      models: [TestInferenceBackend.model("gpt-6"), image("gpt-image-2", "seat/openai/gpt-image-2")],
    },
    found.organizationId,
    "subscription",
  )
  yield* test.setSettings(found.organizationId, "openai", both)
  const context = yield* Layer.build(
    ProviderSettings.layer.pipe(
      Layer.provideMerge(ModelLists.layer.pipe(Layer.provide(Billing.layerNone))),
      Layer.provideMerge(InferenceBackend.layer([Effect.succeed(test.backend)])),
      Layer.provideMerge(Access.layer),
      Layer.provide(RenInference.layerNone),
    ),
  )
  const providers = yield* ProviderSettings.Service.pipe(Effect.provideContext(context))
  return {
    ...found,
    test,
    providers,
    lists: yield* ModelLists.Service.pipe(Effect.provideContext(context)),
    defaultFor: (operation: ModelTypes.Type) =>
      Effect.map(providers.defaults(found.member), (page) =>
        page.defaults.find((each) => each.operation === operation),
      ),
    store: (defaultModels: ModelTypes.Defaults) =>
      Effect.flatMap(Database.Service, (database) =>
        SettingsRows.updateDefaultModels(database, found.organizationId, () => defaultModels),
      ),
  }
})

const routeOf = (found: Provider.Default | undefined) => [
  found?.chosen?.providerId,
  found?.chosen?.modelId,
  found?.problem?.status,
]

const onKey = { providerId: "openai:key", modelId: "gpt-image-2" }
const onSubscription = { providerId: "openai:subscription", modelId: "gpt-image-2" }

describe("ProviderSettings defaults", () => {
  it.live("an organization with nothing connected sees every operation, all off", () =>
    Effect.gen(function* () {
      const found = yield* setup
      const page = yield* found.providers.defaults(found.member)
      expect(page.defaults.map((each) => [each.operation, each.chosen, each.off, each.offered])).toEqual([
        ["image_generation", undefined, false, 0],
        ["image_edit", undefined, false, 0],
        ["video_generation", undefined, false, 0],
        ["audio_speech", undefined, false, 0],
        ["audio_transcription", undefined, false, 0],
        ["decisions", undefined, false, 0],
      ])
    }),
  )

  it.live("a picker offers each connected payer’s model once, and never Ren credits or a model that can’t run", () =>
    Effect.gen(function* () {
      const found = yield* withMedia
      const offered = (operation: ModelTypes.Type) =>
        Effect.map(found.providers.choices(found.member, operation), (listed) =>
          listed.models.map((each) => `${each.providerID}/${each.id}`),
        )
      expect(yield* offered("image_generation")).toEqual([
        "openai:key/gpt-image-2",
        "openai:key/dall-e-3",
        "openai:subscription/gpt-image-2",
      ])
      expect(yield* offered("image_edit")).toEqual(["openai:key/gpt-image-2"])
      expect(yield* found.defaultFor("image_edit")).toEqual({ operation: "image_edit", off: false, offered: 1 })
    }),
  )

  it.live(
    "a model that can’t do the work, isn’t proven, or runs on Ren credits is refused; a member chooses nothing",
    () =>
      Effect.gen(function* () {
        const found = yield* withMedia
        const refused = (chosen: ModelTypes.ModelRef) =>
          Effect.map(Effect.flip(found.providers.setDefault(found.admin, "image_edit", chosen)), (error) => error._tag)
        expect(yield* refused({ providerId: "openai:key", modelId: "dall-e-3" })).toBe("Primitive.Invalid")
        expect(yield* refused({ providerId: "openai:key", modelId: "unproven" })).toBe("Primitive.Invalid")
        expect(yield* refused({ providerId: "ren", modelId: "gpt-image-2" })).toBe("Primitive.Invalid")
        expect((yield* Effect.flip(found.providers.setDefault(found.member, "image_edit", null)))._tag).toBe(
          "Primitive.Forbidden",
        )
      }),
  )

  it.live("each operation keeps its own payer, and what chats use changes none of them", () =>
    Effect.gen(function* () {
      const found = yield* withMedia
      yield* found.providers.setDefault(found.admin, "image_generation", onSubscription)
      yield* found.providers.setDefault(found.admin, "image_edit", onKey)
      yield* found.providers.update(found.admin, "openai", { method: "key" })
      expect(routeOf(yield* found.defaultFor("image_generation"))).toEqual([
        "openai:subscription",
        "gpt-image-2",
        undefined,
      ])
      expect(routeOf(yield* found.defaultFor("image_edit"))).toEqual(["openai:key", "gpt-image-2", undefined])
    }),
  )

  it.live("None stays off through a reconnect and a new model", () =>
    Effect.gen(function* () {
      const found = yield* withMedia
      yield* found.providers.setDefault(found.admin, "image_edit", onKey)
      yield* found.providers.setDefault(found.admin, "image_edit", null)
      yield* found.providers.saveKey(found.admin, "openai", fields(secret))
      expect(yield* found.defaultFor("image_edit")).toEqual({ operation: "image_edit", off: true, offered: 1 })
    }),
  )

  it.live("a saved choice survives its key: it is blocked with the reason, then works again with a new key", () =>
    Effect.gen(function* () {
      const found = yield* withMedia
      yield* found.providers.setDefault(found.admin, "image_edit", onKey)
      yield* found.providers.removeKey(found.admin, "openai")
      const page = yield* found.providers.page(found.admin)
      expect(page.providers.find((each) => each.id === "openai")?.modelTypes).toEqual({ chat: 1, image: 1 })
      const blocked = yield* found.defaultFor("image_edit")
      expect(routeOf(blocked)).toEqual(["openai:key", "gpt-image-2", "off"])
      expect(blocked?.problem?.reason).toBe("OpenAI has no key.")
      yield* found.providers.saveKey(found.admin, "openai", fields(secret))
      expect(routeOf(yield* found.defaultFor("image_edit"))).toEqual(["openai:key", "gpt-image-2", undefined])
    }),
  )

  it.live("an existing choice on Ren credits keeps running until an admin changes it, and can’t be chosen again", () =>
    Effect.gen(function* () {
      const found = yield* withMedia
      yield* found.store({ image_generation: { providerId: "ren", modelId: "gpt-image-2" } })
      expect(routeOf(yield* found.defaultFor("image_generation"))).toEqual(["ren", "gpt-image-2", undefined])
      yield* found.providers.setDefault(found.admin, "image_generation", onKey)
      const refused = yield* Effect.flip(
        found.providers.setDefault(found.admin, "image_generation", { providerId: "ren", modelId: "gpt-image-2" }),
      )
      expect(refused._tag).toBe("Primitive.Invalid")
    }),
  )

  it.live("saving other settings at the same moment keeps the choice an admin just made", () =>
    Effect.gen(function* () {
      const found = yield* withMedia
      const database = yield* Database.Service
      yield* found.store({ image_generation: onKey })
      const changed = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const pg = yield* PgClient.PgClient
      const choosing = yield* Effect.forkChild(
        database.transaction((transaction) =>
          Effect.gen(function* () {
            yield* transaction
              .update(Database.Schema.settings)
              .set({ settings: { defaultModels: { image_generation: ModelTypes.none } } })
              .where(eq(Database.Schema.settings.owner_id, found.organizationId))
            yield* Deferred.succeed(changed, undefined)
            yield* Deferred.await(release)
          }),
        ),
      )
      yield* Deferred.await(changed)
      const saving = yield* Effect.forkChild(
        database.transaction((transaction) =>
          SettingsRows.write(
            transaction,
            { organization_id: found.organizationId },
            { timezone: "Europe/Zurich", permissions: [], references: [] },
          ),
        ),
      )
      yield* pg<{ readonly waiting: number }>`select count(*)::int as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`.pipe(
        Effect.repeat({ until: (rows) => (rows.at(0)?.waiting ?? 0) > 0 || saving.pollUnsafe() !== undefined }),
        Effect.ensuring(Deferred.succeed(release, undefined)),
      )
      yield* Fiber.join(choosing)
      yield* Fiber.join(saving)
      const saved = yield* SettingsRows.defaultModels(database.db, found.organizationId)
      expect(saved).toEqual({ image_generation: ModelTypes.none })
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
                found.providers.setDefault(admin, operation, onKey),
              ),
              { concurrency: "unbounded" },
            )
            return (yield* found.providers.defaults(admin)).defaults.filter((each) => each.chosen).length
          }),
        { concurrency: "unbounded" },
      )
      expect(saved).toEqual(Array.from({ length: 10 }, () => 2))
    }),
  )

  it.live("a default on subscriptions that are all at their limit is limited until the first one frees", () =>
    Effect.gen(function* () {
      const found = yield* withMedia
      yield* found.providers.setDefault(found.admin, "image_generation", onSubscription)
      yield* found.test.setSubscriptions([seat("limited", "2026-12-17T14:00:00.000Z")])
      expect(routeOf(yield* found.defaultFor("image_generation"))).toEqual([
        "openai:subscription",
        "gpt-image-2",
        "limited",
      ])
      yield* found.test.setSubscriptions([seat("limited"), seat("ready")])
      expect((yield* found.defaultFor("image_generation"))?.problem).toBeUndefined()
    }),
  )

  it.live("each connection has its own table of models, whichever one chats use", () =>
    Effect.gen(function* () {
      const found = yield* withMedia
      const ids = (method?: "key" | "subscription") =>
        Effect.map(found.providers.models(found.member, "openai", method), (listed) =>
          listed.models.map((model) => model.id).toSorted(),
        )
      const subscription = ["gpt-6", "seat/openai/gpt-image-2"]
      expect(yield* ids()).toEqual(subscription)
      expect(yield* ids("subscription")).toEqual(subscription)
      expect(yield* ids("key")).toEqual(["gpt-6", "openai/dall-e-3", "openai/gpt-image-2", "openai/unproven"])
    }),
  )
})
