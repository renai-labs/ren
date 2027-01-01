export * as TaskTurns from "./task-turns.js"

import { Cause, Effect, Layer } from "effect"
import { DurableRunner } from "./durable-runner.js"
import { Task } from "./task.js"
import { TurnEnd } from "./turn-end.js"

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const tasks = yield* Task.Service
    yield* DurableRunner.register(TurnEnd.TaskRun, (payload) =>
      DurableRunner.finish(`task-turn:${payload.sessionId}:${payload.idle}`, tasks.runEnded(payload.sessionId), {
        // oxlint-disable-next-line ren/no-comments -- A brain that does not answer now takes the reminder later. A brain that refuses it does not come here.
        retryable: Cause.hasFails,
        within: "1 day",
        fail: (cause) => Effect.logError(`The task run of ${payload.sessionId} could not be checked`, cause),
      }),
    )
  }),
)
