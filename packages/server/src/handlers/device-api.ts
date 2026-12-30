import { Device } from "@ren/core/device"
import { DeviceRelay } from "@ren/core/device-relay"
import { DeviceLine } from "@ren/core/device/line"
import { Signer } from "@ren/core/signer"
import { DeviceApi } from "@ren/hand-api/device-api"
import { Effect, Option } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const DeviceLinkHandler = HttpApiBuilder.group(DeviceApi.Api, "device", (handlers) =>
  Effect.gen(function* () {
    const devices = yield* Device.Service
    const line = yield* DeviceLine.Service
    const relay = yield* DeviceRelay.Service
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
      .handle("device.relay", () =>
        Effect.flatMap(DeviceApi.CallingDevice, (caller) =>
          Option.match(relay, {
            onNone: () => Effect.fail(new DeviceApi.NoRelayError({ message: "This Ren connects no devices." })),
            onSome: (found) => Effect.succeed({ connectUrl: found.address(caller.deviceId).connectUrl }),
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

export const DeviceKeysHandler = HttpApiBuilder.group(DeviceApi.Api, "keys", (handlers) =>
  Effect.map(Signer.Service, (signer) =>
    handlers.handle("keys.list", () => signer.publicKeys("hand").pipe(Effect.orDie)),
  ),
)
