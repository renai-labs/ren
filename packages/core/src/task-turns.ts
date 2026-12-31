export * as TaskTurns from "./task-turns.js"

import { Effect, Layer } from "effect"
import { DurableRunner } from "./durable-runner.js"
import { Task } from "./task.js"
import { TurnEnd } from "./turn-end.js"

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const tasks = yield* Task.Service
    yield* DurableRunner.register(TurnEnd.TaskRun, (payload) =>
      DurableRunner.supervise(`task-turn:${payload.sessionId}:${payload.idle}`, tasks.runEnded(payload.sessionId)),
    )
  }),
)
