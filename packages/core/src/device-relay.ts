export * as DeviceRelay from "./device-relay.js"

import { DeviceToken } from "@ren/hand-api/device-token"
import type { HandApi } from "@ren/hand-api/hand-api"
import { RelayApi } from "@ren/hand-api/relay-api"
import type { Device } from "@ren/schema/device"
import { Clock, Config, Context, Duration, Effect, Layer, Option, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { Deployment } from "./deployment.js"
import { Signer } from "./signer.js"

export class Unavailable extends Schema.TaggedError<Unavailable>()("DeviceRelay.Unavailable", {
  message: Schema.String,
}) {}

export interface Address {
  readonly connectUrl: string
  readonly callUrl: string
}

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- Whether the lines of this relay stay open while this server restarts.
  readonly keepsLines: boolean
  readonly address: (device: Device.ID) => Address
  // oxlint-disable-next-line ren/no-comments -- Both go to the relay that the device uses, which can be one from before a change of the setting.
  readonly disconnect: (device: Device.ID, callUrl: string) => Effect.Effect<void, Unavailable>
  readonly refuse: (
    device: Device.ID,
    callUrl: string,
    refusals: ReadonlyArray<HandApi.RefuseInput>,
  ) => Effect.Effect<void, Unavailable>
}

// oxlint-disable-next-line ren/no-comments -- None on a Ren that has no relay, where nobody can connect a device.
export class Service extends Context.Service<Service, Option.Option<Interface>>()("@ren/core/DeviceRelay") {}

const baseOf = (device: Device.ID, callUrl: string) => callUrl.replace(`/devices/${device}`, "")

// oxlint-disable-next-line ren/no-comments -- The relay in a Ren server keeps its lines in memory. Such an address names one, also when Ren uses another relay now.
export const isInServer = (device: Device.ID, callUrl: string) => callUrl.endsWith(`/relay/devices/${device}`)

const answerWithin = Duration.seconds(5)

const encodeRefusal = HttpClientRequest.schemaBodyJson(RelayApi.RefuseInput)

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const kind = yield* Deployment.deviceRelay
    if (Option.isNone(kind)) return Option.none()
    const inRen = (name: string) => Config.map(Config.String(name), (url) => `${url.replace(/\/$/u, "")}/relay`)
    const elsewhere = Config.map(Config.String("DEVICE_RELAY_URL"), (url) => url.replace(/\/$/u, ""))
    // oxlint-disable-next-line ren/no-comments -- Brains and this server can reach Ren at an address that a person's computer cannot.
    const base = yield* kind.value === "server" ? inRen("REN_URL") : elsewhere
    const publicBase = yield* kind.value === "server" ? inRen("BETTER_AUTH_URL") : elsewhere
    const signer = yield* Signer.Service
    const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
    const send = Effect.fnUntraced(
      function* (device: Device.ID, request: HttpClientRequest.HttpClientRequest) {
        const token = yield* signer.sign("hand", {
          typ: DeviceToken.RelayClaims.fields.typ.literal,
          device,
          exp: Math.floor((yield* Clock.currentTimeMillis) / 1000) + DeviceToken.lifetimeSeconds.relay,
        })
        yield* http.execute(HttpClientRequest.bearerToken(request, token))
      },
      Effect.scoped,
      Effect.timeout(answerWithin),
      Effect.mapError((error) => new Unavailable({ message: `The relay of devices does not answer: ${error._tag}` })),
    )
    return Option.some<Interface>({
      keepsLines: kind.value === "cloudflare",
      address: (device) => ({
        connectUrl: `${publicBase}${RelayApi.paths.connect(device)}`,
        callUrl: `${base}/devices/${device}`,
      }),
      disconnect: Effect.fn("DeviceRelay.disconnect")((device: Device.ID, callUrl: string) =>
        send(device, HttpClientRequest.post(`${baseOf(device, callUrl)}${RelayApi.paths.disconnect(device)}`)),
      ),
      refuse: Effect.fn("DeviceRelay.refuse")(
        (device: Device.ID, callUrl: string, refusals: ReadonlyArray<HandApi.RefuseInput>) =>
          encodeRefusal(HttpClientRequest.post(`${baseOf(device, callUrl)}${RelayApi.paths.refuse(device)}`), {
            refusals,
          }).pipe(
            Effect.orDie,
            Effect.flatMap((request) => send(device, request)),
          ),
      ),
    })
  }),
)
