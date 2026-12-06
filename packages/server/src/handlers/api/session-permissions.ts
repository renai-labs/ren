import { Session } from "@ren/core/session"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Primitive } from "../../primitive.js"

export const SessionPermissionsHandler = HttpApiBuilder.group(Api, "session-permissions", (handlers) =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    return handlers.handle("session.permissions", (request) =>
      Effect.flatMap(Primitive.currentActor, (actor) =>
        sessions.permissions(actor, request.params.id, request.query),
      ).pipe(Effect.catchTags({ "Primitive.NotFound": Primitive.notFound, "Primitive.Invalid": Primitive.invalid })),
    )
  }),
)
