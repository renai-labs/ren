import { CallingBrain, RenApi } from "@ren/brain-api/ren-api"
import { Brains } from "@ren/core/brains"
import { Effect } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"

export const BrainHandsHandler = HttpApiBuilder.group(RenApi, "hands", (handlers) =>
  Effect.gen(function* () {
    const brain = yield* Brains.Service
    return handlers
      .handle("hands.access", (request) =>
        Effect.gen(function* () {
          const caller = yield* CallingBrain
          return yield* brain.accessHand(caller, request.params.id, {
            unreachable: request.query.unreachable === "true",
          })
        }),
      )
      .handle("hands.renew", (request) =>
        Effect.gen(function* () {
          const caller = yield* CallingBrain
          yield* brain.renewHand(caller, request.params.id)
        }).pipe(
          Effect.catchTag("MachineRows.Contended", () => Effect.succeed(HttpServerResponse.empty({ status: 503 }))),
        ),
      )
  }),
)
