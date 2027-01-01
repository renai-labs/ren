import { expect } from "bun:test"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Space } from "@ren/schema/space"
import { Effect, Layer, Option, Schema } from "effect"
import { MachineProvider } from "../src/machine-provider.js"
import { testEffect } from "./lib/effect.js"

const it = testEffect(Layer.empty)

it.effect("an on-demand provider gets back the binding that it gave, from its stored form", () =>
  Effect.gen(function* () {
    const erased: Array<{ readonly made: Date; readonly nextGeneration: number }> = []
    const made = new Date("2026-01-01T00:00:00Z")
    const provider = MachineProvider.make({
      id: MachineProvider.ID.make("on-demand"),
      title: "On demand",
      usage: [{ _tag: "Unmetered", part: "Test", reason: "It runs in the test" }],
      description: "Machines that start at their first call.",
      config: Schema.Struct({}),
      binding: Schema.Struct({ made: Schema.DateFromString }),
      life: {
        _tag: "OnDemand",
        address: () => Effect.succeed({ binding: { made }, url: "http://object.test" }),
        erase: (binding, retired) => Effect.sync(() => void erased.push({ ...binding, ...retired })),
      },
      brain: { _tag: "NeedsHand" },
      egress: ["CredentialRequests"],
      canMount: false,
    })
    expect(provider.info).toMatchObject({ life: "OnDemand", brain: "NeedsHand", isHand: false, canColocate: false })
    const life = Option.getOrThrow(
      Option.liftPredicate(
        provider.life,
        (found): found is MachineProvider.OnDemand<Schema.Json> => found._tag === "OnDemand",
      ),
    )
    const found = yield* life.address({
      kind: "brain",
      id: Brain.ID.create(),
      generation: 1,
      organizationId: Auth.OrganizationID.create(),
      spaceId: Space.ID.create(),
    })
    expect(found).toEqual({ binding: { made: "2026-01-01T00:00:00.000Z" }, url: "http://object.test" })
    yield* life.erase(found.binding, { nextGeneration: 2 })
    expect(erased).toEqual([{ made, nextGeneration: 2 }])
    expect((yield* life.erase({ made: 1 }, { nextGeneration: 2 }).pipe(Effect.flip))._tag).toBe(
      "MachineProvider.Failed",
    )
  }),
)
