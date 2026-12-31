export * as RelayFrames from "./relay-frames.js"

import { Brain } from "@ren/schema/brain"
import { Schema } from "effect"
import { Machine } from "@ren/schema/machine"

export const subprotocol = "ren-relay.1"

export const reportTokenHeader = "ren-report-token"

export const ping = "ping"
export const pong = "pong"

export const limits = {
  pingEveryMs: 30_000,
  offlineAfterMs: 90_000,
  aliveWithinMs: 5 * 60_000,
  resumeWithinMs: 30_000,
  chunkBytes: 64 * 1024,
  windowBytes: 256 * 1024,
  requestBytes: 16 * 1024 * 1024,
  headersWithinMs: 30_000,
} as const

export const features = {
  // oxlint-disable-next-line ren/no-comments -- The relay sends `alive` more often than each `aliveWithinMs`.
  alive: "alive",
} as const

const Call = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 0xffff_ffff }))

const Headers = Schema.Record(Schema.String, Schema.String)

export const FromRelay = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("welcome"),
    connection: Schema.String,
    features: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("request"),
    call: Call,
    headers: Headers,
    path: Schema.optionalKey(Schema.String).annotate({
      description:
        "What the call is for, when it is no call of the Hand API. The device reads its body as it comes, of any size.",
    }),
  }),
  Schema.Struct({ type: Schema.Literal("end"), call: Call }),
  Schema.Struct({ type: Schema.Literal("cancel"), call: Call }),
  Schema.Struct({ type: Schema.Literal("credit"), call: Call, bytes: Schema.Int }),
  Schema.Struct({ type: Schema.Literal("stopBrain"), brain: Brain.ID, before: Schema.Int }),
  Schema.Struct({ type: Schema.Literal("reconnect") }),
  Schema.Struct({ type: Schema.Literal("alive") }).annotate({
    description:
      "The code of the relay runs. A pong does not say so: the host of the relay can answer a ping by itself, also after the relay was deleted.",
  }),
]).annotate({ identifier: "RelayFrames.FromRelay" })
export type FromRelay = typeof FromRelay.Type

export const FromDevice = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("hello"),
    machineId: Machine.ID,
    executorVersion: Schema.String,
    abilities: Machine.Abilities,
    features: Schema.Array(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("response"), call: Call, status: Schema.Int, headers: Headers }),
  Schema.Struct({ type: Schema.Literal("end"), call: Call }),
  Schema.Struct({ type: Schema.Literal("failed"), call: Call, message: Schema.String }),
  Schema.Struct({ type: Schema.Literal("credit"), call: Call, bytes: Schema.Int }),
]).annotate({ identifier: "RelayFrames.FromDevice" })
export type FromDevice = typeof FromDevice.Type

export const bodyHeaderBytes = 4

export const encodeBody = (call: number, bytes: Uint8Array) => {
  const frame = new Uint8Array(bodyHeaderBytes + bytes.length)
  new DataView(frame.buffer).setUint32(0, call)
  frame.set(bytes, bodyHeaderBytes)
  return frame
}

export const decodeBody = (frame: Uint8Array) => ({
  call: new DataView(frame.buffer, frame.byteOffset, bodyHeaderBytes).getUint32(0),
  bytes: frame.subarray(bodyHeaderBytes),
})

export const closeCodes = { replaced: 4001, removed: 4003, tokenRefused: 4004, badFrame: 4005 } as const

export const Refusal = Schema.Struct({
  _tag: Schema.Literal("RelayRefusal"),
  reason: Schema.Literals(["deviceOffline", "lineDropped", "brainRefused", "deviceRemoved", "tooLarge", "noAnswer"]),
  wasSent: Schema.Boolean.annotate({
    description: "False: the device got nothing of the call, so it did not run.",
  }),
  offlineSince: Schema.NullOr(Schema.DateTimeUtcFromString),
}).annotate({ identifier: "RelayFrames.Refusal" })
export type Refusal = typeof Refusal.Type

export const refusalStatus: Readonly<Record<Refusal["reason"], number>> = {
  deviceOffline: 503,
  lineDropped: 502,
  noAnswer: 504,
  brainRefused: 403,
  deviceRemoved: 410,
  tooLarge: 413,
}
