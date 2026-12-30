import { Device } from "@ren/core/device"
import { DevicePairing } from "@ren/core/device/pairing"
import { DeviceProgram } from "@ren/core/device/program"
import { ForbiddenError, TooManyRequestsError } from "@ren/protocol/errors"
import { CurrentSession } from "@ren/protocol/middleware/authentication"
import { Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Auth } from "../../auth.js"
import { Primitive } from "../../primitive.js"

// oxlint-disable-next-line ren/no-comments -- A person on a page of Ren. An access token has no sign-in time. A page of another origin can send a person's cookie without a preflight, but it cannot choose the Origin header.
const isAtBrowser = Effect.fnUntraced(function* (auth: Auth.Service["Service"]) {
  const session = yield* CurrentSession
  const origin = (yield* HttpServerRequest.HttpServerRequest).headers.origin
  return Boolean(session.session.authenticatedAt) && Boolean(origin) && auth.trustedOrigins.includes(origin ?? "")
})

const requireBrowser = Effect.fnUntraced(function* (auth: Auth.Service["Service"]) {
  if (!(yield* isAtBrowser(auth)))
    return yield* new ForbiddenError({ message: "Approve or deny this computer on its page in Ren." })
})

export const DeviceHandler = HttpApiBuilder.group(Api, "device", (handlers) =>
  Effect.gen(function* () {
    const devices = yield* Device.Service
    const auth = yield* Auth.Service
    return handlers
      .handle("device.list", Primitive.list(devices.list))
      .handle("device.get", Primitive.get(devices.get))
      .handle("device.update", (request) =>
        Effect.gen(function* () {
          const isInBrowser = yield* isAtBrowser(auth)
          return yield* devices.update(yield* Primitive.currentActor, request.params.id, request.payload, {
            isInBrowser,
          })
        }).pipe(Effect.catchTags(Primitive.failures)),
      )
      .handle("device.archive", Primitive.archive(devices.archive))
  }),
)

const limited = (error: DevicePairing.Limited) =>
  Effect.fail(new TooManyRequestsError({ message: error.message, retryAfterMs: error.retryAfterMs }))

export const DevicePairingHandler = HttpApiBuilder.group(Api, "devicePairing", (handlers) =>
  Effect.gen(function* () {
    const pairings = yield* DevicePairing.Service
    const auth = yield* Auth.Service
    return handlers
      .handle("devicePairing.find", (request) =>
        Effect.gen(function* () {
          return yield* pairings.find(yield* Primitive.currentActor, request.payload.code)
        }).pipe(Effect.catchTags({ "Primitive.NotFound": Primitive.notFound, "DevicePairing.Limited": limited })),
      )
      .handle("devicePairing.approve", (request) =>
        Effect.gen(function* () {
          yield* requireBrowser(auth)
          return yield* pairings.approve(yield* Primitive.currentActor, request.params.id, request.payload)
        }).pipe(
          Effect.catchTags({
            "Primitive.NotFound": Primitive.notFound,
            "Primitive.Forbidden": Primitive.forbidden,
            "Primitive.Conflict": Primitive.conflict,
          }),
        ),
      )
      .handle("devicePairing.deny", (request) =>
        requireBrowser(auth).pipe(
          Effect.andThen(pairings.deny(request.params.id)),
          Effect.catchTag("Primitive.NotFound", Primitive.notFound),
        ),
      )
  }),
)

export const DevicePairingStartHandler = HttpApiBuilder.group(Api, "devicePairingStart", (handlers) =>
  Effect.gen(function* () {
    const pairings = yield* DevicePairing.Service
    const programs = yield* DeviceProgram.Service
    const auth = yield* Auth.Service
    return handlers
      .handle("devicePairingStart.start", (request) =>
        Effect.gen(function* () {
          const headers = new Headers((yield* HttpServerRequest.HttpServerRequest).headers)
          return yield* pairings.start(request.payload, auth.addressOf(headers))
        }).pipe(Effect.catchTags({ "Primitive.NotFound": Primitive.notFound, "DevicePairing.Limited": limited })),
      )
      .handle("devicePairingStart.claim", (request) =>
        pairings
          .claim(request.params.id, request.payload.secret)
          .pipe(Effect.catchTags({ "Primitive.NotFound": Primitive.notFound, "DevicePairing.Limited": limited })),
      )
      .handle("devicePairingStart.program", (request) =>
        programs.find(request.query).pipe(Effect.catchTag("Primitive.NotFound", Primitive.notFound)),
      )
  }),
)
