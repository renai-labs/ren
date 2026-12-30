export * as DeviceExecutor from "./device.js"

import { DeviceApi } from "@ren/hand-api/device-api"
import { Machine } from "@ren/schema/machine"
import { Duration, Effect, Random, type Redacted } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Executor } from "../executor.js"
import { ConnectedBrowsers } from "./browsers.js"
import { DeviceLine } from "./line.js"
import { DeviceServer } from "./server.js"

export type Final =
  | { readonly type: "replaced"; readonly reason: string }
  | { readonly type: "removed"; readonly reason: string }
  | { readonly type: "tooOld"; readonly reason: string; readonly minimum: string }

export type Status = Final | { readonly type: "online" } | { readonly type: "offline"; readonly reason: string }

export interface Options {
  readonly url: string
  readonly deviceToken: Redacted.Redacted
  readonly root: string
  readonly onStatus: (status: Status) => Effect.Effect<void>
}

const abilities: Machine.Abilities = [Machine.Ability.shell, Machine.Ability.files]

const connectWithin = Duration.seconds(30)

const firstWaitMs = 1000

const longestWaitMs = 30_000

const ended = (error: DeviceLine.Ended): Status =>
  error.because === "dropped"
    ? { type: "offline", reason: error.reason }
    : { type: error.because, reason: error.reason }

const isFinal = (status: Status): status is Final => status.type !== "online" && status.type !== "offline"

export const run = Effect.fn("DeviceExecutor.run")(function* (options: Options) {
  const executor = yield* Executor.Service
  const server = yield* DeviceServer.make
  const ren = yield* HttpApiClient.group(DeviceApi.Api, {
    group: "device",
    httpClient: HttpClient.mapRequest(yield* HttpClient.HttpClient, HttpClientRequest.bearerToken(options.deviceToken)),
    baseUrl: options.url,
  })
  const drops = { inARow: 0 }

  const attempt = Effect.gen(function* () {
    const connection = yield* ren["device.connect"]({
      payload: {
        executorVersion: executor.hello.version,
        os: process.platform === "darwin" ? "macos" : "linux",
        arch: process.arch === "arm64" ? "arm64" : "x64",
        root: options.root,
        abilities,
        browsers: yield* ConnectedBrowsers.names(),
      },
    }).pipe(Effect.timeout(connectWithin))
    yield* server.become(connection, connection.refusals)
    return yield* DeviceLine.run({
      connection,
      server,
      executorVersion: executor.hello.version,
      abilities,
      onOnline: Effect.sync(() => {
        drops.inARow = 0
      }).pipe(Effect.andThen(options.onStatus({ type: "online" }))),
    })
  }).pipe(
    Effect.scoped,
    Effect.catchTags({
      "DeviceLine.Ended": (error) => Effect.succeed(ended(error)),
      DeviceRemovedError: (error) => Effect.succeed<Status>({ type: "removed", reason: error.message }),
      ExecutorTooOldError: (error) =>
        Effect.succeed<Status>({ type: "tooOld", reason: error.message, minimum: error.minimum }),
    }),
    Effect.catch(() => Effect.succeed<Status>({ type: "offline", reason: "Ren can't be reached" })),
  )

  const waitForNext = Effect.gen(function* () {
    const longest = Math.min(longestWaitMs, firstWaitMs * 2 ** drops.inARow)
    drops.inARow += 1
    yield* Effect.sleep(Duration.millis(yield* Random.nextBetween(longest / 2, longest)))
  })

  return yield* attempt.pipe(
    Effect.tap((status) => (status.type === "removed" ? executor.stopAll : Effect.void)),
    Effect.tap(options.onStatus),
    Effect.tap((status) => (isFinal(status) ? Effect.void : waitForNext)),
    Effect.repeat({ until: isFinal }),
  )
}, Effect.scoped)
