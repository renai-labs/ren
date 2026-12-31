import { Session } from "@ren/core/session"
import { SessionMoves } from "@ren/core/session-moves"
import {
  ConflictError,
  InvalidRequestError,
  NotFoundError,
  TooLargeError,
  UnavailableError,
} from "@ren/protocol/errors"
import { Config, Effect, Option, Struct } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Primitive } from "../../primitive.js"

export const ChatHandler = HttpApiBuilder.group(Api, "chat", (handlers) =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const moves = yield* SessionMoves.Service
    const refused = {
      "Primitive.NotFound": (error: { readonly message: string }) =>
        Effect.fail(new NotFoundError({ message: error.message })),
      "SessionMoves.NotFound": (error: { readonly message: string }) =>
        Effect.fail(new NotFoundError({ message: error.message })),
      "SessionMoves.Refused": (error: { readonly message: string }) =>
        Effect.fail(new ConflictError({ message: error.message })),
    }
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
      .handle("chat.setHand", (request) =>
        Effect.gen(function* () {
          const actor = yield* Primitive.currentActor
          const id = request.params.id
          if (request.payload.whenDeviceIsBack)
            return yield* new ConflictError({
              message: "Ren cannot wait for a device yet. Move the chat now, or when the device is online.",
            })
          const result = yield* sessions.setHand(actor, id, request.payload)
          if (result === "needsMove")
            yield* moves.start({
              sessionId: id,
              to: request.payload.hand,
              files: request.payload.files,
              asker: { type: "person", userId: actor.userId },
            })
          return yield* sessions.handInfo(actor, id)
        }).pipe(
          Effect.catchTags({
            ...refused,
            ...Primitive.failures,
            MoveRefusedError: (error) => Effect.fail(new ConflictError({ message: error.message })),
          }),
        ),
      )
      .handle("chat.previewHand", (request) =>
        Effect.gen(function* () {
          yield* sessions.checkSend(yield* Primitive.currentActor, request.params.id)
          return yield* moves.preview(request.params.id, request.payload.hand)
        }).pipe(
          Effect.catchTags({
            ...refused,
            "SessionMoves.Unavailable": (error) =>
              Effect.fail(new UnavailableError({ message: error.message, retryAfterMs: 2000 })),
          }),
        ),
      )
      .handle("chat.cancelMove", (request) =>
        Effect.gen(function* () {
          const actor = yield* Primitive.currentActor
          yield* sessions.checkSend(actor, request.params.id)
          yield* moves.cancel(request.params.id, request.payload.moveId)
          return yield* sessions.handInfo(actor, request.params.id)
        }).pipe(Effect.catchTags(Struct.omit(refused, ["SessionMoves.NotFound"]))),
      )
      .handle("chat.models", (request) =>
        Effect.flatMap(Primitive.currentActor, (actor) =>
          sessions.models(actor, request.params.id, request.query),
        ).pipe(
          Effect.catchTag("Primitive.NotFound", (error) => Effect.fail(new NotFoundError({ message: error.message }))),
        ),
      )
  }),
)
