export * as PreviewClient from "./preview-client.js"

import { Effect, Schema, Stream } from "effect"
import { HttpClient, HttpClientRequest, type HttpClientResponse } from "effect/http"
import { HandApi } from "./hand-api.js"
import { PreviewFrames } from "./preview-frames.js"
import { RelayFrames } from "./relay-frames.js"

export class Unreached extends Schema.TaggedError<Unreached>()("PreviewClient.Unreached", {
  refusal: Schema.NullOr(RelayFrames.Refusal).annotate({
    description: "What the relay of a device said. Null: no answer, or the machine refused the token.",
  }),
  message: Schema.String,
}) {}

const unreached = (message: string, refusal: RelayFrames.Refusal | null = null) => new Unreached({ message, refusal })

const url = (address: URL) => `${address.href.replace(/\/$/u, "")}${PreviewFrames.path}`

const end = PreviewFrames.message({ type: "end" })

const accepted = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
  if (response.status === 200) return response
  const body = yield* response.json.pipe(Effect.orElseSucceed(() => undefined))
  return yield* unreached(
    `The machine answered ${response.status}`,
    Schema.is(Schema.toEncoded(RelayFrames.Refusal))(body) ? Schema.decodeSync(RelayFrames.Refusal)(body) : null,
  )
})

const isLast = (frame: PreviewFrames.Frame) =>
  frame.type === "message" &&
  (frame.message.type === "end" || frame.message.type === "close" || frame.message.type === "failed")

// oxlint-disable-next-line ren/no-comments -- A relay on Cloudflare ends an answer that it had to cut like a whole one. Only the last message of the executor tells them apart.
const whole = <E, R>(frames: Stream.Stream<PreviewFrames.Frame, E, R>) =>
  Stream.suspend(() => {
    const state = { isWhole: false }
    return frames.pipe(
      Stream.tap((frame) =>
        Effect.sync(() => {
          if (isLast(frame)) state.isWhole = true
        }),
      ),
      Stream.concat(
        Stream.suspend(() =>
          state.isWhole ? Stream.empty : Stream.fail(unreached("The machine did not finish its answer")),
        ),
      ),
    )
  })

// oxlint-disable-next-line ren/no-comments -- One request for each direction: the body carries what the viewer sends, the answer what the app sends. So a preview takes the same way as every other call to the hand.
export const open = <E>(
  hand: { readonly url: URL; readonly token: string },
  request: PreviewFrames.Request,
  body?: Uint8Array | Stream.Stream<Uint8Array, E>,
): Stream.Stream<PreviewFrames.Frame, Unreached, HttpClient.HttpClient> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient
      const head = PreviewFrames.message(request)
      const content = Stream.isStream(body)
        ? HttpClientRequest.bodyStream(Stream.make(head).pipe(Stream.concat(body), Stream.concat(Stream.make(end))), {
            contentType: PreviewFrames.contentType,
          })
        : HttpClientRequest.bodyUint8Array(
            Buffer.concat([head, ...(body ? [body] : []), end]),
            PreviewFrames.contentType,
          )
      const response = yield* http
        .execute(HttpClientRequest.post(url(hand.url)).pipe(HttpClientRequest.bearerToken(hand.token), content))
        .pipe(
          Effect.mapError(() => unreached("The machine did not answer")),
          Effect.flatMap(accepted),
        )
      return whole(PreviewFrames.decode(response.stream)).pipe(
        Stream.mapError(() => unreached("The connection to the machine dropped")),
        Stream.timeoutOrElse({
          duration: HandApi.stallAfter,
          orElse: () => Stream.fail(unreached("The connection to the machine went silent")),
        }),
        Stream.filter((frame) => frame.type !== "ping"),
      )
    }),
  )
