export * as TaskTurns from "./task-turns.js"

import { EffectDrizzleQueryError } from "drizzle-orm/effect-core"
import { Cause, Effect, Layer, Result } from "effect"
import { SqlError } from "effect/sql/SqlError"
import type { BrainHost } from "./brain-host.js"
import { DurableRunner } from "./durable-runner.js"
import { Task } from "./task.js"
import { TurnEnd } from "./turn-end.js"

// oxlint-disable-next-line ren/no-comments -- A brain that does not answer now takes the reminder later. A brain that refuses it does not come here. Database.transaction turns a database failure into a defect, so the defect is checked too.
const transient = (cause: Cause.Cause<BrainHost.BrainUnavailable>) => {
  const defect = Cause.findDefect(cause)
  return (
    Cause.hasFails(cause) ||
    (Result.isSuccess(defect) &&
      (defect.success instanceof SqlError || defect.success instanceof EffectDrizzleQueryError))
  )
}

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const tasks = yield* Task.Service
    yield* DurableRunner.register(TurnEnd.TaskRun, (payload) =>
      DurableRunner.finish(`task-turn:${payload.sessionId}:${payload.idle}`, tasks.runEnded(payload.sessionId), {
        retryable: transient,
        within: "1 day",
        fail: (cause) => Effect.logError(`The task run of ${payload.sessionId} could not be checked`, cause),
      }),
    )
  }),
)
