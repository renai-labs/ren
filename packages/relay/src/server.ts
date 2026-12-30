export * as RelayServer from "./server.js"

import { RelayFrames } from "@ren/hand-api/relay-frames"
import type { Device } from "@ren/schema/device"
import { Clock, Duration, Effect, FiberMap, Layer, Option, Queue, Stream } from "effect"
import { HttpMiddleware, HttpRouter, type HttpServerRequest, HttpServerResponse } from "effect/http"
import { Socket } from "effect/socket"
import { Alarms } from "./alarms.js"
import { Lines } from "./lines.js"
import { Records } from "./records.js"
import { Relay } from "./relay.js"
import { Routes } from "./routes.js"

export const prefix = "/relay"

// oxlint-disable-next-line ren/no-comments -- For the HTTP server that mounts the relay. Bun drops a frame for a socket that is too far behind, and a dropped frame is a hole in a file. So it closes the line.
export const websocket = { closeOnBackpressureLimit: true } as const

export const relay = Layer.effect(
  Relay.Service,
  Effect.gen(function* () {
    const due = yield* Queue.unbounded<Device.ID>()
    const timers = yield* FiberMap.make<Device.ID>()
    const alarms = Alarms.Service.of({
      set: Effect.fnUntraced(function* (device, at) {
        if (Option.isNone(at)) return yield* FiberMap.remove(timers, device)
        const now = yield* Clock.currentTimeMillis
        yield* FiberMap.run(
          timers,
          device,
          Effect.sleep(Duration.millis(Math.max(0, at.value - now))).pipe(
            Effect.andThen(Queue.offer(due, device)),
            Effect.withErrorReporting,
          ),
        )
      }),
    })
    const built = yield* Layer.build(Relay.layer.pipe(Layer.provide(Layer.succeed(Alarms.Service)(alarms))))
    const service = yield* Relay.Service.pipe(Effect.provide(built))
    yield* Stream.fromQueue(due).pipe(
      Stream.mapEffect((device) => service.tick(device).pipe(Effect.catchCause(Effect.logError)), {
        concurrency: "unbounded",
      }),
      Stream.runDrain,
      Effect.withErrorReporting,
      Effect.forkScoped,
    )
    return service
  }),
).pipe(Layer.provide([Lines.layerMemory, Records.layerMemory]))

const connect = Effect.fnUntraced(function* (
  service: Relay.Interface,
  device: Device.ID,
  request: HttpServerRequest.HttpServerRequest,
) {
  if (request.headers["sec-websocket-protocol"] !== RelayFrames.subprotocol)
    return HttpServerResponse.empty({ status: 400 })
  const admitted = yield* service.admit(device, {
    authorization: request.headers.authorization,
    reportToken: request.headers[RelayFrames.reportTokenHeader],
  })
  if (Option.isNone(admitted)) return Relay.unauthorized
  const socket = yield* request.upgrade
  const writer = yield* socket.writer
  const reader = yield* socket.reader
  const send = (frame: string | Uint8Array) => Effect.ignore(writer.write(frame))
  yield* service.opened(device, {
    ...admitted.value,
    socket: { send, close: (code, reason) => Effect.ignore(writer.write(new Socket.CloseEvent(code, reason))) },
  })
  yield* reader.pull.pipe(
    Effect.flatMap(
      Effect.forEach((frame) => service.received(device, admitted.value.connection, frame), { discard: true }),
    ),
    Effect.forever,
    Effect.catch(() => Effect.void),
    Effect.ensuring(service.closed(device, admitted.value.connection)),
  )
  return HttpServerResponse.empty()
})

export const layer = HttpRouter.addAll(
  Effect.gen(function* () {
    const service = yield* Relay.Service
    return [
      ...(yield* Routes.calls),
      HttpRouter.route(
        "GET",
        "/devices/:device/connect",
        Routes.ofDevice((device, request) => connect(service, device, request)),
      ),
    ]
  }),
  { prefix },
)

// oxlint-disable-next-line ren/no-comments -- Build this layer after the HTTP server, so that it stops first: a server that stops takes no new connection and waits for the open ones.
export const reconnectBeforeStop = Layer.effectDiscard(
  Effect.flatMap(Relay.Service, (service) => Effect.addFinalizer(() => service.stop)),
)

// oxlint-disable-next-line ren/no-comments -- A span of the HTTP server has the request's headers, and a device sends its report token in one of them.
export const withoutHttpSpans = Layer.succeed(HttpMiddleware.TracerDisabledWhen)((request) =>
  request.url.startsWith(`${prefix}/`),
)
