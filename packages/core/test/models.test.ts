import { describe, expect } from "bun:test"
import { Testing } from "@ren/db/testing"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Space } from "@ren/schema/space"
import { Duration, Effect, Exit, Fiber, Layer, Redacted } from "effect"
import { TestClock } from "effect/testing"
import { Billing } from "../src/billing.js"
import { ModelLists } from "../src/model-lists.js"
import { InferenceBackend } from "../src/inference-backend.js"
import { Models } from "../src/models.js"
import { testEffect } from "./lib/effect.js"
import { TestInferenceBackend } from "./lib/inference-backend.js"
import { Seed } from "./lib/seed.js"

const it = testEffect(Testing.layer)

const withBackend = (test: { readonly backend: InferenceBackend.Backend }) =>
  Models.layer.pipe(
    Layer.provideMerge(ModelLists.layer.pipe(Layer.provide(Billing.layerNone))),
    Layer.provideMerge(InferenceBackend.layer([Effect.succeed(test.backend)])),
  )

const brainIn = (organizationId: Auth.OrganizationID) => [Brain.ID.create(), organizationId, Space.ID.create()] as const

const keyOf = (access: Models.Access) => access.endpoints.map((endpoint) => Redacted.value(endpoint.apiKey.key))

describe("Models.layer", () => {
  it.effect(
    "a pull carries each provider that needs no connection, at its inference backend's address, without a key",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInferenceBackend.make({
          providers: [
            TestInferenceBackend.provider("ren", { name: "Ren" }),
            TestInferenceBackend.provider("groq", { auth: [{ _tag: "key", fields: [] }] }),
          ],
        })
        yield* test.setModels("ren", { revision: "1", models: [TestInferenceBackend.model("vendor/model")] })
        const organizationId = yield* Seed.organization()
        const providers = yield* Models.Service.use((models) => models.providers(organizationId)).pipe(
          Effect.provide(withBackend(test)),
        )
        expect(providers).toEqual([
          {
            id: "ren",
            name: "Ren",
            protocol: "openai-chat",
            baseUrl: "https://models.test/v1",
            catalog: { models: [TestInferenceBackend.model("vendor/model")] },
          },
        ])
      }),
  )

  it.effect("a brain sees a model's price only when Ren charges for it", () =>
    Effect.gen(function* () {
      const priced = { ...TestInferenceBackend.model("vendor/model"), price: { input: 3, output: 15 } }
      const test = yield* TestInferenceBackend.make({
        providers: [
          TestInferenceBackend.provider("ren"),
          TestInferenceBackend.provider("owned", { payer: "customer" }),
        ],
      })
      yield* test.setModels("ren", { revision: "1", models: [priced] })
      yield* test.setModels("owned", { revision: "1", models: [priced] })
      const organizationId = yield* Seed.organization()
      const catalog = yield* Models.Service.use((models) => models.catalog(organizationId)).pipe(
        Effect.provide(withBackend(test)),
      )
      expect(catalog.endpoints.map((endpoint) => [endpoint.id, endpoint.models[0]?.price])).toEqual([
        ["ren", { input: 3, output: 15 }],
        ["owned", undefined],
      ])
    }),
  )

  it.effect("a minted key is kept until 20 minutes before it expires, then the inference service is asked again", () =>
    Effect.gen(function* () {
      const test = yield* TestInferenceBackend.make({ providers: [TestInferenceBackend.provider("ren")] })
      const organizationId = yield* Seed.organization()
      const brain = brainIn(organizationId)
      yield* Effect.gen(function* () {
        const models = yield* Models.Service
        const first = keyOf(yield* models.brainAccess(...brain))
        yield* TestClock.adjust(Duration.minutes(5 * 60 + 39))
        expect(keyOf(yield* models.brainAccess(...brain))).toEqual(first)
        expect((yield* test.calls).grants).toBe(1)
        yield* TestClock.adjust(Duration.minutes(2))
        yield* models.brainAccess(...brain)
        expect((yield* test.calls).grants).toBe(2)
      }).pipe(Effect.provide(withBackend(test)))
    }),
  )

  it.effect("a fixed key is kept until a call answers 401, then the inference service is asked again", () =>
    Effect.gen(function* () {
      const test = yield* TestInferenceBackend.make({ providers: [TestInferenceBackend.provider("ren")], fixed: true })
      const organizationId = yield* Seed.organization()
      const brain = brainIn(organizationId)
      yield* Effect.gen(function* () {
        const models = yield* Models.Service
        yield* models.brainAccess(...brain)
        yield* TestClock.adjust(Duration.days(30))
        yield* models.brainAccess(...brain)
        expect((yield* test.calls).grants).toBe(1)
        yield* models.forgetBrainKey(...brain, test.backend.id)
        yield* models.brainAccess(...brain)
        expect((yield* test.calls).grants).toBe(2)
      }).pipe(Effect.provide(withBackend(test)))
    }),
  )

  it.effect("a brain's keys do not wait for the model list: they answer while the inference service's lists fail", () =>
    Effect.gen(function* () {
      const test = yield* TestInferenceBackend.make({ providers: [TestInferenceBackend.provider("ren")] })
      const organizationId = yield* Seed.organization()
      const brain = brainIn(organizationId)
      yield* test.setListsDown(true)
      yield* Effect.gen(function* () {
        const models = yield* Models.Service
        expect(Exit.isFailure(yield* Effect.exit(models.catalog(organizationId)))).toBe(true)
        const keys = yield* models.brainKeys(...brain)
        expect(keys.map((key) => [key.backend, key.baseUrl])).toEqual([[test.backend.id, test.backend.baseUrl]])
      }).pipe(Effect.provide(withBackend(test)))
    }),
  )

  it.effect("two grants for one brain at once ask the inference service once", () =>
    Effect.gen(function* () {
      const test = yield* TestInferenceBackend.make({ providers: [TestInferenceBackend.provider("ren")] })
      const organizationId = yield* Seed.organization()
      const brain = brainIn(organizationId)
      yield* Effect.gen(function* () {
        const models = yield* Models.Service
        const first = yield* Effect.forkChild(models.brainAccess(...brain))
        const second = yield* Effect.forkChild(models.brainAccess(...brain))
        expect(keyOf(yield* Fiber.join(first))).toEqual(keyOf(yield* Fiber.join(second)))
        expect((yield* test.calls).grants).toBe(1)
      }).pipe(Effect.provide(withBackend(test)))
    }),
  )

  it.effect("a change in a provider's models changes the list and mints no key", () =>
    Effect.gen(function* () {
      const test = yield* TestInferenceBackend.make({ providers: [TestInferenceBackend.provider("ren")] })
      const organizationId = yield* Seed.organization()
      const brain = brainIn(organizationId)
      yield* Effect.gen(function* () {
        const models = yield* Models.Service
        yield* models.brainAccess(...brain)
        yield* test.setModels("ren", { revision: "2", models: [TestInferenceBackend.model("vendor/new")] })
        const after = yield* models.brainAccess(...brain)
        expect(after.endpoints.flatMap((endpoint) => endpoint.models.map((each) => each.id))).toEqual(["vendor/new"])
        expect((yield* test.calls).grants).toBe(1)
      }).pipe(Effect.provide(withBackend(test)))
    }),
  )

  it.effect("a Ren without inference backends has no models", () =>
    Effect.gen(function* () {
      const organizationId = yield* Seed.organization()
      const models = yield* Models.Service
      expect(yield* models.providers(organizationId)).toEqual([])
      expect(yield* models.brainAccess(...brainIn(organizationId))).toEqual({ endpoints: [] })
    }).pipe(Effect.provide(Models.layerNone)),
  )
})
