export * as RenClient from "./ren-client.js"

import { Feature, RenApi } from "@ren/brain-api/ren-api"
import { HandAccess } from "./hand/access.js"
import { HandError } from "./hand/error.js"
import { HandConnections } from "./hand/connections.js"
import { DriveLinks } from "./hand/drive-links.js"
import { DateTime, Duration, Effect, Layer, Option, Predicate, Schedule } from "effect"
import { FetchHttpClient, HttpClientError, type HttpClientResponse } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Brain } from "./brain.js"
import { CredentialEnv } from "./credential-env.js"
import { CurrentToken } from "./current-token.js"
import { Fence } from "./fence.js"
import { ModelStore } from "./model-store.js"
import { RenAddress } from "./ren-address.js"

// oxlint-disable-next-line ren/no-comments -- Ren answers HandStartingError while the chat's hand starts; a new remote hand takes about 2 minutes (E2B gives its executor 2 minutes, `handBootWithin`). The brain asks again every 2 seconds, also after a lost connection during that wait.
export const handStartsWithin = Duration.minutes(3)

// oxlint-disable-next-line ren/no-comments -- A connection lost on the way, such as a kept-alive one that the other side closed. The access asks again once at once, so one lost connection is not a Ren that does not answer.
const isLost = (error: unknown) => HttpClientError.isHttpClientError(error) && error.reason._tag === "TransportError"

const decodeAccess = HttpApiClient.decodeResponse(RenApi, { group: "hands", endpoint: "hands.access" })
const decodeRenew = HttpApiClient.decodeResponse(RenApi, { group: "hands", endpoint: "hands.renew" })

const missingRoute = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
  if (response.status !== 404) return false
  const body = yield* response.json
  return !body || (Predicate.isObject(body) && !Array.isArray(body) && !Predicate.hasProperty(body, "_tag"))
})

// oxlint-disable-next-line ren/no-comments -- The type of an error's `name` hides that Ren can send null: `Error.name` is a string.
const nameOf = (error: { readonly name: string | null }, otherwise: string) => error.name ?? otherwise

const noToken = HandError.retryLater("noToken", "Ren needs to renew this chat's access.")
const unreachable = HandError.retryLater("renUnreachable", "Ren can't be reached.")
const stillStarting = HandError.retryLater("stillStarting", "The device is still starting.")

export const layer = Layer.effect(
  HandAccess.Service,
  Effect.gen(function* () {
    const info = yield* Brain.Info
    const brainToken = yield* CurrentToken.Service
    const store = yield* ModelStore.Service
    const fence = yield* Fence.Service
    if (!info.vars.REN_URL) return yield* Effect.die(new Error("RenClient needs REN_URL"))
    const ren = yield* CurrentToken.client(info.vars.REN_URL).pipe(Effect.provide(RenAddress.http))
    const withBrainToken = Effect.gen(function* () {
      if (yield* fence.isRetired) return yield* noToken
      const token = yield* brainToken.current
      if (Option.isNone(token) || (yield* fence.isRetired)) return yield* noToken
      return {
        token: token.value,
        errors: {
          UnauthorizedError: () => store.removeBrainTokenIfUnchanged(token.value).pipe(Effect.andThen(noToken)),
          ForbiddenError: () => noToken,
          GenerationRetiredError: (error: { readonly message: string }) =>
            fence.retire(error.message).pipe(Effect.andThen(noToken)),
          TimeoutError: () => unreachable,
          HttpClientError: (error: HttpClientError.HttpClientError) =>
            isLost(error)
              ? unreachable
              : HandError.retryLater("startFailed", "Ren couldn't complete the device request."),
          SchemaError: () => HandError.retryLater("startFailed", "Ren returned an unexpected device response."),
        },
      }
    })
    return HandAccess.Service.of({
      open: Effect.fn("RenClient.open")(function* (sessionId, options) {
        const presented = yield* withBrainToken
        const wait = { starting: false }
        const request = {
          params: { id: sessionId },
          query: { ...(options.unreachable && { unreachable: "true" as const }), features: Feature.delivered },
        }
        return yield* Effect.gen(function* () {
          const response = yield* ren.hands["hands.access"]({ ...request, responseMode: "response-only" })
          if (yield* missingRoute(response)) return yield* ren.hands["environments.access"](request)
          return yield* decodeAccess(response)
        }).pipe(
          CurrentToken.withToken(presented.token),
          Effect.timeout(CurrentToken.renAnswersWithin),
          Effect.retry({ times: 1, while: isLost }),
          Effect.tapError((error) =>
            Effect.sync(() => {
              wait.starting =
                error._tag === "HandStartingError" ||
                error._tag === "EnvironmentStartingError" ||
                (wait.starting && isLost(error))
            }),
          ),
          Effect.retry({
            while: () => !options.refresh && wait.starting,
            schedule: Schedule.spaced("2 seconds"),
          }),
          Effect.timeoutOrElse({
            duration: handStartsWithin,
            orElse: () => (wait.starting ? stillStarting : unreachable),
          }),
          Effect.catchTags({
            ...presented.errors,
            HandStartingError: () => stillStarting,
            EnvironmentStartingError: () => stillStarting,
            EnvironmentNotFoundError: () => Effect.fail(HandError.failed("noHand", "This chat has no device.")),
            EnvironmentUnavailableError: () =>
              Effect.fail(HandError.failed("startFailed", "Ren couldn't get access to the device.")),
            HandNotFoundError: (error) => {
              switch (error.reason) {
                case "noHand":
                  return Effect.fail(HandError.failed("noHand", "This chat has no device."))
                case "typeRemoved":
                  return Effect.fail(HandError.failed("deviceTypeRemoved", "This chat's device type was removed."))
                case "deviceRemoved":
                  return Effect.fail(
                    HandError.failed("deviceRemoved", `${nameOf(error, "This device")} was removed from Ren.`),
                  )
                case "spaceRemoved":
                  return Effect.fail(
                    HandError.failed("spaceRemoved", `This space can no longer use ${nameOf(error, "this device")}.`),
                  )
              }
            },
            HandFailedError: (error) =>
              Effect.fail(
                HandError.failed(
                  error.reason === "capacity" ? "noCapacity" : "startFailed",
                  error.message,
                  error.retryAt,
                ),
              ),
            HandOfflineError: (error) =>
              Effect.fail(
                HandError.failed("offline", `${error.name} offline since ${DateTime.formatIso(error.since)}.`),
              ),
            SessionMovingError: () => Effect.fail(HandError.failed("moving", "This chat is moving to another device.")),
          }),
        )
      }),
      startCheckpoint: Effect.fn("RenClient.startCheckpoint")(function* (sessionId, machineId) {
        const presented = yield* withBrainToken
        return yield* ren.checkpoints["checkpoints.start"]({
          params: { id: sessionId },
          query: { ...(machineId && { machineId }) },
        }).pipe(
          CurrentToken.withToken(presented.token),
          Effect.timeout(CurrentToken.renAnswersWithin),
          Effect.asSome,
          Effect.catchTags({ ...presented.errors, LinkRefusedError: () => Effect.succeedNone }),
        )
      }),
      finishCheckpoint: Effect.fn("RenClient.finishCheckpoint")(function* (sessionId, payload) {
        const presented = yield* withBrainToken
        yield* ren.checkpoints["checkpoints.finish"]({ params: { id: sessionId }, payload }).pipe(
          CurrentToken.withToken(presented.token),
          Effect.timeout(CurrentToken.renAnswersWithin),
          Effect.retry({ times: 1, while: isLost }),
          Effect.catchTags(presented.errors),
        )
      }),
      renew: Effect.fn("RenClient.renew")(function* (sessionId) {
        const presented = yield* withBrainToken
        const params = { id: sessionId }
        return yield* Effect.gen(function* () {
          const response = yield* ren.hands["hands.renew"]({ params, responseMode: "response-only" })
          if (yield* missingRoute(response)) return yield* ren.hands["environments.release"]({ params })
          return yield* decodeRenew(response)
        }).pipe(
          CurrentToken.withToken(presented.token),
          Effect.timeout(CurrentToken.renAnswersWithin),
          Effect.catchTags(presented.errors),
        )
      }),
    })
  }),
)

export const connections = Layer.unwrap(
  Effect.gen(function* () {
    const info = yield* Brain.Info
    const url = info.vars.REN_URL
    if (!url) return Layer.empty
    return Layer.effect(
      HandConnections.Service,
      Effect.gen(function* () {
        const connections = yield* HandConnections.Service
        const env = yield* CredentialEnv.Service
        const links = yield* DriveLinks.make(url).pipe(Effect.provide(FetchHttpClient.layer))
        return HandConnections.Service.of({ ...connections, env: env.current, links })
      }),
    ).pipe(Layer.provide(HandConnections.layer.pipe(Layer.provide(layer), Layer.provide(FetchHttpClient.layer))))
  }),
)
