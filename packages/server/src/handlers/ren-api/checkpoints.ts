import { CallingBrain, RenApi } from "@ren/brain-api/ren-api"
import { Checkpoints } from "@ren/core/checkpoints"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const BrainCheckpointsHandler = HttpApiBuilder.group(RenApi, "checkpoints", (handlers) =>
  Effect.map(Checkpoints.Service, (checkpoints) =>
    handlers
      .handle("checkpoints.start", (request) =>
        Effect.flatMap(CallingBrain, (caller) => checkpoints.start(caller, request.params.id, request.query)),
      )
      .handle("checkpoints.finish", (request) =>
        Effect.flatMap(CallingBrain, (caller) => checkpoints.finish(caller, request.params.id, request.payload)),
      ),
  ),
)
