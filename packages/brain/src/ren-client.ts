export * as RenClient from "./ren-client.js"

import { HandAccess } from "./hand/access.js"
import { HandConnections } from "./hand/connections.js"
import type { Session } from "@ren/schema/session"
import { Duration, Effect, Layer, Option, Schedule } from "effect"
import { FetchHttpClient, HttpClientError } from "effect/http"
import { Brain } from "./brain.js"
import { CredentialEnv } from "./credential-env.js"
import { CurrentToken } from "./current-token.js"
import { ModelStore } from "./model-store.js"
import { RenAddress } from "./ren-address.js"

// oxlint-disable-next-line ren/no-comments -- Ren answers HandStartingError while the chat's hand starts; a new remote hand takes about 2 minutes (E2B gives its executor 2 minutes, `handBootWithin`). The brain asks again every 2 seconds, also after a lost connection during that wait.
export const handStartsWithin = Duration.minutes(3)

// oxlint-disable-next-line ren/no-comments -- A connection lost on the way, such as a kept-alive one that the other side closed. The access asks again once at once, so one lost connection is not a Ren that does not answer.
const isLost = (error: unknown) => HttpClientError.isHttpClientError(error) && error.reason._tag === "TransportError"

export const layer = Layer.effect(
  HandAccess.Service,
  Effect.gen(function* () {
    const info = yield* Brain.Info
    const brainToken = yield* CurrentToken.Service
    const store = yield* ModelStore.Service
    if (!info.vars.REN_URL) return yield* Effect.die(new Error("RenClient needs REN_URL"))
    const ren = yield* CurrentToken.client(info.vars.REN_URL).pipe(Effect.provide(RenAddress.http))
    const withBrainToken = Effect.fnUntraced(function* (sessionId: Session.ID) {
      const unavailable = (message: string) => new HandAccess.Unavailable({ sessionId, message })
      const token = yield* brainToken.current
      if (Option.isNone(token)) return yield* unavailable("the brain has no valid token")
      return { token: token.value, unavailable }
    })
    return HandAccess.Service.of({
      open: Effect.fn("RenClient.open")(function* (sessionId, options) {
        const presented = yield* withBrainToken(sessionId)
        const wait = { starting: false }
        return yield* ren.hands["hands.access"]({
          params: { id: sessionId },
          query: { ...(options.unreachable && { unreachable: "true" as const }) },
        }).pipe(
          CurrentToken.withToken(presented.token),
          Effect.timeout(CurrentToken.renAnswersWithin),
          Effect.retry({ times: 1, while: isLost }),
          Effect.tapError((error) =>
            Effect.sync(() => {
              if (error._tag === "EnvironmentStartingError") wait.starting = true
            }),
          ),
          Effect.retry({
            while: (error) => error._tag === "EnvironmentStartingError" || (wait.starting && isLost(error)),
            schedule: Schedule.spaced("2 seconds"),
          }),
          Effect.timeoutOrElse({
            duration: handStartsWithin,
            orElse: () => Effect.fail(presented.unavailable("The hand did not start within 3 minutes")),
          }),
          Effect.catchTag("EnvironmentNotFoundError", (error) =>
            Effect.fail(new HandAccess.NotFound({ sessionId, message: error.message })),
          ),
          Effect.catchTag("ForbiddenError", (error) =>
            store
              .removeBrainTokenIfUnchanged(presented.token)
              .pipe(
                Effect.andThen(Effect.fail(presented.unavailable(`Ren refused the brain token: ${error.message}`))),
              ),
          ),
          Effect.catchTag("EnvironmentUnavailableError", (error) => Effect.fail(presented.unavailable(error.message))),
          Effect.catchIf(
            (error) => error._tag !== "HandAccess.NotFound" && error._tag !== "HandAccess.Unavailable",
            (error) => Effect.fail(presented.unavailable(error.message)),
          ),
        )
      }),
      release: Effect.fn("RenClient.release")(function* (sessionId) {
        const presented = yield* withBrainToken(sessionId)
        return yield* ren.hands["hands.renew"]({ params: { id: sessionId } }).pipe(
          CurrentToken.withToken(presented.token),
          Effect.timeout(CurrentToken.renAnswersWithin),
          Effect.mapError((error) => presented.unavailable(error.message)),
        )
      }),
    })
  }),
)

export const connections = Layer.unwrap(
  Effect.gen(function* () {
    const info = yield* Brain.Info
    if (!info.vars.REN_URL) return Layer.empty
    return Layer.effect(
      HandConnections.Service,
      Effect.gen(function* () {
        const connections = yield* HandConnections.Service
        const env = yield* CredentialEnv.Service
        return HandConnections.Service.of({ ...connections, env: env.current })
      }),
    ).pipe(Layer.provide(HandConnections.layer.pipe(Layer.provide(layer), Layer.provide(FetchHttpClient.layer))))
  }),
)
