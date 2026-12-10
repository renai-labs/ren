import { ProviderSettings } from "@ren/core/provider-settings"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Primitive } from "../../primitive.js"

export const ProviderHandler = HttpApiBuilder.group(Api, "provider", (handlers) =>
  Effect.gen(function* () {
    const providers = yield* ProviderSettings.Service
    return handlers
      .handle("provider.list", () =>
        Effect.flatMap(Primitive.currentActor, (actor) => Primitive.backendFailure(providers.page(actor))),
      )
      .handle("provider.update", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Primitive.backendFailure(providers.update(actor, request.params.id, request.payload)),
        ),
      )
      .handle("provider.key.save", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Primitive.backendFailure(providers.saveKey(actor, request.params.id, request.payload.fields)),
        ),
      )
      .handle("provider.key.remove", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Primitive.backendFailure(providers.removeKey(actor, request.params.id)),
        ),
      )
      .handle("provider.models.list", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Primitive.backendFailure(providers.models(actor, request.params.id)),
        ),
      )
      .handle("provider.choices", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Primitive.backendFailure(providers.choices(actor, request.query.operation)),
        ),
      )
      .handle("provider.defaults.list", () =>
        Effect.flatMap(Primitive.currentActor, (actor) => Primitive.backendFailure(providers.defaults(actor))),
      )
      .handle("provider.defaults.set", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Primitive.backendFailure(providers.setDefault(actor, request.params.operation, request.payload)),
        ),
      )
      .handle("provider.defaults.clear", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Primitive.backendFailure(providers.setDefault(actor, request.params.operation, undefined)),
        ),
      )
      .handle("provider.models.update", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          Primitive.backendFailure(providers.updateModels(actor, request.params.id, request.payload)),
        ),
      )
  }),
)
