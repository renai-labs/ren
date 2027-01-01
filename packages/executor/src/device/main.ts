import { Cause, Effect } from "effect"
import { DeviceProgram } from "./program.js"

if (process.argv.includes("--version")) {
  process.stdout.write(`${DeviceProgram.version}\n`)
  process.exit(0)
}

const code = await Effect.runPromise(
  DeviceProgram.main.pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        process.stderr.write(`${String(Cause.squash(cause))}\n`)
        return 1
      }),
    ),
  ),
)
process.disconnect?.()
process.exit(code)
