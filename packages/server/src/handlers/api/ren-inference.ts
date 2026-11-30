import { RenInference } from "@ren/core/ren-inference"
import { Effect } from "effect"
import { HttpEffect, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Primitive } from "../../primitive.js"

const noStore = HttpEffect.appendPreResponseHandler((_request, response) =>
  Effect.succeed(HttpServerResponse.setHeader(response, "cache-control", "no-store")),
)

export const RenInferenceHandler = HttpApiBuilder.group(Api, "ren-inference", (handlers) =>
  Effect.gen(function* () {
    const inference = yield* RenInference.Service
    return handlers
      .handle("ren-inference.signIn.start", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Primitive.backendFailure(inference.signIn(actor, request.payload)),
        ),
      )
      .handle("ren-inference.signIn.complete", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Primitive.backendFailure(inference.completeSignIn(actor, request.params.id, request.payload)),
        ),
      )
      .handle("ren-inference.connection.list", () =>
        Effect.flatMap(Primitive.currentActor, (actor) => Primitive.backendFailure(inference.subscriptions(actor))),
      )
      .handle("ren-inference.connection.rename", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Primitive.backendFailure(inference.renameSubscription(actor, request.params.id, request.payload)),
        ),
      )
      .handle("ren-inference.connection.remove", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Primitive.backendFailure(inference.removeSubscription(actor, request.params.id)),
        ),
      )
      .handle("ren-inference.key.list", () =>
        Effect.flatMap(Primitive.currentActor, (actor) => Primitive.backendFailure(inference.inferenceKeys(actor))),
      )
      .handle("ren-inference.key.usage", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Primitive.backendFailure(inference.inferenceKeyUsage(actor, request.query.period)),
        ),
      )
      .handle("ren-inference.key.create", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Effect.andThen(noStore, Primitive.backendFailure(inference.createInferenceKey(actor, request.payload))),
        ),
      )
      .handle("ren-inference.key.revoke", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Primitive.backendFailure(inference.revokeInferenceKey(actor, request.params.id)),
        ),
      )
      .handle("ren-inference.key.secret", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Effect.andThen(noStore, Primitive.backendFailure(inference.inferenceKeySecret(actor, request.params.id))),
        ),
      )
      .handle("ren-inference.harness-plan", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Primitive.backendFailure(inference.harnessPlan(actor, request.payload)),
        ),
      )
  }),
)
