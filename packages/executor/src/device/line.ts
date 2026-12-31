export * as DeviceLine from "./line.js"

import type { DeviceApi } from "@ren/hand-api/device-api"
import { PreviewFrames } from "@ren/hand-api/preview-frames"
import { RelayFrames } from "@ren/hand-api/relay-frames"
import type { Machine } from "@ren/schema/machine"
import {
  Cause,
  Clock,
  Data,
  Deferred,
  Duration,
  Effect,
  FiberMap,
  Option,
  Queue,
  Redacted,
  Schedule,
  Schema,
  Semaphore,
  Stream,
} from "effect"
import type { HttpBody } from "effect/http"
import { Socket } from "effect/socket"
import { DeviceServer } from "./server.js"

const welcomeWithin = Duration.seconds(30)

const readWithin = Duration.millis(RelayFrames.limits.offlineAfterMs)

const lookEvery = Duration.seconds(5)

// oxlint-disable-next-line ren/no-comments -- A quiet line with one unanswered ping is dead. A computer that slept finds its dead line at the first look after it wakes. While a command runs, its brain says so every 5 seconds, and without that the command ends after 30: a line that is silent then must be found early enough to open another one. The last word of the brain can be 5 seconds older than the last answer of the relay, and the next look can come 5 seconds late, so 5 are left.
const silence = {
  quiet: { pingAfterMs: RelayFrames.limits.pingEveryMs, goneAfterMs: RelayFrames.limits.pingEveryMs * 1.5 },
  busy: { pingAfterMs: 5000, goneAfterMs: 15_000 },
} as const

export class Ended extends Data.TaggedError("DeviceLine.Ended")<{
  readonly because: "replaced" | "removed" | "dropped"
  readonly reason: string
}> {}

class Stalled extends Data.TaggedError("DeviceLine.Stalled") {}

interface Call {
  readonly credit: Semaphore.Semaphore
  readonly ended: Deferred.Deferred<void>
  readonly body: Array<Uint8Array>
  // oxlint-disable-next-line ren/no-comments -- Of a call that reads its body as it comes: what the relay sent and the call did not take yet.
  readonly input?: Queue.Queue<Uint8Array, Cause.Done>
  waitingBytes: number
  bodyBytes: number
  owedBytes: number
}

const decodeType = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ type: Schema.String })))

const decodeFrame = Schema.decodeUnknownOption(Schema.fromJsonString(RelayFrames.FromRelay))

const knownTypes: ReadonlySet<string> = new Set(
  RelayFrames.FromRelay.members.map((member) => member.fields.type.literal),
)

export const dropped = (reason: string) => new Ended({ because: "dropped", reason })

const endedBy = (error: Socket.SocketError) => {
  if (error.reason._tag !== "SocketCloseError") return dropped("The relay can't be reached")
  if (error.reason.code === RelayFrames.closeCodes.replaced)
    return new Ended({ because: "replaced", reason: "A newer connection of this device is open" })
  if (error.reason.code === RelayFrames.closeCodes.removed)
    return new Ended({ because: "removed", reason: "This device was removed" })
  return dropped("The connection to the relay closed")
}

const parts = (bytes: Uint8Array) =>
  Array.from({ length: Math.ceil(bytes.length / RelayFrames.limits.chunkBytes) }, (_, index) =>
    bytes.subarray(index * RelayFrames.limits.chunkBytes, (index + 1) * RelayFrames.limits.chunkBytes),
  )

const streamOf = (body: HttpBody.HttpBody) => {
  if (body._tag === "Stream") return body.stream
  return body._tag === "Uint8Array" ? Stream.make(body.body) : Stream.empty
}

export const run = Effect.fnUntraced(function* (options: {
  readonly connection: DeviceApi.Connection
  readonly server: DeviceServer.Interface
  readonly executorVersion: string
  readonly abilities: Machine.Abilities
  readonly isBusy: Effect.Effect<boolean>
  readonly onOnline: Effect.Effect<void>
}) {
  const connection = options.connection
  const socket = yield* Socket.makeWebSocket(connection.connectUrl.replace(/^http/u, "ws"), {
    protocols: [RelayFrames.subprotocol],
    headers: {
      authorization: `Bearer ${Redacted.value(connection.connectToken)}`,
      [RelayFrames.reportTokenHeader]: Redacted.value(connection.reportToken),
    },
  })
  const reader = yield* socket.reader.pipe(Effect.mapError(endedBy))
  const writer = yield* socket.writer
  const answering = yield* FiberMap.make<number>()
  const calls = new Map<number, Call>()
  const welcomed = yield* Deferred.make<void>()
  const outdated = yield* Deferred.make<never, Ended>()
  const openedAtMs = yield* Clock.currentTimeMillis
  // oxlint-disable-next-line ren/no-comments -- A pong only says that the way to the relay's host is open. Every other frame comes from the relay's own code.
  const line = { heardAtMs: openedAtMs, provedAtMs: openedAtMs, pingedAtMs: openedAtMs, provesItself: false }

  const send = (frame: RelayFrames.FromDevice) => Effect.ignore(writer.write(JSON.stringify(frame)))

  const sendBody = (id: number, call: Call, bytes: Uint8Array) =>
    Effect.forEach(
      parts(bytes),
      (part) =>
        call.credit.take(part.length).pipe(
          Effect.timeoutOrElse({ duration: readWithin, orElse: () => Effect.fail(new Stalled()) }),
          Effect.andThen(
            Effect.suspend(() => {
              call.owedBytes += part.length
              return Effect.ignore(writer.write(RelayFrames.encodeBody(id, part)))
            }),
          ),
        ),
      { discard: true },
    )

  const answerPreview = Effect.fnUntraced(function* (
    id: number,
    call: Call,
    input: Queue.Queue<Uint8Array, Cause.Done>,
    headers: Readonly<Record<string, string>>,
  ) {
    yield* send({ type: "response", call: id, status: 200, headers: { "content-type": PreviewFrames.contentType } })
    const body = Stream.fromQueue(input).pipe(
      Stream.tap((bytes) =>
        Effect.suspend(() => {
          call.waitingBytes -= bytes.length
          return send({ type: "credit", call: id, bytes: bytes.length })
        }),
      ),
    )
    yield* options.server
      .preview(body, headers.authorization)
      .pipe(Stream.runForEach((bytes) => sendBody(id, call, bytes)))
    yield* send({ type: "end", call: id })
  })

  const answer = Effect.fnUntraced(function* (id: number, call: Call, headers: Readonly<Record<string, string>>) {
    const refused = yield* options.server.authenticate(headers.authorization).pipe(Effect.flip, Effect.option)
    if (Option.isSome(refused)) {
      yield* send({ type: "response", call: id, status: 401, headers: { "content-type": "application/json" } })
      const body = { _tag: refused.value._tag, message: refused.value.message }
      yield* sendBody(id, call, new TextEncoder().encode(JSON.stringify(body)))
      yield* send({ type: "end", call: id })
      if (yield* options.server.needsNewKeys(headers.authorization))
        yield* Deferred.fail(outdated, dropped("Ren has a new key"))
      return
    }
    if (call.input) return yield* answerPreview(id, call, call.input, headers)
    yield* Deferred.await(call.ended)
    // oxlint-disable-next-line ren/no-comments -- A call such as files.unpack answers after minutes. The status is known now, so the relay does not wait for the result.
    yield* send({
      type: "response",
      call: id,
      status: 200,
      headers: { "content-type": DeviceServer.contentType },
    })
    const response = yield* options.server.answer(Buffer.concat(call.body), headers)
    yield* streamOf(response.body).pipe(Stream.runForEach((bytes) => sendBody(id, call, bytes)))
    yield* send({ type: "end", call: id })
  }, Effect.scoped)

  const start = Effect.fnUntraced(function* (
    id: number,
    headers: Readonly<Record<string, string>>,
    path: string | undefined,
  ) {
    if (path && path !== PreviewFrames.path) {
      yield* send({ type: "failed", call: id, message: "The device does not know this call" })
      return true
    }
    const call: Call = {
      credit: yield* Semaphore.make(RelayFrames.limits.windowBytes),
      ended: yield* Deferred.make<void>(),
      body: [],
      ...(path && { input: yield* Queue.unbounded<Uint8Array, Cause.Done>() }),
      waitingBytes: 0,
      bodyBytes: 0,
      owedBytes: 0,
    }
    if (calls.has(id)) return false
    calls.set(id, call)
    yield* FiberMap.run(
      answering,
      id,
      answer(id, call, headers).pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          () =>
            Effect.logWarning("A call of a brain has no answer").pipe(
              Effect.annotateLogs({ call: id }),
              Effect.andThen(send({ type: "failed", call: id, message: "The device could not answer" })),
            ),
        ),
        Effect.ensuring(Effect.sync(() => calls.delete(id))),
        Effect.withErrorReporting,
      ),
    )
    return true
  })

  const receivedBody = Effect.fnUntraced(function* (frame: Uint8Array) {
    if (frame.length <= RelayFrames.bodyHeaderBytes) return false
    const received = RelayFrames.decodeBody(frame)
    const call = calls.get(received.call)
    if (!call) return true
    if (call.input) {
      call.waitingBytes += received.bytes.length
      if (call.waitingBytes > RelayFrames.limits.windowBytes) return false
      yield* Queue.offer(call.input, received.bytes)
      return true
    }
    call.bodyBytes += received.bytes.length
    if (call.bodyBytes > RelayFrames.limits.requestBytes) return false
    call.body.push(received.bytes)
    yield* send({ type: "credit", call: received.call, bytes: received.bytes.length })
    return true
  })

  const endBody = Effect.fnUntraced(function* (id: number) {
    const call = calls.get(id)
    if (!call) return
    yield* Deferred.succeed(call.ended, undefined)
    if (call.input) yield* Queue.end(call.input)
  })

  const receivedFrame = Effect.fnUntraced(function* (
    frame: Exclude<RelayFrames.FromRelay, { readonly type: "alive" }>,
  ) {
    switch (frame.type) {
      case "welcome":
        line.provesItself = frame.features.includes(RelayFrames.features.alive)
        yield* Deferred.succeed(welcomed, undefined)
        yield* options.onOnline
        return true
      case "request":
        return yield* start(frame.call, frame.headers, frame.path)
      case "end":
        yield* endBody(frame.call)
        return true
      case "cancel":
        Option.map(FiberMap.getUnsafe(answering, frame.call), (fiber) => fiber.interruptUnsafe())
        return true
      case "credit": {
        const call = calls.get(frame.call)
        if (!call) return true
        if (frame.bytes < 1 || frame.bytes > call.owedBytes) return false
        call.owedBytes -= frame.bytes
        yield* call.credit.release(frame.bytes)
        return true
      }
      case "stopBrain":
        yield* options.server.refuse({ brain: frame.brain, before: frame.before })
        return true
      case "reconnect":
        return yield* dropped("The relay restarts")
    }
  })

  const receivedText = Effect.fnUntraced(function* (text: string) {
    const type = decodeType(text)
    if (Option.isNone(type)) return false
    if (!knownTypes.has(type.value.type)) return true
    const frame = decodeFrame(text)
    if (Option.isNone(frame)) return false
    return frame.value.type === "alive" || (yield* receivedFrame(frame.value))
  })

  const received = Effect.fnUntraced(function* (frame: string | Uint8Array) {
    line.heardAtMs = yield* Clock.currentTimeMillis
    if (frame === RelayFrames.pong) return
    line.provedAtMs = line.heardAtMs
    const isValid = typeof frame === "string" ? yield* receivedText(frame) : yield* receivedBody(frame)
    if (isValid) return
    yield* Effect.ignore(writer.write(new Socket.CloseEvent(RelayFrames.closeCodes.badFrame, "A frame is broken")))
    return yield* dropped("The relay sent a frame that this device cannot read")
  })

  const look = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const limits = (yield* options.isBusy) ? silence.busy : silence.quiet
    const isGone = line.provesItself && now - line.provedAtMs >= RelayFrames.limits.aliveWithinMs
    if (isGone || now - line.heardAtMs >= limits.goneAfterMs) return yield* dropped("The relay did not answer")
    if (now - line.pingedAtMs < limits.pingAfterMs) return
    line.pingedAtMs = now
    yield* Effect.ignore(writer.write(RelayFrames.ping))
  })

  yield* send({
    type: "hello",
    machineId: connection.machineId,
    executorVersion: options.executorVersion,
    abilities: options.abilities,
    features: [],
  })
  return yield* Effect.raceAllFirst([
    reader.pull.pipe(
      Effect.mapError(endedBy),
      Effect.flatMap(Effect.forEach(received, { discard: true })),
      Effect.forever,
    ),
    Deferred.await(outdated),
    look.pipe(Effect.delay(lookEvery), Effect.repeat(Schedule.forever), Effect.andThen(Effect.never)),
    Deferred.await(welcomed).pipe(
      Effect.timeoutOrElse({
        duration: welcomeWithin,
        orElse: () => Effect.fail(dropped("Ren did not confirm the connection")),
      }),
      Effect.andThen(Effect.never),
    ),
  ])
})
