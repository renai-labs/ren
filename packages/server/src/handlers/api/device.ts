import { Device } from "@ren/core/device"
import { DevicePairing } from "@ren/core/device/pairing"
import { ForbiddenError, TooManyRequestsError } from "@ren/protocol/errors"
import { CurrentSession } from "@ren/protocol/middleware/authentication"
import { Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Auth } from "../../auth.js"
import { Primitive } from "../../primitive.js"

export const DeviceHandler = HttpApiBuilder.group(Api, "device", (handlers) =>
  Effect.gen(function* () {
    const devices = yield* Device.Service
    return handlers
      .handle("device.list", Primitive.list(devices.list))
      .handle("device.get", Primitive.get(devices.get))
      .handle("device.update", Primitive.update(devices.update))
      .handle("device.archive", Primitive.archive(devices.archive))
  }),
)

const limited = (error: DevicePairing.Limited) =>
  Effect.fail(new TooManyRequestsError({ message: error.message, retryAfterMs: error.retryAfterMs }))

export const DevicePairingHandler = HttpApiBuilder.group(Api, "devicePairing", (handlers) =>
  Effect.gen(function* () {
    const pairings = yield* DevicePairing.Service
    return handlers
      .handle("devicePairing.find", (request) =>
        Effect.gen(function* () {
          return yield* pairings.find(yield* Primitive.currentActor, request.payload.code)
        }).pipe(Effect.catchTags({ "Primitive.NotFound": Primitive.notFound, "DevicePairing.Limited": limited })),
      )
      .handle("devicePairing.approve", (request) =>
        Effect.gen(function* () {
          const session = yield* CurrentSession
          // oxlint-disable-next-line ren/no-comments -- An access token of the CLI or of another app has no sign-in time. Only a person in the browser, who saw the warnings, connects a computer.
          if (!session.session.authenticatedAt)
            return yield* new ForbiddenError({ message: "Approve this computer in the browser." })
          return yield* pairings.approve(yield* Primitive.currentActor, request.params.id)
        }).pipe(
          Effect.catchTags({
            "Primitive.NotFound": Primitive.notFound,
            "Primitive.Forbidden": Primitive.forbidden,
            "Primitive.Conflict": Primitive.conflict,
          }),
        ),
      )
      .handle("devicePairing.deny", (request) =>
        pairings.deny(request.params.id).pipe(Effect.catchTag("Primitive.NotFound", Primitive.notFound)),
      )
  }),
)

export const DevicePairingStartHandler = HttpApiBuilder.group(Api, "devicePairingStart", (handlers) =>
  Effect.gen(function* () {
    const pairings = yield* DevicePairing.Service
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
  }),
)
