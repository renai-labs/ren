import { CallingBrain, RenApi } from "@ren/brain-api/ren-api"
import { Brains } from "@ren/core/brains"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const BrainTokenHandler = HttpApiBuilder.group(RenApi, "token", (handlers) =>
  Effect.gen(function* () {
    const brain = yield* Brains.Service
    return handlers.handle("token.refresh", () =>
      Effect.gen(function* () {
        const caller = yield* CallingBrain
        return yield* brain.refreshBrainToken(caller)
      }),
    )
  }),
)
