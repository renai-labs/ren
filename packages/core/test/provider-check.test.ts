import { HandProvider } from "../src/hand-provider.js"
import { describe, expect } from "bun:test"
import { Testing } from "@ren/db/testing"
import { Brain } from "@ren/schema/brain"
import { Effect, Layer } from "effect"
import { BrainProvider } from "../src/brain-provider.js"
import { ProviderCheck } from "../src/provider-check.js"
import { testEffect } from "./lib/effect.js"
import { TestProvider } from "./lib/hand-provider.js"
import { Seed } from "./lib/seed.js"

const brains = Effect.map(TestProvider.make({ id: "brains" }), (probe) => probe.provider)

const it = testEffect(
  Layer.mergeAll(BrainProvider.layer([brains]), HandProvider.layer<never, never>([])).pipe(
    Layer.provideMerge(Testing.layer),
  ),
)

describe("ProviderCheck", () => {
  it.live("Ren does not start when a brain runs on a provider it does not register, and says which it has", () =>
    Effect.gen(function* () {
      const organizationId = yield* Seed.organization()
      const brainId = Brain.ID.create()
      yield* Seed.brain(
        { organizationId, spaceId: yield* Seed.space(organizationId), brainId, scope: "space" },
        { provider: "brains" },
      )
      yield* ProviderCheck.run
      yield* Seed.updateMachine(brainId, { provider: "gone" })
      expect((yield* Effect.flip(ProviderCheck.run)).message).toBe(
        "Brains run on the providers gone, which this Ren does not register; it has brains",
      )
    }),
  )
})
