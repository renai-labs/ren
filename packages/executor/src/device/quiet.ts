export * as DeviceQuiet from "./quiet.js"

import { Duration, Effect, Schedule } from "effect"
import { Executor } from "../executor.js"

export const watchEvery = Duration.seconds(1)

const atMost = Duration.hours(24)

// oxlint-disable-next-line ren/no-comments -- For a new version of the program and for a move to another relay: both wait until no command runs, but not for ever.
export const wait = Effect.gen(function* () {
  const executor = yield* Executor.Service
  yield* executor.activity.pipe(
    Effect.repeat({ until: (activity) => activity.isIdle, schedule: Schedule.spaced(watchEvery) }),
    Effect.timeoutOption(atMost),
  )
})
