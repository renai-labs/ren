import { Space } from "@ren/core/space"
import { SpaceBrain } from "@ren/core/space-brain"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Primitive } from "../../primitive.js"

export const SpaceBrainHandler = HttpApiBuilder.group(Api, "space-brain", (handlers) =>
  Effect.gen(function* () {
    const spaces = yield* Space.Service
    const change = yield* SpaceBrain.Service
    return handlers
      .handle("space-brain.preview", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) => spaces.previewBrain(actor, request.params.id)).pipe(
          Effect.catchTags({
            "Primitive.NotFound": Primitive.notFound,
            "Primitive.Forbidden": Primitive.forbidden,
          }),
        ),
      )
      .handle("space-brain.change", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          spaces.changeBrain(actor, request.params.id, request.payload),
        ).pipe(
          Effect.tap(() => change.start(request.params.id)),
          Effect.catchTags(Primitive.failures),
        ),
      )
  }),
)
