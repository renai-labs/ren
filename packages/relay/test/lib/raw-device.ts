export * as RawDevice from "./raw-device.js"

import { RelayApi } from "@ren/hand-api/relay-api"
import { RelayFrames } from "@ren/hand-api/relay-frames"
import { Effect, Queue, Schema } from "effect"
import { Socket } from "effect/socket"
import { TestRen } from "./ren.js"

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(RelayFrames.FromRelay))

export const open = Effect.fnUntraced(function* (
  computer: TestRen.Computer,
  tokens?: { readonly connectToken: string; readonly reportToken: string },
) {
  const signed = tokens ?? (yield* TestRen.connectTokens(computer))
  const url = `${computer.relayUrl}${RelayApi.paths.connect(computer.device)}`
  const socket = yield* Socket.makeWebSocket(url.replace("http", "ws"), {
    protocols: [RelayFrames.subprotocol],
    headers: { authorization: `Bearer ${signed.connectToken}`, [RelayFrames.reportTokenHeader]: signed.reportToken },
  })
  const reader = yield* socket.reader
  const writer = yield* socket.writer
  const pongs = yield* Queue.unbounded<string>()
  const frames = yield* Queue.unbounded<RelayFrames.FromRelay | Uint8Array, Socket.SocketError>()
  yield* reader.pull.pipe(
    Effect.flatMap((batch) =>
      Queue.offerAll(
        frames,
        batch.flatMap((frame) => {
          if (frame === RelayFrames.pong) {
            Queue.offerUnsafe(pongs, RelayFrames.pong)
            return []
          }
          return [typeof frame === "string" ? decode(frame) : frame]
        }),
      ),
    ),
    Effect.forever,
    Effect.catchCause((cause) => Queue.failCause(frames, cause)),
    Effect.forkScoped,
  )
  const send = (frame: RelayFrames.FromDevice | object | string | Uint8Array) =>
    writer.write(typeof frame === "string" || frame instanceof Uint8Array ? frame : JSON.stringify(frame))
  const bytes = new Map<number, number>()
  const callOf = (frame: RelayFrames.FromRelay | Uint8Array) => {
    if (frame instanceof Uint8Array) return RelayFrames.decodeBody(frame).call
    return "call" in frame ? frame.call : 0
  }
  return {
    bodyBytes: (call: number) => bytes.get(call) ?? 0,
    next: (call: number) =>
      Queue.take(frames).pipe(
        Effect.tap((frame) =>
          Effect.sync(() => {
            if (frame instanceof Uint8Array)
              bytes.set(callOf(frame), (bytes.get(callOf(frame)) ?? 0) + frame.length - RelayFrames.bodyHeaderBytes)
          }),
        ),
        Effect.repeat({ until: (frame) => callOf(frame) === call }),
      ),
    send,
    ping: Effect.andThen(send(RelayFrames.ping), Queue.take(pongs)),
    frames,
    hello: send({
      type: "hello",
      machineId: computer.machine,
      executorVersion: "1.0.0",
      abilities: ["shell"],
      features: [],
    }),
    closed: Queue.take(frames).pipe(
      Effect.forever,
      Effect.flip,
      Effect.map((error) => (error.reason._tag === "SocketCloseError" ? error.reason.code : error.reason._tag)),
    ),
  }
})
