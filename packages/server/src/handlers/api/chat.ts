import { Session } from "@ren/core/session"
import { InvalidRequestError, NotFoundError, TooLargeError, UnavailableError } from "@ren/protocol/errors"
import { Config, Effect, Option } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Primitive } from "../../primitive.js"

export const ChatHandler = HttpApiBuilder.group(Api, "chat", (handlers) =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    // oxlint-disable-next-line ren/no-comments -- Self-hosted brains have Docker-internal addresses; clients reach them through this proxy.
    const brainProxy = yield* Config.option(Config.String("SELF_HOST_BRAIN_PROXY_URL"))
    return handlers
      .handle("chat.access", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          sessions.access(actor, request.params.id, { unreachable: request.query.unreachable === "true" }),
        ).pipe(
          Effect.map((access) =>
            access.status === "ready" && Option.isSome(brainProxy)
              ? { ...access, url: `${brainProxy.value}/${new URL(access.url).hostname}` }
              : access,
          ),
          Effect.catchTag("Primitive.NotFound", (error) => Effect.fail(new NotFoundError({ message: error.message }))),
        ),
      )
      .handle("chat.messages", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          sessions.messages(actor, request.params.id, request.query),
        ).pipe(
          Effect.catchTags({
            "Primitive.NotFound": (error) => Effect.fail(new NotFoundError({ message: error.message })),
            "Primitive.Invalid": (error) =>
              Effect.fail(
                new InvalidRequestError({ message: error.message, ...(error.field && { field: error.field }) }),
              ),
            "Session.PageTooLarge": (error) => Effect.fail(new TooLargeError({ message: error.message })),
            "Session.Busy": (error) =>
              Effect.fail(new UnavailableError({ message: error.message, retryAfterMs: 2000 })),
          }),
        ),
      )
      .handle("chat.retry", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          sessions.retry(actor, request.params.id, request.payload.message),
        ).pipe(
          Effect.catchTag("Primitive.NotFound", (error) => Effect.fail(new NotFoundError({ message: error.message }))),
        ),
      )
      .handle("chat.state", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) => sessions.handInfo(actor, request.params.id)).pipe(
          Effect.catchTag("Primitive.NotFound", (error) => Effect.fail(new NotFoundError({ message: error.message }))),
        ),
      )
      .handle("chat.retryHand", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) => sessions.retryHand(actor, request.params.id)).pipe(
          Effect.catchTag("Primitive.NotFound", (error) => Effect.fail(new NotFoundError({ message: error.message }))),
        ),
      )
      .handle("chat.prepare", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) => sessions.prepare(actor, request.params.id)).pipe(
          Effect.catchTag("Primitive.NotFound", (error) => Effect.fail(new NotFoundError({ message: error.message }))),
        ),
      )
      .handle("chat.hands", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) => sessions.hands(actor, request.params.id)).pipe(
          Effect.catchTag("Primitive.NotFound", (error) => Effect.fail(new NotFoundError({ message: error.message }))),
        ),
      )
      .handle("chat.setHand", Primitive.update(sessions.setHand))
      .handle("chat.models", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          sessions.models(actor, request.params.id, request.query),
        ).pipe(
          Effect.catchTag("Primitive.NotFound", (error) => Effect.fail(new NotFoundError({ message: error.message }))),
        ),
      )
  }),
)
