export * as PreviewFrames from "./preview-frames.js"

import { Preview } from "@ren/schema/preview"
import { Data, Option, Schema, Stream } from "effect"
import { Identifier } from "@ren/schema/identifier"

export const path = "/v1/preview"

export const contentType = "application/x-ren-preview"

export const maxFrameBytes = 16 * 1024 * 1024

export const chunkBytes = 64 * 1024

export const SocketID = Identifier.make("pvs", "PreviewFrames.SocketID")
export type SocketID = typeof SocketID.Type

export const HeaderList = Schema.Array(Schema.Tuple([Schema.String, Schema.String]))
export type HeaderList = typeof HeaderList.Type

const Approved = { runID: Preview.RunID, grantID: Preview.GrantID }

export const Request = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("http"),
    ...Approved,
    method: Schema.String,
    path: Preview.Path,
    headers: HeaderList,
  }),
  Schema.Struct({
    type: Schema.Literal("connect"),
    ...Approved,
    socketID: SocketID,
    path: Preview.Path,
    headers: HeaderList,
    protocols: Schema.Array(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("send"), ...Approved, socketID: SocketID }),
]).annotate({ identifier: "PreviewFrames.Request" })
export type Request = typeof Request.Type

export const FailureReason = Schema.Literals(["runGone", "grantEnded", "noAnswer", "socketGone", "tooSlow"])
export type FailureReason = typeof FailureReason.Type

const End = Schema.Struct({ type: Schema.Literal("end") })
const Close = Schema.Struct({ type: Schema.Literal("close"), code: Schema.Int, reason: Schema.String })

export const Answer = Schema.Union([
  Schema.Struct({ type: Schema.Literal("response"), status: Schema.Int, headers: HeaderList }),
  Schema.Struct({ type: Schema.Literal("opened"), protocol: Schema.String }),
  Schema.Struct({ type: Schema.Literal("failed"), reason: FailureReason, message: Schema.String }),
  Close,
  End,
]).annotate({ identifier: "PreviewFrames.Answer" })
export type Answer = typeof Answer.Type

const Message = Schema.Union([...Request.members, ...Answer.members])
export type Message = typeof Message.Type

const kinds = { message: 0, bytes: 1, text: 2, ping: 3 } as const

export type Frame =
  | { readonly type: "message"; readonly message: Message }
  | { readonly type: "bytes"; readonly bytes: Uint8Array<ArrayBuffer> }
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "ping" }

export class Unreadable extends Data.TaggedError("PreviewFrames.Unreadable") {}

const headerBytes = 5

const frame = (kind: number, body: Uint8Array) => {
  const encoded = new Uint8Array(headerBytes + body.length)
  const view = new DataView(encoded.buffer)
  view.setUint8(0, kind)
  view.setUint32(1, body.length)
  encoded.set(body, headerBytes)
  return encoded
}

const encoder = new TextEncoder()

export const joined = (chunks: ReadonlyArray<Uint8Array>) => {
  const all = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0))
  chunks.reduce((at, chunk) => {
    all.set(chunk, at)
    return at + chunk.length
  }, 0)
  return all
}

export const message = (value: Message) => frame(kinds.message, encoder.encode(JSON.stringify(value)))
export const bytes = (value: Uint8Array) => frame(kinds.bytes, value)
export const text = (value: string) => frame(kinds.text, encoder.encode(value))
export const ping = frame(kinds.ping, new Uint8Array())

export const parts = (value: Uint8Array) =>
  Array.from({ length: Math.ceil(value.length / chunkBytes) }, (_, index) =>
    bytes(value.subarray(index * chunkBytes, (index + 1) * chunkBytes)),
  )

const decodeMessage = Schema.decodeUnknownOption(Schema.fromJsonString(Message))

const frameOf = (kind: number, body: Uint8Array<ArrayBuffer>): Option.Option<Frame> => {
  switch (kind) {
    case kinds.message:
      return Option.map(decodeMessage(new TextDecoder().decode(body)), (found) => ({
        type: "message",
        message: found,
      }))
    case kinds.bytes:
      return Option.some({ type: "bytes", bytes: body })
    case kinds.text:
      return Option.some({ type: "text", text: new TextDecoder().decode(body) })
    case kinds.ping:
      return Option.some({ type: "ping" })
    default:
      return Option.none()
  }
}

interface Partial {
  readonly chunks: Array<Uint8Array>
  size: number
}

const take = (partial: Partial, count: number) => {
  const taken = new Uint8Array(count)
  let filled = 0
  while (filled < count) {
    const first = partial.chunks.shift() ?? new Uint8Array()
    const used = first.subarray(0, count - filled)
    taken.set(used, filled)
    filled += used.length
    if (used.length < first.length) partial.chunks.unshift(first.subarray(used.length))
  }
  partial.size -= count
  return taken
}

export const decode = <E, R>(source: Stream.Stream<Uint8Array, E, R>): Stream.Stream<Frame, E | Unreadable, R> =>
  Stream.suspend(() => {
    const partial: Partial & { head: { readonly kind: number; readonly length: number } | undefined } = {
      chunks: [],
      size: 0,
      head: undefined,
    }
    const next = (): Option.Option<Frame> | undefined => {
      if (!partial.head) {
        if (partial.size < headerBytes) return undefined
        const view = new DataView(take(partial, headerBytes).buffer)
        partial.head = { kind: view.getUint8(0), length: view.getUint32(1) }
      }
      if (partial.head.length > maxFrameBytes) return Option.none()
      if (partial.size < partial.head.length) return undefined
      const head = partial.head
      partial.head = undefined
      return frameOf(head.kind, take(partial, head.length))
    }
    return source.pipe(
      Stream.flatMap((chunk) => {
        partial.chunks.push(chunk)
        partial.size += chunk.length
        const frames: Array<Frame> = []
        for (let found = next(); found; found = next()) {
          if (Option.isNone(found)) return Stream.concat(Stream.fromIterable(frames), Stream.fail(new Unreadable()))
          frames.push(found.value)
        }
        return Stream.fromIterable(frames)
      }),
    )
  })
