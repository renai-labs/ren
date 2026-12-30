import { InfraSpecs } from "@ren/core/infra-specs"
import { SpaceBrain } from "@ren/core/space-brain"
import { ForbiddenError } from "@ren/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Primitive } from "../../primitive.js"

const forbidden = (error: { readonly message: string }) => Effect.fail(new ForbiddenError({ message: error.message }))

export const InfraHandler = HttpApiBuilder.group(Api, "infra", (handlers) =>
  Effect.gen(function* () {
    const infra = yield* InfraSpecs.Service
    const change = yield* SpaceBrain.Service
    return handlers
      .handle("infra.pull", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) => infra.pull(actor, request.payload)).pipe(
          Effect.catchTag("Primitive.Forbidden", forbidden),
          Effect.catchTag("Primitive.Invalid", Primitive.invalid),
        ),
      )
      .handle("infra.plan", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) => infra.plan(actor, request.payload)).pipe(
          Effect.catchTag("Primitive.Forbidden", forbidden),
        ),
      )
      .handle(
        "infra.apply",
        // oxlint-disable-next-line ren/no-comments -- An apply that stops halfway can have marked a change of a space's brain already.
        Primitive.create((actor, input) => infra.apply(actor, input).pipe(Effect.ensuring(change.startAll))),
      )
  }),
)
