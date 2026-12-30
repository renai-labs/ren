import { Device } from "@ren/core/device"
import { DeviceApi } from "@ren/hand-api/device-api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const DeviceLinkHandler = HttpApiBuilder.group(DeviceApi.Api, "device", (handlers) =>
  Effect.gen(function* () {
    const devices = yield* Device.Service
    return handlers.handle("device.leave", () =>
      Effect.flatMap(DeviceApi.CallingDevice, (caller) => devices.leave(caller.deviceId)),
    )
  }),
)
