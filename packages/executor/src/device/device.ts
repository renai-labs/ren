export * as DeviceExecutor from "./device.js"

import { DeviceApi } from "@ren/hand-api/device-api"
import { DriveApi } from "@ren/hand-api/drive-api"
import { Machine } from "@ren/schema/machine"
import { Context, Duration, Effect, Layer, Random, type Redacted } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Executor } from "../executor.js"
import { Ports } from "../ports.js"
import { DeviceDrives } from "../drive/drives.js"
import { ConnectedBrowsers } from "./browsers.js"
import { DeviceLine } from "./line.js"
import { DeviceQuiet } from "./quiet.js"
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
  readonly onCanSleep: Effect.Effect<void>
}

export const abilities: Machine.Abilities = [
  Machine.Ability.shell,
  Machine.Ability.files,
  Machine.Ability.sessionFiles,
  ...(Ports.isSupported ? [Machine.Ability.preview, Machine.Ability.devicePreview] : []),
  Machine.Ability.previewPlatforms,
  Machine.Ability.driveCopy,
  Machine.Ability.awake,
]

// oxlint-disable-next-line ren/no-comments -- A program such as an editor writes a file in several steps. A shorter time saves half of it.
const settleFor = Duration.seconds(2)

const connectWithin = Duration.seconds(30)

const askEvery = Duration.hours(1)

const firstWaitMs = 1000

const longestWaitMs = 30_000

const ended = (error: DeviceLine.Ended): Status =>
  error.because === "dropped"
    ? { type: "offline", reason: error.reason }
    : { type: error.because, reason: error.reason }

const isFinal = (status: Status): status is Final => status.type !== "online" && status.type !== "offline"

export const run = Effect.fn("DeviceExecutor.run")(function* (options: Options) {
  const executor = yield* Executor.Service
  const drives = Context.get(
    yield* Layer.build(DeviceDrives.layer({ root: DriveApi.rootOf(`${options.root}/chat`), settleFor })),
    DeviceDrives.Service,
  )
  const server = yield* DeviceServer.make({ onCanSleep: options.onCanSleep }).pipe(
    Effect.provideService(DeviceDrives.Service, drives),
  )
  const ren = yield* HttpApiClient.group(DeviceApi.Api, {
    group: "device",
    httpClient: HttpClient.mapRequest(yield* HttpClient.HttpClient, HttpClientRequest.bearerToken(options.deviceToken)),
    baseUrl: options.url,
  })
  const drops = { inARow: 0 }

  // oxlint-disable-next-line ren/no-comments -- A line can stay open for weeks, also after Ren changed its relay. An answer that this program cannot read is no reason to move.
  const isElsewhere = (connectUrl: string) =>
    ren["device.relay"]().pipe(
      Effect.timeout(connectWithin),
      Effect.map((relay) => relay.connectUrl !== connectUrl),
      Effect.catchIf(
        (error) => error._tag !== "DeviceRemovedError",
        (error) => Effect.succeed(error._tag === "NoRelayError"),
      ),
    )

  const moved = (connectUrl: string) =>
    Effect.gen(function* () {
      if (!(yield* isElsewhere(connectUrl))) return false
      const isQuiet = yield* DeviceQuiet.wait
      // oxlint-disable-next-line ren/no-comments -- The wait can take a day, and Ren can be back at this relay.
      if (!(yield* isElsewhere(connectUrl))) return false
      // oxlint-disable-next-line ren/no-comments -- A command can have started on this line while Ren answered. Then the device stays and asks again later.
      return !isQuiet || (yield* executor.activity).isIdle
    }).pipe(
      Effect.delay(askEvery),
      Effect.repeat({ until: (isMoved) => isMoved }),
      Effect.andThen(Effect.fail(DeviceLine.dropped("Ren uses another relay now"))),
    )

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
    yield* drives.keepOnly(connection.spaceIds).pipe(Effect.withErrorReporting, Effect.forkScoped)
    return yield* DeviceLine.run({
      connection,
      server,
      executorVersion: executor.hello.version,
      abilities,
      isBusy: Effect.map(executor.activity, (activity) => activity.pids.length > 0),
      onOnline: Effect.sync(() => {
        drops.inARow = 0
      }).pipe(Effect.andThen(options.onStatus({ type: "online" }))),
    }).pipe(Effect.raceFirst(moved(connection.connectUrl)))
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
