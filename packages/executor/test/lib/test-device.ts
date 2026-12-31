export * as TestDevice from "./test-device.js"

import { BunHttpServer } from "@effect/platform-bun"
import { DriveApi } from "@ren/hand-api/drive-api"
import { HandApi } from "@ren/hand-api/hand-api"
import { HandClient } from "@ren/hand-api/hand-client"
import { Brain } from "@ren/schema/brain"
import { Duration, Effect, Layer, Option, Schema } from "effect"
import { Headers, HttpRouter, HttpServer } from "effect/http"
import { RpcSerialization, RpcServer } from "effect/rpc"
import { DeviceDrives } from "../../src/drive/drives.js"
import { DriveOperations } from "../../src/drive/operations.js"

const authentication = Layer.succeed(HandApi.Authentication)((next, request) => {
  const name = Option.getOrElse(Headers.get(request.headers, "authorization"), () => "").replace(/^Bearer /u, "")
  return Effect.provideService(next, HandApi.Caller, {
    brain: Schema.is(Brain.ID)(name) ? name : Brain.ID.make("brn_01MB2MFZFB6BSMW7JA884Z0JRG"),
    iat: 0,
  })
})

const isDriveCall = /"tag":"(?:drive\.|files\.download)/u

// oxlint-disable-next-line ren/no-comments -- The drive of a person's device, over the calls that a brain makes. The name of the brain stands in for its token: what a token may do is a test of the executor's server.
export const serve = Effect.fnUntraced(function* (options: {
  readonly root: string
  readonly settleFor?: Duration.Duration
  readonly beatEvery?: Duration.Duration
}) {
  const context = yield* Layer.build(
    HttpRouter.serve(
      RpcServer.layerHttp({ group: DriveApi.Rpcs, path: HandClient.path, protocol: "http" }).pipe(
        Layer.provide(DriveOperations.layer),
        Layer.provide(authentication),
        Layer.provide(RpcSerialization.layerNdjson),
      ),
      { disableListenLog: true, disableLogger: true },
    ).pipe(
      Layer.provideMerge(DeviceDrives.layer({ settleFor: Duration.zero, ...options })),
      Layer.provideMerge(
        BunHttpServer.layer({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, gracefulShutdownTimeout: 0 }),
      ),
    ),
  )
  const url = yield* HttpServer.addressFormattedWith((address) => Effect.succeed(address)).pipe(Effect.provide(context))
  return {
    url,
    client: (brain: Brain.ID) => HandClient.make({ url: new URL(url), token: Effect.succeed(brain) }),
    drives: yield* DeviceDrives.Service.pipe(Effect.provide(context)),
    // oxlint-disable-next-line ren/no-comments -- One address for a whole device: the drive's calls come here, and every other call goes to `hand`.
    joinedWith: (hand: string) =>
      Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            port: 0,
            hostname: "127.0.0.1",
            idleTimeout: 0,
            fetch: async (request) => {
              const body = await request.text()
              const target = new URL(new URL(request.url).pathname, isDriveCall.test(body) ? url : hand)
              return fetch(target, { method: request.method, headers: request.headers, body, signal: request.signal })
            },
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      ).pipe(Effect.map((server) => server.url.href)),
  }
})
