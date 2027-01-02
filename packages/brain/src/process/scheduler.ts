export * as ProcessScheduler from "./scheduler.js"

import { Context, Effect, Exit, Layer, Queue, Scope } from "effect"
import { Scheduler } from "../scheduler.js"

export class Stop extends Context.Service<Stop, Effect.Effect<void>>()("@ren/brain/ProcessScheduler/Stop") {}

export const layer = Layer.effectContext(
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope)
    const triggers = new Map<Scheduler.Job, Queue.Queue<void>>()
    const scheduler = Scheduler.Service.of({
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
    return Context.make(Scheduler.Service, scheduler).pipe(Context.add(Stop, Scope.close(scope, Exit.void)))
  }),
)
