export * as DeviceProgram from "./program.js"

import { BunServices, BunSocket } from "@effect/platform-bun"
import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import { DeviceProcess } from "@ren/schema/device-process"
import { Machine } from "@ren/schema/machine"
import {
  Config,
  ConfigProvider,
  Deferred,
  Duration,
  Effect,
  Equal,
  Layer,
  Option,
  type Redacted,
  Schedule,
  Schema,
} from "effect"
import { FetchHttpClient } from "effect/http"
import { mkdir } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { Executor } from "../executor.js"
import { DeviceExecutor } from "./device.js"

declare const REN_DEVICE_PROGRAM_VERSION: string | undefined

export const version = typeof REN_DEVICE_PROGRAM_VERSION === "string" ? REN_DEVICE_PROGRAM_VERSION : "0.0.0"

const watchEvery = Duration.seconds(1)

const updateWithin = Duration.hours(24)

const Stored = Schema.fromJsonString(DeviceProcess.StoredDevice)

const decode = Schema.decodeUnknownOption(DeviceProcess.ToExecutor)

export const send = (message: DeviceProcess.FromExecutor) =>
  Effect.sync(() => {
    if (process.connected) process.send?.(message)
  })

const canSleep = "This device can go to sleep while Ren works."

const report = (status: DeviceExecutor.Status) => {
  switch (status.type) {
    case "online":
      return Effect.andThen(send({ type: "online" }), send({ type: "canSleep", message: canSleep }))
    case "offline":
    case "replaced":
      return send({ type: status.type, reason: status.reason })
    case "removed":
      return send({ type: "removed" })
    case "tooOld":
      return send({ type: "tooOld", minimum: status.minimum })
  }
}

// oxlint-disable-next-line ren/no-comments -- What `ren` asks for. If `ren` is gone, nobody can stop this program, so it stops by itself.
const asked = Effect.gen(function* () {
  const stop = yield* Deferred.make<void>()
  const update = yield* Deferred.make<void>()
  const finish = (what: Deferred.Deferred<void>) => () => void Deferred.doneUnsafe(what, Effect.void)
  const onMessage = (message: unknown) =>
    Option.map(decode(message), (found) => finish(found.type === "stop" ? stop : update)())
  // oxlint-disable-next-line ren/no-comments -- Ctrl+C reaches the whole group of the terminal. `ren` gets it too, and tells this program when to stop.
  const ignored = () => undefined
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      process.on("message", onMessage)
      process.on("disconnect", finish(stop))
      process.on("SIGTERM", finish(stop))
      process.on("SIGINT", ignored)
      process.on("SIGHUP", ignored)
      process.on("SIGTSTP", ignored)
    }),
    () => Effect.sync(() => process.off("message", onMessage)),
  )
  return { stop: Deferred.await(stop), update: Deferred.await(update) }
})

// oxlint-disable-next-line ren/no-comments -- The groups of the commands, for the case that this program dies without ending them.
const makeTeller = Effect.gen(function* () {
  const executor = yield* Executor.Service
  const told: { pids: ReadonlyArray<number> } = { pids: [] }
  const tell = Effect.flatMap(executor.activity, (activity) => {
    if (Equal.equals(activity.pids, told.pids)) return Effect.void
    told.pids = activity.pids
    return send({ type: "commands", pids: activity.pids })
  })
  return {
    executor: Executor.Service.of({
      ...executor,
      // oxlint-disable-next-line ren/no-comments -- Before the brain hears of the command: this program can die at any time after that.
      spawn: (caller, input) => Effect.tap(executor.spawn(caller, input), tell),
    }),
    everySecond: Effect.repeat(tell, Schedule.spaced(watchEvery)),
  }
})

const quiet = Effect.gen(function* () {
  const executor = yield* Executor.Service
  yield* executor.activity.pipe(
    Effect.repeat({ until: (activity) => activity.isIdle, schedule: Schedule.spaced(watchEvery) }),
    Effect.timeoutOption(updateWithin),
  )
})

const run = Effect.fn("DeviceProgram.run")(function* (options: {
  readonly url: string
  readonly deviceToken: Redacted.Redacted
  readonly root: string
}) {
  const wanted = yield* asked
  const teller = yield* makeTeller
  yield* Effect.forkScoped(teller.everySecond)
  return yield* Effect.raceAllFirst([
    DeviceExecutor.run({ ...options, onStatus: report }).pipe(
      Effect.provideService(Executor.Service, teller.executor),
      Effect.as(0),
    ),
    wanted.stop.pipe(Effect.as(0)),
    wanted.update.pipe(Effect.andThen(quiet), Effect.as(DeviceProcess.updateExitCode)),
  ])
}, Effect.scoped)

// oxlint-disable-next-line ren/no-comments -- Returns the exit code, after every command that it started has ended.
export const main = Effect.gen(function* () {
  if (process.getuid?.() === 0 || !process.connected)
    return yield* Effect.fail(new Error("This program is a part of Ren. Start it with: ren device connect"))
  const home = yield* Config.String(DeviceProcess.variables.home).pipe(Config.withDefault(join(homedir(), ".ren")))
  const root = yield* Config.String(DeviceProcess.variables.root).pipe(Config.withDefault(join(home, "chats")))
  const device = yield* Effect.promise(() => Bun.file(join(home, "device.json")).text()).pipe(
    Effect.flatMap(Schema.decodeEffect(Stored)),
  )
  yield* Effect.promise(() => mkdir(root, { recursive: true, mode: 0o700 }))
  return yield* run({ url: device.url, deviceToken: device.deviceToken, root }).pipe(
    Effect.provide(
      Executor.layer.pipe(
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              // oxlint-disable-next-line ren/no-comments -- Ren gives the real id with each connection.
              [ExecutorVariables.machineId]: Machine.ID.create(),
              REN_EXECUTOR_VERSION: version,
              HOME: homedir(),
              EXECUTOR_WORKSPACE: root,
              ...(process.env.SHELL && { SHELL: process.env.SHELL }),
              ...ExecutorVariables.hiding([
                ...Object.values(DeviceProcess.variables),
                "NODE_CHANNEL_FD",
                "NODE_CHANNEL_SERIALIZATION_MODE",
              ]),
            }),
          ),
        ),
      ),
    ),
  )
}).pipe(Effect.provide([BunServices.layer, FetchHttpClient.layer, BunSocket.layerWebSocketConstructor]))
