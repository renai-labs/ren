import { Device } from "@ren/schema/device"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { ConflictError, ForbiddenError, InvalidRequestError, NotFoundError, TooManyRequestsError } from "../errors.js"
import { Exposure } from "../exposure.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"

const params = { id: Device.PairingID }

export const DevicePairingGroup = HttpApiGroup.make("devicePairing")
  .add(
    HttpApiEndpoint.post("devicePairing.find", "/device-pairings/find", {
      payload: Device.FindPairingInput,
      success: Device.PairingRequest,
      error: [NotFoundError, TooManyRequestsError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "devicePairing.find",
        summary: "Find a device pairing by its code",
        description:
          "Return the computer that waits with this code. A person can try 10 codes a minute. A code that was used or has expired is not found.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("devicePairing.approve", "/device-pairings/:id/approve", {
      params,
      payload: Device.ApproveInput,
      success: Device.Info,
      error: [NotFoundError, ForbiddenError, ConflictError, InvalidRequestError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "devicePairing.approve",
        summary: "Approve a device pairing",
        description:
          "Connect the computer to the active organization as the caller’s device. Only the caller’s personal space can use it at first. Needs a session in the browser: an access token cannot approve.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("devicePairing.deny", "/device-pairings/:id/deny", {
      params,
      success: HttpApiSchema.NoContent,
      error: [NotFoundError, ForbiddenError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "devicePairing.deny",
        summary: "Deny a device pairing",
        description: "End a pairing that waits. Its terminal stops. Needs a session in the browser.",
      }),
    ),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
  .annotate(Exposure, "internal")
  .annotateMerge(OpenApi.annotations({ title: "devicePairing" }))

export const DevicePairingStartGroup = HttpApiGroup.make("devicePairingStart")
  .add(
    HttpApiEndpoint.post("devicePairingStart.start", "/device-pairings", {
      payload: Device.StartPairingInput,
      success: Device.Pairing,
      error: [NotFoundError, TooManyRequestsError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "devicePairingStart.start",
        summary: "Start a device pairing",
        description:
          "Return a code that a signed-in person approves in the browser within 10 minutes. Nobody is signed in here, so one network address can start 10 pairings a minute. `NotFoundError` on a Ren that does not connect devices.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("devicePairingStart.claim", "/device-pairings/:id/claim", {
      params,
      payload: Schema.Struct({ secret: Schema.RedactedFromValue(Schema.String) }),
      success: Device.Claimed,
      error: [NotFoundError, TooManyRequestsError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "devicePairingStart.claim",
        summary: "Ask for the result of a device pairing",
        description:
          "The terminal calls it every 2 seconds with its secret. After the approval each call returns a new device token and ends the one before it, so a lost answer costs nothing.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("devicePairingStart.program", "/device-program", {
      query: Schema.Struct({ os: Device.Os, arch: Device.Arch }),
      success: Device.Program,
      error: NotFoundError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "devicePairingStart.program",
        summary: "Find the program for a computer",
        description:
          "Return the version that Ren wants now, a download link that works for an hour, and the SHA-256 that the computer checks before it starts the file. The computer asks at each connection and once an hour.",
      }),
    ),
  )
  .annotate(Exposure, "internal")
  .annotateMerge(OpenApi.annotations({ title: "devicePairingStart" }))
