import { Session } from "@ren/core/session"
import { UnavailableError } from "@ren/protocol/errors"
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
            "Primitive.NotFound": Primitive.notFound,
            "Primitive.Forbidden": Primitive.forbidden,
            "Primitive.Conflict": Primitive.conflict,
            "Primitive.Invalid": Primitive.invalid,
            "Models.Unavailable": () =>
              Effect.fail(new UnavailableError({ message: "Ren can’t reach models right now.", retryAfterMs: 5000 })),
          }),
        ),
      )
      .handle("session.archive", Primitive.archive(sessions.archive))
  }),
)
