import { describe, expect } from "bun:test"
import { Testing } from "@ren/db/testing"
import { Effect, Exit, Layer } from "effect"
import { Billing } from "../src/billing.js"
import { InferenceBackend } from "../src/inference-backend.js"
import { ModelLists } from "../src/model-lists.js"
import { testEffect } from "./lib/effect.js"
import { TestInferenceBackend } from "./lib/inference-backend.js"
import { ModelListsTest } from "./lib/model-lists.js"
import { Seed } from "./lib/seed.js"

const it = testEffect(Testing.layer)

const modelIds = (entries: ReadonlyArray<ModelLists.Entry>) =>
  entries.flatMap((entry) => entry.models.map((each) => each.id))

describe("InferenceBackend.registry", () => {
  it.effect("refuses two providers with the same id", () =>
    Effect.gen(function* () {
      const one = yield* TestInferenceBackend.make({ id: "one", providers: [TestInferenceBackend.provider("ren")] })
      const two = yield* TestInferenceBackend.make({ id: "two", providers: [TestInferenceBackend.provider("ren")] })
      const registry = yield* InferenceBackend.registry([Effect.succeed(one.backend), Effect.succeed(two.backend)])
      expect(Exit.isFailure(yield* Effect.exit(registry.providers))).toBe(true)
    }),
  )
})

describe("ModelLists", () => {
  it.live("Ren core stores no list: each pull asks the inference service and gets its current models", () =>
    Effect.gen(function* () {
      const test = yield* TestInferenceBackend.make({ providers: [TestInferenceBackend.provider("ren")] })
      const organizationId = yield* Seed.organization()
      yield* Effect.gen(function* () {
        const lists = yield* ModelLists.Service
        yield* test.setModels("ren", { revision: "1", models: [TestInferenceBackend.model("vendor/old")] })
        expect(modelIds(yield* lists.list(organizationId))).toEqual(["vendor/old"])
        yield* test.setModels("ren", { revision: "2", models: [TestInferenceBackend.model("vendor/new")] })
        expect(modelIds(yield* lists.list(organizationId))).toEqual(["vendor/new"])
      }).pipe(Effect.provide(ModelListsTest.layer(test.backend)))
    }),
  )

  it.live("each allowed connection is its own endpoint; the one chats used before keeps the provider's id", () =>
    Effect.gen(function* () {
      const openai = TestInferenceBackend.provider("openai", {
        payer: "customer",
        auth: [
          { _tag: "key", fields: [] },
          { _tag: "subscription", signIn: "Sign in", paste: "code" },
        ],
        models: "organization",
      })
      const test = yield* TestInferenceBackend.make({ providers: [openai] })
      const organizationId = yield* Seed.organization()
      yield* test.setModels(
        "openai",
        { revision: "1", models: [TestInferenceBackend.model("gpt-image-2")] },
        organizationId,
        "key",
      )
      yield* test.setModels(
        "openai",
        {
          revision: "1",
          models: [{ ...TestInferenceBackend.model("gpt-image-2"), gateway: "seat/openai/gpt-image-2" }],
        },
        organizationId,
        "subscription",
      )
      const lists = yield* ModelLists.Service.pipe(Effect.provide(ModelListsTest.layer(test.backend)))
      const endpoints = Effect.map(lists.list(organizationId), (entries) =>
        entries.map((entry) => [entry.id, entry.method, entry.models.map(ModelLists.inferenceId)]),
      )
      yield* test.setSettings(organizationId, "openai", {
        enabled: true,
        method: "subscription",
        key: { last4: "abcd" },
        off: [],
      })
      expect(yield* endpoints).toEqual([["openai", "subscription", ["seat/openai/gpt-image-2"]]])
      yield* test.setSettings(organizationId, "openai", {
        enabled: true,
        method: "subscription",
        allowed: ["subscription", "key"],
        key: { last4: "abcd" },
        off: [],
      })
      expect(yield* endpoints).toEqual([
        ["openai", "subscription", ["seat/openai/gpt-image-2"]],
        ["openai:key", "key", ["gpt-image-2"]],
      ])
    }),
  )

  it.live("each connection the organization can't use is closed with the reason the Providers page gives", () =>
    Effect.gen(function* () {
      const openai = TestInferenceBackend.provider("openai", {
        name: "OpenAI",
        payer: "customer",
        auth: [
          { _tag: "key", fields: [] },
          { _tag: "subscription", signIn: "Sign in", paste: "code" },
        ],
        models: "organization",
      })
      const test = yield* TestInferenceBackend.make({ providers: [TestInferenceBackend.provider("ren"), openai] })
      const organizationId = yield* Seed.organization()
      const lists = yield* ModelLists.Service.pipe(Effect.provide(ModelListsTest.layer(test.backend)))
      const settings = { enabled: true, method: "subscription" as const, off: [] }
      yield* test.setSettings(organizationId, "openai", { ...settings, key: { last4: "abcd" } })
      expect(yield* lists.closed(organizationId)).toEqual({ "openai:key": "OpenAI doesn’t allow its key." })
      yield* test.setSettings(organizationId, "openai", { ...settings, allowed: ["subscription", "key"] })
      expect(yield* lists.closed(organizationId)).toEqual({ "openai:key": "OpenAI has no key." })
      yield* test.setSettings(organizationId, "openai", { ...settings, enabled: false })
      expect(yield* lists.closed(organizationId)).toEqual({ openai: "OpenAI is off.", "openai:key": "OpenAI is off." })
    }),
  )

  it.live(
    "a Ren-paid provider lists only the paid models the plan allows and every free model; another provider lists all",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInferenceBackend.make({
          providers: [
            TestInferenceBackend.provider("ren"),
            TestInferenceBackend.provider("owned", { payer: "customer" }),
          ],
        })
        const models = [
          { ...TestInferenceBackend.model("anthropic/claude-sonnet-5-5"), gateway: "ren/anthropic/claude-sonnet-5-5" },
          { ...TestInferenceBackend.model("anthropic/claude-opus-5-5"), gateway: "ren/anthropic/claude-opus-5-5" },
          { ...TestInferenceBackend.model("openai/gpt-6-terra"), gateway: "ren/openai/gpt-6-terra" },
          { ...TestInferenceBackend.model("openai/gpt-6-terra-pro"), gateway: "ren/openai/gpt-6-terra-pro" },
          { ...TestInferenceBackend.model("vendor/small"), free: true },
        ]
        yield* test.setModels("ren", { revision: "1", models })
        yield* test.setModels("owned", { revision: "1", models })
        const organizationId = yield* Seed.organization()
        const listed = (flags: Billing.Flags) =>
          Effect.flatMap(ModelLists.Service, (lists) => lists.list(organizationId)).pipe(
            Effect.map((entries) => entries.map((entry) => [entry.id, entry.models.map((each) => each.id)])),
            Effect.provide(
              ModelLists.layer.pipe(
                Layer.provideMerge(InferenceBackend.layer([Effect.succeed(test.backend)])),
                Layer.provide(
                  Layer.succeed(
                    Billing.Service,
                    Billing.Service.of({
                      ...Billing.none,
                      entitlements: () => Effect.succeed({ credit: "ok", flags }),
                    }),
                  ),
                ),
              ),
            ),
          )
        const all = models.map((each) => each.id)
        expect(
          yield* listed({ models: ["anthropic/claude-sonnet-*", "openai/gpt-*-terra"], managedApps: false }),
        ).toEqual([
          ["ren", ["anthropic/claude-sonnet-5-5", "openai/gpt-6-terra", "vendor/small"]],
          ["owned", all],
        ])
        expect(yield* listed({ models: "all", managedApps: true })).toEqual([
          ["ren", all],
          ["owned", all],
        ])
      }),
  )
})
