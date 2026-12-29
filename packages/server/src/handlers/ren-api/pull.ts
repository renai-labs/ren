import { CallingBrain, RenApi } from "@ren/brain-api/ren-api"
import { Brains } from "@ren/core/brains"
import { Effect } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"

export const BrainPullHandler = HttpApiBuilder.group(RenApi, "pull", (handlers) =>
  Effect.gen(function* () {
    const brain = yield* Brains.Service
    return handlers.handle("pull", (request) =>
      Effect.gen(function* () {
        const caller = yield* CallingBrain
        return yield* brain.pull(caller, request.payload)
      }).pipe(
        Effect.catchTag("MachineRows.Contended", () => Effect.succeed(HttpServerResponse.empty({ status: 503 }))),
      ),
    )
  }),
)
