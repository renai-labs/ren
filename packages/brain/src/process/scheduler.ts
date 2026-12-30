export * as ProcessScheduler from "./scheduler.js"

import { Effect, Layer, Queue } from "effect"
import { Scheduler } from "../scheduler.js"

export const layer = Layer.effect(
  Scheduler.Service,
  Effect.gen(function* () {
    const scope = yield* Effect.scope
    const triggers = new Map<Scheduler.Job, Queue.Queue<void>>()
    return Scheduler.Service.of({
      job: Effect.fnUntraced(function* (name, run) {
        const triggered = yield* Queue.sliding<void>(1)
        triggers.set(name, triggered)
        yield* Scheduler.once(name, run).pipe(
          Effect.flatMap((next) =>
            next === Scheduler.whenTriggered
              ? Queue.take(triggered)
              : Effect.raceFirst(Effect.sleep(next), Queue.take(triggered)),
          ),
          Effect.forever,
          Effect.withErrorReporting,
          Effect.forkIn(scope),
        )
      }),
      trigger: (name) => {
        const triggered = triggers.get(name)
        return triggered ? Effect.asVoid(Queue.offer(triggered, undefined)) : Effect.void
      },
    })
  }),
)
