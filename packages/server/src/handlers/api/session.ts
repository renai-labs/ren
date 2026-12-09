import { Session } from "@ren/core/session"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Primitive } from "../../primitive.js"

export const SessionHandler = HttpApiBuilder.group(Api, "session", (handlers) =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    return handlers
      .handle("session.list", Primitive.list(sessions.list))
      .handle("session.get", Primitive.get(sessions.get))
      .handle("session.create", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) => sessions.create(actor, request.payload)).pipe(
          Effect.catchTags({
            ...Primitive.failures,
            "Models.Unavailable": () => Primitive.unavailable({ message: "Ren can’t reach models right now." }),
          }),
        ),
      )
      .handle("session.archive", Primitive.archive(sessions.archive))
      .handle("session.import", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          sessions.import(actor, request.params.id, request.payload),
        ).pipe(
          Effect.catchTags({
            ...Primitive.failures,
            "Models.Unavailable": () => Primitive.unavailable({ message: "Ren can’t reach models right now." }),
          }),
        ),
      )
  }),
)
