export * as Routes from "./routes.js"

import { PreviewFrames } from "@ren/hand-api/preview-frames"
import { RelayApi } from "@ren/hand-api/relay-api"
import { Device } from "@ren/schema/device"
import { Effect, Option, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { Relay } from "./relay.js"

const Params = HttpRouter.schemaPathParams(Schema.Struct({ device: Device.ID }))

export const ofDevice = <E, R>(
  answer: (
    device: Device.ID,
    request: HttpServerRequest.HttpServerRequest,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) =>
  Effect.gen(function* () {
    const params = yield* Effect.option(Params)
    if (Option.isNone(params)) return HttpServerResponse.empty({ status: 404 })
    return yield* answer(params.value.device, yield* HttpServerRequest.HttpServerRequest)
  })

const answerRen = (isAccepted: boolean) => (isAccepted ? HttpServerResponse.empty({ status: 204 }) : Relay.unauthorized)

export const calls = Effect.gen(function* () {
  const relay = yield* Relay.Service
  return [
    HttpRouter.route(
      "POST",
      "/devices/:device/v1/rpc",
      ofDevice((device) => relay.call(device)),
    ),
    HttpRouter.route(
      "POST",
      `/devices/:device${PreviewFrames.path}`,
      ofDevice((device) => relay.call(device, PreviewFrames.path)),
    ),
    HttpRouter.route(
      "POST",
      "/devices/:device/disconnect",
      ofDevice((device, request) => Effect.map(relay.disconnect(device, request.headers.authorization), answerRen)),
    ),
    HttpRouter.route(
      "POST",
      "/devices/:device/refuse",
      ofDevice((device, request) =>
        HttpServerRequest.schemaBodyJson(RelayApi.RefuseInput).pipe(
          Effect.flatMap((input) => relay.refuse(device, request.headers.authorization, input)),
          Effect.map(answerRen),
          Effect.catchTag("SchemaError", () => Effect.succeed(HttpServerResponse.empty({ status: 400 }))),
        ),
      ),
    ),
  ] as const
})
