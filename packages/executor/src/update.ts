export * as Update from "./update.js"

import { HandApi } from "@ren/hand-api/hand-api"
import { MachineUpdate } from "@ren/hand-api/machine-update"
import { Bundle } from "@ren/schema/bundle"
import { Clock, Effect, Option, Schema, Semaphore, Stream } from "effect"
import { ChildProcess, type ChildProcessSpawner } from "effect/process"

const keptChars = 1000

const failed = (message: string) => new HandApi.UpdateFailedError({ message })

const encodeInput = Schema.encodeSync(Schema.fromJsonString(MachineUpdate.Input))

export const make = (options: {
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]
  readonly script: Option.Option<string>
  readonly version: string
  readonly restart: Effect.Effect<void>
}) => {
  const running = Semaphore.makeUnsafe(1)

  const install = Effect.fnUntraced(function* (script: string, input: MachineUpdate.Input, receivedAt: number) {
    const child = yield* options.spawner.spawn(
      ChildProcess.make(process.execPath, [script, "update", encodeInput(input), String(receivedAt)], {
        extendEnv: true,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
      }),
    )
    const error = child.stderr.pipe(
      Stream.decodeText(),
      Stream.runFold(
        () => "",
        (kept, text) => (kept + text).slice(-keptChars),
      ),
    )
    const ran = yield* Effect.all({ code: child.exitCode, error }, { concurrency: "unbounded" })
    if (ran.code !== 0) return yield* failed(ran.error.trim())
  }, Effect.scoped)

  const run = Effect.fnUntraced(
    function* (input: MachineUpdate.Input, receivedAt: number) {
      if (Option.isNone(options.script)) return yield* failed("This machine has no start script; Ren replaces it")
      yield* install(options.script.value, input, receivedAt).pipe(
        Effect.catchTag("PlatformError", (error) => Effect.fail(failed(`The update did not start: ${error.message}`))),
      )
      const wanted = Bundle.executorVersion(
        Bundle.treeOf(input.parts, "executor"),
        Bundle.versionsOf(input.parts).starter,
      )
      if (input.parts.length > 0 && wanted !== options.version) yield* options.restart
    },
    Effect.uninterruptible,
    running.withPermits(1),
  )

  return Effect.fn("Update.update")(function* (input: MachineUpdate.Input) {
    yield* run(input, yield* Clock.currentTimeMillis)
  })
}
