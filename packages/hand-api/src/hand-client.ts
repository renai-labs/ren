export * as HandClient from "./hand-client.js"

import { Clock, Context, DateTime, Deferred, Duration, Effect, Layer, Option, Record, Redacted, Schema } from "effect"
import { HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http"
import { RpcClient, RpcClientError, RpcGroup, RpcMiddleware, RpcSerialization } from "effect/rpc"
import { DriveApi } from "./drive-api.js"
import { HandApi } from "./hand-api.js"
import { PreviewApi } from "./preview-api.js"
import { RelayFrames } from "./relay-frames.js"
import { SessionFilesApi } from "./session-files-api.js"

// oxlint-disable-next-line ren/no-comments -- Every call that some hand serves. A hand in the cloud does not know the calls of a device, and answers them with a defect.
const Rpcs = HandApi.AllRpcs.merge(DriveApi.Rpcs)

export const path = "/v1/rpc"

export const rpcUrl = (url: URL) => `${url.href.replace(/\/$/u, "")}${path}`

export const answerWithin = Duration.seconds(30)

const answerWithinKill = Duration.seconds(5)

const answerWithinFor: Readonly<Record<string, Duration.Duration>> = {
  "executor.hello": Duration.seconds(10),
  "process.heartbeat": Duration.seconds(5),
  "process.kill": answerWithinKill,
  // oxlint-disable-next-line ren/no-comments -- A reference archive can have 1 GiB; the executor stops a stalled download after 60 s itself.
  "files.unpack": Duration.minutes(10),
  "files.pack": Duration.minutes(10),
  "drives.mount": Duration.minutes(1),
  "drives.refresh": Duration.minutes(1),
  "drives.uploaded": Duration.minutes(3),
  "setup.run": Duration.minutes(15),
  "executor.update": Duration.minutes(10),
  "files.download": Duration.minutes(15),
  "drive.transfer": Duration.minutes(15),
  "drive.fetch": Duration.minutes(3),
  "drive.saved": Duration.minutes(3),
  // oxlint-disable-next-line ren/no-comments -- It reads the names of all files in all drives of the device.
  "drive.waiting": Duration.minutes(2),
  ...Record.map(SessionFilesApi.answerWithinMs, (ms) => Duration.millis(ms)),
  ...Record.map(PreviewApi.answerWithinMs, (ms) => Duration.millis(ms)),
} satisfies Partial<Record<RpcGroup.Rpcs<typeof Rpcs>["_tag"], Duration.Duration>>

const unauthorizedResponse = (error: unknown) =>
  error instanceof RpcClientError.RpcClientError &&
  error.reason._tag === "HttpError" &&
  error.reason.kind === "StatusCodeError" &&
  error.reason.cause instanceof HttpClientError.StatusCodeError &&
  error.reason.cause.response.status === 401
    ? error.reason.cause.response
    : undefined

export const isNoAnswer = (error: unknown) =>
  error instanceof RpcClientError.RpcClientError && !unauthorizedResponse(error)

// oxlint-disable-next-line ren/no-comments -- What the relay of a device said when it did not bring an answer. `wasSent` tells whether the call may have run.
export const refusalOf = (error: unknown) =>
  error instanceof RpcClientError.RpcClientError &&
  error.reason._tag === "HttpError" &&
  error.reason.cause instanceof HttpClientError.StatusCodeError &&
  Schema.is(RelayFrames.Refusal)(error.reason.cause.cause)
    ? error.reason.cause.cause
    : undefined

const withRefusal = (response: HttpClientResponse.HttpClientResponse) =>
  HttpClientResponse.filterStatusOk(response).pipe(
    Effect.catch((error) =>
      HttpClientResponse.schemaBodyJson(RelayFrames.Refusal)(response).pipe(
        Effect.catch(() => Effect.fail(error)),
        Effect.flatMap((cause) =>
          Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.StatusCodeError({ request: response.request, response, cause }),
            }),
          ),
        ),
      ),
    ),
  )

export type Client = RpcClient.RpcClient<RpcGroup.Rpcs<typeof Rpcs>, RpcClientError.RpcClientError>

export interface Options {
  readonly url: URL
  readonly token: Effect.Effect<string, Error>
  readonly onNoAnswer?: Effect.Effect<void>
  readonly onRefused?: (token: string) => Effect.Effect<void>
}

export class TokenUnavailable extends HandApi.UnauthorizedError {
  constructor(override readonly cause: Error) {
    super({ message: cause.message })
  }
}

class Bearer extends Context.Reference<Redacted.Redacted>("@ren/hand-api/Bearer", {
  defaultValue: () => Redacted.make(""),
}) {}

class Refused extends HandApi.UnauthorizedError {}

const refusal = HttpClientResponse.schemaBodyJson(Schema.Union([HandApi.TokenExpiredError, HandApi.UnauthorizedError]))
const clockTolerance = Duration.minutes(1)

const limit = (tag: string) =>
  tag === "process.output" || tag === "drive.work"
    ? Option.none()
    : Option.some(Record.get(answerWithinFor, tag).pipe(Option.getOrElse(() => answerWithin)))

const noAnswerWithin = (duration: Duration.Duration) =>
  new RpcClientError.RpcClientError({
    reason: new RpcClientError.RpcClientDefect({
      message: `The device did not answer within ${Duration.format(duration)}`,
      cause: undefined,
    }),
  })

const layer = (options: Options) => {
  // oxlint-disable-next-line ren/no-comments -- Somebody stops a command, and the device does not even answer that. The file calls that are open then end with it: the end of a stopped turn waits for them, and their own limit is much longer.
  const filesOpen = { end: Deferred.makeUnsafe<never, RpcClientError.RpcClientError>() }
  const endFiles = Effect.suspend(() => {
    const ended = filesOpen.end
    filesOpen.end = Deferred.makeUnsafe()
    return Deferred.fail(ended, noAnswerWithin(answerWithinKill))
  })
  const authenticate: RpcMiddleware.RpcMiddlewareClient<
    HandApi.UnauthorizedError,
    RpcClientError.RpcClientError | HandApi.TokenExpiredError,
    never
  > = (call) => {
    const send = Effect.gen(function* () {
      const token = yield* options.token.pipe(Effect.mapError((cause) => new TokenUnavailable(cause)))
      const request = call.next(call.request).pipe(
        Effect.provideService(Bearer, Redacted.make(token)),
        Effect.catch((error) =>
          Effect.gen(function* () {
            const response = unauthorizedResponse(error)
            if (!response) return yield* Effect.fail(error)
            const rejected = yield* refusal(response).pipe(Effect.option)
            if (Option.isNone(rejected))
              return yield* new HandApi.UnauthorizedError({ message: "Authentication required" })
            if (
              rejected.value._tag === "TokenExpiredError" &&
              Math.abs(DateTime.toEpochMillis(rejected.value.now) - (yield* Clock.currentTimeMillis)) >
                Duration.toMillis(clockTolerance)
            )
              return yield* rejected.value
            if (options.onRefused) yield* options.onRefused(token)
            return yield* new Refused({ message: "Authentication required" })
          }),
        ),
      )
      const duration = limit(call.rpc._tag)
      if (Option.isNone(duration)) return yield* request
      return yield* request.pipe(
        Effect.timeoutOrElse({
          duration: duration.value,
          orElse: () => Effect.fail(noAnswerWithin(duration.value)),
        }),
      )
    })
    const isFileCall = call.rpc._tag.startsWith("files.")
    return Effect.suspend(() => (isFileCall ? Effect.raceFirst(send, Deferred.await(filesOpen.end)) : send)).pipe(
      Effect.retry({ times: 1, while: (error): boolean => Boolean(options.onRefused) && error instanceof Refused }),
      Effect.tapError((error) => (isNoAnswer(error) && options.onNoAnswer) || Effect.void),
      Effect.tapError((error) => (isNoAnswer(error) && call.rpc._tag === "process.kill" ? endFiles : Effect.void)),
    )
  }
  return Layer.mergeAll(
    RpcMiddleware.layerClient(HandApi.Authentication, authenticate),
    RpcMiddleware.layerClient(HandApi.RenAuthentication, authenticate),
    Layer.effect(
      RpcClient.Protocol,
      Effect.flatMap(HttpClient.HttpClient, (client) =>
        RpcClient.makeProtocolHttp(
          client.pipe(
            HttpClient.mapRequest(HttpClientRequest.prependUrl(rpcUrl(options.url))),
            HttpClient.mapRequestEffect((request) =>
              Effect.map(Bearer, (token) => HttpClientRequest.bearerToken(request, token)),
            ),
            HttpClient.transformResponse(Effect.flatMap(withRefusal)),
          ),
        ),
      ),
    ),
  ).pipe(Layer.provide(RpcSerialization.layerNdjson))
}

export const make = (options: Options) =>
  Layer.build(layer(options)).pipe(Effect.flatMap((context) => RpcClient.make(Rpcs).pipe(Effect.provide(context))))
