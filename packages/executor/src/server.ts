export * as Server from "./server.js"

import { HandToken } from "@ren/hand-api/hand-token"
import { HandApi } from "@ren/hand-api/hand-api"
import { PreviewFrames } from "@ren/hand-api/preview-frames"
import { HandClient } from "@ren/hand-api/hand-client"
import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import type { Machine } from "@ren/schema/machine"
import { Config, Effect, Layer, Option, Schema, Stream } from "effect"
import {
  Headers,
  HttpMiddleware,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
  HttpTraceContext,
} from "effect/http"
import { RpcSerialization, RpcServer } from "effect/rpc"
import { Executor } from "./executor.js"

export const idleTimeoutSeconds = 10

const bearerPrefix = "bearer "

const unauthorized = new HandApi.UnauthorizedError({ message: "Authentication required" })

const bearerOf = (header: string | undefined) =>
  header?.toLowerCase().startsWith(bearerPrefix) ? header.slice(bearerPrefix.length).trim() : ""

const authenticationCheck = Effect.gen(function* () {
  const variables = yield* Config.all(ExecutorVariables.config)
  // oxlint-disable-next-line ren/no-comments -- A machine that Ren started with its generation takes only tokens for that generation.
  const isForThis = (token: { readonly machine: Machine.ID; readonly generation?: number }) =>
    token.machine === variables.machineId &&
    (Option.isNone(variables.generation) || token.generation === variables.generation.value)
  const isForThisHand = (claims: HandToken.Accepted) => isForThis({ ...claims, machine: HandToken.machineOf(claims) })
  return {
    brain: Effect.fnUntraced(function* (header: string | undefined) {
      const token = bearerOf(header)
      if (!token) return Option.none()
      const verified = yield* HandToken.verify(variables.publicKeys, token, {
        onExpired: (claims, now) =>
          isForThisHand(claims) ? new HandApi.TokenExpiredError({ message: "Access token expired", now }) : undefined,
      })
      return Option.filter(verified, isForThisHand)
    }),
    ren: Effect.fnUntraced(function* (header: string | undefined) {
      const token = bearerOf(header)
      if (!token) return Option.none()
      return Option.filter(yield* HandToken.verifyRen(variables.publicKeys, token), isForThis)
    }),
  }
})

const httpAuthentication = HttpRouter.middleware()(
  Effect.gen(function* () {
    const check = yield* authenticationCheck
    const executor = yield* Executor.Service
    return (next) =>
      Effect.gen(function* () {
        const authorization = (yield* HttpServerRequest.HttpServerRequest).headers.authorization
        const claims = yield* check.brain(authorization).pipe(Effect.result)
        if (claims._tag === "Failure")
          return HttpServerResponse.jsonUnsafe(Schema.encodeSync(HandApi.TokenExpiredError)(claims.failure), {
            status: 401,
          })
        const isAccepted = Option.isSome(claims.success)
          ? yield* executor.accepts(claims.success.value)
          : Option.isSome(yield* check.ren(authorization))
        if (!isAccepted)
          return HttpServerResponse.jsonUnsafe(Schema.encodeSync(HandApi.UnauthorizedError)(unauthorized), {
            status: 401,
          })
        return yield* next
      })
  }),
).layer

const traceParent = HttpRouter.middleware()(
  Effect.succeed((next) =>
    Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
      Option.match(HttpTraceContext.fromHeaders(request.headers), {
        onNone: () => next,
        onSome: (parent) => Effect.withParentSpan(next, parent),
      }),
    ),
  ),
).layer

export const withoutHttpSpans = Layer.succeed(HttpMiddleware.TracerDisabledWhen)(
  (request) => request.url.startsWith(HandClient.path) || request.url.startsWith(PreviewFrames.path),
)

const authorizationOf = (request: { readonly headers: Headers.Headers }) =>
  Option.getOrUndefined(Headers.get(request.headers, "authorization"))

export const asCaller = <A, E, R>(
  executor: Executor.Interface,
  claims: HandToken.Accepted,
  call: Effect.Effect<A, E, R>,
) => {
  // oxlint-disable-next-line ren/no-comments -- Only a server from before `iat` leaves it out: such a token is older than every refusal.
  const caller = { brain: claims.brain, iat: claims.iat ?? 0 }
  // oxlint-disable-next-line ren/no-comments -- The check is inside the running call: a refusal that comes after it stops the call, and one that came before it is seen here.
  return executor.running(
    caller,
    Effect.gen(function* () {
      if (!(yield* executor.accepts(claims))) return yield* unauthorized
      return yield* Effect.provideService(call, HandApi.Caller, caller)
    }),
  )
}

const rpcAuthentication = Layer.effect(
  HandApi.Authentication,
  Effect.gen(function* () {
    const check = yield* authenticationCheck
    const executor = yield* Executor.Service
    return (next, request) =>
      Effect.flatMap(check.brain(authorizationOf(request)).pipe(Effect.mapError(() => unauthorized)), (claims) => {
        if (Option.isNone(claims)) return Effect.fail(unauthorized)
        return asCaller(executor, claims.value, next)
      })
  }),
)

const renTokens: Readonly<Record<string, string>> = {
  "executor.refuseBrain": "executor-refuse",
  "executor.update": "executor-update",
}

const renAuthentication = Layer.effect(
  HandApi.RenAuthentication,
  Effect.gen(function* () {
    const check = yield* authenticationCheck
    return (next, request) =>
      Effect.flatMap(check.ren(authorizationOf(request)), (claims) =>
        Option.exists(claims, (found) => found.typ === renTokens[request.rpc._tag]) ? next : Effect.fail(unauthorized),
      )
  }),
)

export const operations = Effect.gen(function* () {
  const executor = yield* Executor.Service
  return HandApi.Rpcs.of({
    "executor.hello": () => Effect.as(executor.platforms.connected, executor.hello),
    "executor.refuseBrain": (input) => executor.refuse(input),
    "executor.update": (input) => executor.update(input),
    "process.spawn": (input) => Effect.flatMap(HandApi.Caller, (caller) => executor.spawn(caller, input)),
    "process.output": (input) =>
      Stream.unwrap(
        Effect.flatMap(HandApi.Caller, (caller) => executor.output(caller.brain, input.id, input.cursor, input.window)),
      ),
    "process.write": (input) =>
      Effect.flatMap(HandApi.Caller, (caller) =>
        executor.writeStdin(caller.brain, input.id, { data: input.data, end: input.end }),
      ),
    "process.heartbeat": (input) =>
      Effect.flatMap(HandApi.Caller, (caller) => executor.heartbeat(caller.brain, input.id)),
    "process.kill": (input) =>
      Effect.flatMap(HandApi.Caller, (caller) =>
        executor.kill(caller.brain, input.id, input.signal, input.forceKillAfterMs),
      ),
    "files.read": (input) => executor.read(input.path, input.range),
    "files.write": (input) => executor.write(input.path, input.bytes),
    "files.stat": (input) => executor.stat(input.path),
    "files.list": (input) => executor.list(input.path),
    "files.remove": (input) => executor.remove(input.path),
    "files.move": (input) => executor.move(input.from, input.to),
    "files.copy": (input) => executor.copy(input.from, input.to),
    "files.mkdir": (input) => executor.mkdir(input.path),
    "files.unpack": (input) => executor.unpack(input),
    "files.pack": (input) => executor.pack(input),
    "drives.mount": (input) => executor.mount(input),
    "drives.refresh": (input) => executor.refresh(input),
    "drives.uploaded": (input) => executor.uploaded(input),
    "setup.run": (input) => executor.setup(input.entries),
    "sessionFiles.inspect": (input) => executor.sessionFiles.inspect(input),
    "sessionFiles.prepare": (input) => executor.sessionFiles.prepare(input),
    "sessionFiles.pack": (input) => executor.sessionFiles.pack(input),
    "sessionFiles.unpack": (input) => executor.sessionFiles.unpack(input),
    "preview.attach": (input) =>
      Effect.flatMap(HandApi.Caller, (caller) => executor.previews.attach(caller.brain, input)),
    "preview.platforms": (input) => executor.platforms.report(input),
    "preview.lease": (input) =>
      Effect.flatMap(HandApi.Caller, (caller) => executor.previews.lease(caller.brain, input)),
    "preview.act": (input) => Effect.flatMap(HandApi.Caller, (caller) => executor.previews.act(caller.brain, input)),
    "preview.stop": (input) =>
      Effect.flatMap(HandApi.Caller, (caller) => executor.previews.stop(caller.brain, input.runID)),
  })
})

const previews = HttpRouter.addAll(
  Effect.gen(function* () {
    const check = yield* authenticationCheck
    const executor = yield* Executor.Service
    return [
      HttpRouter.route(
        "POST",
        PreviewFrames.path,
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest
          const claims = yield* check.brain(request.headers.authorization).pipe(Effect.orElseSucceed(Option.none))
          if (Option.isNone(claims) || !(yield* executor.accepts(claims.value)))
            return HttpServerResponse.jsonUnsafe(Schema.encodeSync(HandApi.UnauthorizedError)(unauthorized), {
              status: 401,
            })
          return HttpServerResponse.stream(
            executor.previews.open(claims.value.brain, request.stream.pipe(Stream.orDie)),
            { contentType: PreviewFrames.contentType },
          )
        }),
      ),
    ]
  }),
)

const rpcs = RpcServer.layerHttp({
  group: HandApi.Rpcs,
  path: HandClient.path,
  protocol: "http",
}).pipe(
  Layer.provide(HandApi.Rpcs.toLayer(operations)),
  Layer.provide([rpcAuthentication, renAuthentication]),
  Layer.provide(httpAuthentication),
  Layer.provide(traceParent),
  Layer.provide(RpcSerialization.layerNdjson),
)

export const layer = Layer.merge(rpcs, previews)
