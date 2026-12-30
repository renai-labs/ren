import { Device } from "@ren/core/device"
import { DeviceLine } from "@ren/core/device/line"
import { DeviceApi } from "@ren/hand-api/device-api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const DeviceLinkHandler = HttpApiBuilder.group(DeviceApi.Api, "device", (handlers) =>
  Effect.gen(function* () {
    const devices = yield* Device.Service
    const line = yield* DeviceLine.Service
    return handlers
      .handle("device.connect", (request) =>
        Effect.flatMap(DeviceApi.CallingDevice, (caller) => line.connect(caller.deviceId, request.payload)).pipe(
          Effect.catchTags({
            "DeviceLine.NoRelay": (error) => Effect.fail(new DeviceApi.NoRelayError({ message: error.message })),
            "DeviceLine.Removed": (error) => Effect.fail(new DeviceApi.DeviceRemovedError({ message: error.message })),
            "DeviceLine.TooOld": (error) =>
              Effect.fail(new DeviceApi.ExecutorTooOldError({ message: error.message, minimum: error.minimum })),
          }),
        ),
      )
      .handle("device.leave", () => Effect.flatMap(DeviceApi.CallingDevice, (caller) => devices.leave(caller.deviceId)))
  }),
)

export const DevicePresenceHandler = HttpApiBuilder.group(DeviceApi.Api, "presence", (handlers) =>
  Effect.gen(function* () {
    const line = yield* DeviceLine.Service
    return handlers.handle("presence.report", (request) =>
      line
        .report(request.headers.authorization.replace(/^bearer /iu, ""), request.payload)
        .pipe(
          Effect.catchTag("DeviceLine.ReportRefused", (error) =>
            Effect.fail(new DeviceApi.ReportRefusedError({ message: error.message })),
          ),
        ),
    )
  }),
)
