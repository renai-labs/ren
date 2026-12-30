import { Device } from "@ren/core/device"
import { DeviceApi } from "@ren/hand-api/device-api"
import { Effect, Layer, Option, Redacted } from "effect"

export const DeviceAuthenticationLayer = Layer.effect(
  DeviceApi.DeviceAuthentication,
  Effect.gen(function* () {
    const devices = yield* Device.Service
    return DeviceApi.DeviceAuthentication.of({
      bearer: Effect.fn("DeviceAuthentication.bearer")(function* (httpEffect, options) {
        const id = yield* devices.authenticate(Redacted.value(options.credential))
        if (Option.isNone(id))
          return yield* new DeviceApi.DeviceRemovedError({ message: "This device was removed from Ren." })
        return yield* Effect.provideService(httpEffect, DeviceApi.CallingDevice, { deviceId: id.value })
      }),
    })
  }),
)
