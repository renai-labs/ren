import { CallingBrain, RenApi } from "@ren/brain-api/ren-api"
import { legacyHandError } from "@ren/brain-api/errors"
import { Brains } from "@ren/core/brains"
import type { Session } from "@ren/schema/session"
import { Effect } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"

export const BrainHandsHandler = HttpApiBuilder.group(RenApi, "hands", (handlers) =>
  Effect.gen(function* () {
    const brain = yield* Brains.Service
    const access = (
      id: Session.ID,
      query: { readonly unreachable?: string | undefined; readonly features?: string | undefined },
    ) =>
      Effect.flatMap(CallingBrain, (caller) =>
        brain.accessHand(caller, id, {
          unreachable: query.unreachable === "true",
          features: query.features?.split(",") ?? [],
        }),
      )
    const renew = (id: Session.ID) =>
      Effect.flatMap(CallingBrain, (caller) => brain.renewHand(caller, id)).pipe(
        Effect.catchTag("MachineRows.Contended", () => Effect.succeed(HttpServerResponse.empty({ status: 503 }))),
      )
    return handlers
      .handle("hands.access", (request) => access(request.params.id, request.query))
      .handle("hands.renew", (request) => renew(request.params.id))
      .handle("environments.access", (request) =>
        access(request.params.id, request.query).pipe(Effect.mapError(legacyHandError)),
      )
      .handle("environments.release", (request) => renew(request.params.id))
  }),
)
