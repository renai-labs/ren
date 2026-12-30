export * as DeviceApi from "./device-api.js"

import { Signature } from "@ren/schema/signature"
import { Space } from "@ren/schema/space"
import { Context, ErrorReporter, Schema } from "effect"
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSchema,
  HttpApiSecurity,
} from "effect/http-api"
import { Device } from "@ren/schema/device"
import { DeviceBrowsers } from "@ren/schema/device-browsers"
import { Machine } from "@ren/schema/machine"
import { HandApi } from "./hand-api.js"

export class DeviceRemovedError extends Schema.TaggedError<DeviceRemovedError>()(
  "DeviceRemovedError",
  { message: Schema.String },
  { httpApiStatus: 401 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class NoRelayError extends Schema.TaggedError<NoRelayError>()(
  "NoRelayError",
  { message: Schema.String },
  { httpApiStatus: 404 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class ExecutorTooOldError extends Schema.TaggedError<ExecutorTooOldError>()(
  "ExecutorTooOldError",
  { message: Schema.String, minimum: Schema.String },
  { httpApiStatus: 426 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class CallingDevice extends Context.Service<CallingDevice, { readonly deviceId: Device.ID }>()(
  "@ren/hand-api/CallingDevice",
) {}

export class DeviceAuthentication extends HttpApiMiddleware.Service<
  DeviceAuthentication,
  { provides: CallingDevice }
>()("@ren/hand-api/DeviceAuthentication", {
  error: DeviceRemovedError,
  security: { bearer: HttpApiSecurity.bearer },
}) {}

export interface ConnectInput extends Schema.Schema.Type<typeof ConnectInput> {}
export const ConnectInput = Schema.Struct({
  executorVersion: Schema.String,
  os: Device.Os,
  arch: Device.Arch,
  root: Schema.String.check(Schema.isStartingWith("/")),
  abilities: Machine.Abilities,
  browsers: DeviceBrowsers.Names,
}).annotate({ identifier: "DeviceApi.ConnectInput" })

export interface Connection extends Schema.Schema.Type<typeof Connection> {}
export const Connection = Schema.Struct({
  machineId: Machine.ID,
  generation: Schema.Int,
  connectUrl: Schema.String,
  connectToken: Schema.RedactedFromValue(Schema.String),
  reportToken: Schema.RedactedFromValue(Schema.String),
  publicKeys: Schema.Array(Signature.PublicKey),
  refusals: Schema.Array(HandApi.RefuseInput).annotate({
    description:
      "The brains that were refused in the last 16 minutes. The executor stores them before it opens the line.",
  }),
  spaceIds: Schema.Array(Space.ID).annotate({
    description: "The spaces that can use it. The executor removes the drive copy of every other space.",
  }),
}).annotate({ identifier: "DeviceApi.Connection" })

const LinkGroup = HttpApiGroup.make("device")
  .add(
    HttpApiEndpoint.post("device.connect", "/device/connect", {
      payload: ConnectInput,
      success: Connection,
      error: [NoRelayError, ExecutorTooOldError],
    }),
  )
  .add(
    HttpApiEndpoint.get("device.relay", "/device/relay", {
      success: Schema.Struct({
        connectUrl: Schema.String.annotate({ description: "Where a line of this device belongs now." }),
      }),
      error: NoRelayError,
    }),
  )
  .add(HttpApiEndpoint.post("device.leave", "/device/leave", { success: HttpApiSchema.NoContent }))
  .middleware(DeviceAuthentication)

export class ReportRefusedError extends Schema.TaggedError<ReportRefusedError>()(
  "ReportRefusedError",
  { message: Schema.String },
  { httpApiStatus: 403 },
) {
  override readonly [ErrorReporter.ignore] = true
}

const PresenceGroup = HttpApiGroup.make("presence").add(
  HttpApiEndpoint.post("presence.report", "/device/presence", {
    headers: Schema.Struct({ authorization: Schema.String }),
    payload: Schema.Struct({ isOnline: Schema.Boolean, at: Schema.DateTimeUtc }),
    success: HttpApiSchema.NoContent,
    error: ReportRefusedError,
  }),
)

export const PublicKeys = Schema.NonEmptyArray(Signature.PublicKey)

const KeysGroup = HttpApiGroup.make("keys").add(
  HttpApiEndpoint.get("keys.list", "/device/public-keys", { success: PublicKeys }),
)

export const Api = HttpApi.make("device").add(LinkGroup).add(PresenceGroup).add(KeysGroup)
