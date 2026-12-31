export * as Calls from "./calls.js"

import type { HandToken } from "@ren/hand-api/hand-token"
import { RelayFrames } from "@ren/hand-api/relay-frames"
import { type Cause, Data, Deferred, Duration, Effect, Queue, Semaphore, Stream } from "effect"
import type { Lines } from "./lines.js"

export class Refused extends Data.TaggedError("Calls.Refused")<Pick<RelayFrames.Refusal, "reason" | "wasSent">> {}

export interface Answer {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
}

export interface Call {
  readonly id: number
  readonly line: Lines.Line
  readonly claims: HandToken.Claims
  readonly path: string | undefined
  readonly credit: Semaphore.Semaphore
  readonly answer: Deferred.Deferred<Answer, Refused>
  readonly output: Queue.Queue<Uint8Array, Refused | Cause.Done>
  windowBytes: number
  requestBytes: number
  owedBytes: number
  answerBytes: number
  isEnded: boolean
}

export const make = Effect.fnUntraced(function* (
  id: number,
  line: Lines.Line,
  claims: HandToken.Claims,
  path: string | undefined,
): Effect.fn.Return<Call> {
  return {
    id,
    line,
    claims,
    path,
    credit: yield* Semaphore.make(RelayFrames.limits.windowBytes),
    answer: yield* Deferred.make<Answer, Refused>(),
    output: yield* Queue.unbounded<Uint8Array, Refused | Cause.Done>(),
    windowBytes: RelayFrames.limits.windowBytes,
    requestBytes: 0,
    owedBytes: 0,
    answerBytes: 0,
    isEnded: false,
  } satisfies Call
})

const send = (call: Call, frame: RelayFrames.FromRelay) => call.line.socket.send(JSON.stringify(frame))

export const open = (call: Call, headers: Readonly<Record<string, string>>) =>
  send(call, { type: "request", call: call.id, headers, ...(call.path && { path: call.path }) })

export const fail = (call: Call, refused: Refused) =>
  Deferred.fail(call.answer, refused).pipe(Effect.andThen(Queue.fail(call.output, refused)), Effect.asVoid)

export const cancel = (call: Call) =>
  Effect.suspend(() => {
    if (call.isEnded) return Effect.void
    call.isEnded = true
    return send(call, { type: "cancel", call: call.id })
  })

const orNoAnswer = Effect.timeoutOrElse({
  duration: Duration.millis(RelayFrames.limits.headersWithinMs),
  orElse: () => Effect.fail(new Refused({ reason: "noAnswer", wasSent: true })),
})

const parts = (bytes: Uint8Array) =>
  Array.from({ length: Math.ceil(bytes.length / RelayFrames.limits.chunkBytes) }, (_, index) =>
    bytes.subarray(index * RelayFrames.limits.chunkBytes, (index + 1) * RelayFrames.limits.chunkBytes),
  )

const sendPart = Effect.fnUntraced(function* (call: Call, part: Uint8Array) {
  call.requestBytes += part.length
  if (!call.path && call.requestBytes > RelayFrames.limits.requestBytes)
    return yield* new Refused({ reason: "tooLarge", wasSent: true })
  yield* call.credit.take(part.length).pipe(orNoAnswer)
  call.owedBytes += part.length
  yield* call.line.socket.send(RelayFrames.encodeBody(call.id, part))
})

// oxlint-disable-next-line ren/no-comments -- A refused request is read to its end: workerd resets the connection of a caller that still sends, and then the caller never sees the refusal.
export const upload = <E>(call: Call, body: Stream.Stream<Uint8Array, E>) =>
  Effect.gen(function* () {
    const state: { refused: Refused | undefined } = { refused: undefined }
    yield* body.pipe(
      Stream.flatMap((bytes) => Stream.fromIterable(parts(bytes))),
      Stream.runForEach((part) =>
        call.isEnded
          ? Effect.void
          : sendPart(call, part).pipe(
              Effect.catch((refused) => {
                state.refused = refused
                return cancel(call)
              }),
            ),
      ),
    )
    if (state.refused) return yield* state.refused
    if (call.isEnded) return
    yield* send(call, { type: "end", call: call.id })
    yield* Deferred.await(call.answer).pipe(orNoAnswer)
  }).pipe(
    Effect.catch((error) =>
      fail(call, error instanceof Refused ? error : new Refused({ reason: "noAnswer", wasSent: true })).pipe(
        Effect.andThen(cancel(call)),
      ),
    ),
  )

const passedOn = (call: Call, bytes: Uint8Array) =>
  Effect.suspend(() => {
    call.windowBytes += bytes.length
    return call.isEnded ? Effect.void : send(call, { type: "credit", call: call.id, bytes: bytes.length })
  })

export const first = (call: Call) =>
  Queue.take(call.output).pipe(
    Effect.tap((bytes) => passedOn(call, bytes)),
    Effect.map((bytes) => [bytes]),
    Effect.catchTag("Done", () => Effect.succeed<ReadonlyArray<Uint8Array>>([])),
  )

export const download = (call: Call) => Stream.fromQueue(call.output).pipe(Stream.tap((bytes) => passedOn(call, bytes)))

export const credit = (call: Call, bytes: number) =>
  Effect.suspend(() => {
    if (bytes < 1 || bytes > call.owedBytes) return Effect.succeed(false)
    call.owedBytes -= bytes
    return call.credit.release(bytes).pipe(Effect.as(true))
  })

export const receive = (call: Call, bytes: Uint8Array) =>
  Effect.suspend(() => {
    if (bytes.length > call.windowBytes) return Effect.succeed(false)
    call.windowBytes -= bytes.length
    call.answerBytes += bytes.length
    return Queue.offer(call.output, bytes).pipe(Effect.as(true))
  })
