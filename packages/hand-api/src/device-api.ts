export * as DeviceApi from "./device-api.js"

import type { Device } from "@ren/schema/device"
import { Context, ErrorReporter, Schema } from "effect"
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSchema,
  HttpApiSecurity,
} from "effect/http-api"

export class DeviceRemovedError extends Schema.TaggedError<DeviceRemovedError>()(
  "DeviceRemovedError",
  { message: Schema.String },
  { httpApiStatus: 401 },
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

const LinkGroup = HttpApiGroup.make("device")
  .add(HttpApiEndpoint.post("device.leave", "/device/leave", { success: HttpApiSchema.NoContent }))
  .middleware(DeviceAuthentication)

export const Api = HttpApi.make("device").add(LinkGroup)
