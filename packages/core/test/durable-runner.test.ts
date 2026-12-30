import { expect, setDefaultTimeout } from "bun:test"
import { Testing } from "@ren/db/testing"
import { Context, Effect, Exit, Fiber, Latch, Layer, Option, Schedule, Schema, Scope } from "effect"
import { WorkflowEngine } from "effect/workflow"
import { DurableRunner } from "../src/durable-runner.js"
import { testEffect } from "./lib/effect.js"
import { Host } from "./lib/host.js"

setDefaultTimeout(20_000)

const it = testEffect(Testing.layer)

const options = {
  payload: { id: Schema.String },
  idempotencyKey: (run: { readonly id: string }) => run.id,
}

const Starter = DurableRunner.make("TestStarterRun", options)
const Started = DurableRunner.make("TestStartedRun", options)
const Waiting = DurableRunner.make("TestWaitingRun", options)

const id = "one"

// oxlint-disable-next-line ren/no-comments -- One Ren on the test's database, with its runs. The next one has only what this one stored.
const startRen = Effect.fnUntraced(function* (runs: {
  readonly starter?: (join: Effect.Effect<void>) => Effect.Effect<void>
  readonly started: Effect.Effect<void>
  readonly waiting?: (join: Effect.Effect<void>) => Effect.Effect<void>
}) {
  const scope = yield* Scope.make()
  const context = yield* Layer.build(Layer.fresh(Host.runner)).pipe(Scope.provide(scope))
  const engine = Context.get(context, WorkflowEngine.WorkflowEngine)
  const inEngine = Effect.provideService(WorkflowEngine.WorkflowEngine, engine)
  const join = DurableRunner.join(Started, { id }).pipe(inEngine)
  yield* Effect.gen(function* () {
    yield* DurableRunner.register(Started, () => runs.started)
    yield* DurableRunner.register(Starter, () =>
      DurableRunner.ensure(Started, { id }).pipe(inEngine, Effect.andThen(runs.starter?.(join) ?? Effect.void)),
    )
    yield* DurableRunner.register(Waiting, () => runs.waiting?.(join) ?? Effect.void)
  }).pipe(Effect.provide(context), Scope.provide(scope))
  return {
    start: (run: typeof Starter | typeof Waiting) => DurableRunner.ensure(run, { id }).pipe(inEngine),
    ended: (run: typeof Starter | typeof Started | typeof Waiting) =>
      run.executionId({ id }).pipe(
        Effect.flatMap((execution) => engine.poll(run, execution)),
        Effect.repeat({ until: Option.isSome, schedule: Schedule.spaced("20 millis") }),
        Effect.timeoutOption("10 seconds"),
        Effect.map(Option.isSome),
      ),
    stop: Scope.close(scope, Exit.void).pipe(
      Effect.forkDetach,
      Effect.flatMap(Fiber.await),
      Effect.timeoutOption("10 seconds"),
      Effect.map(Option.isSome),
    ),
  }
})

it.live("Ren stops while a run still works whose started run has ended", () =>
  Effect.gen(function* () {
    const ren = yield* startRen({
      started: Effect.void,
      starter: () => Effect.never.pipe(Effect.onInterrupt(() => Effect.yieldNow)),
    })
    yield* ren.start(Starter)
    expect(yield* ren.ended(Started)).toBe(true)
    expect(yield* ren.stop).toBe(true)
  }),
)

for (const waiter of [Starter, Waiting]) {
  const name = waiter === Starter ? "the run that started it" : "another run"

  // oxlint-disable-next-line ren/no-comments -- Opens the latch when the waiter begins to wait.
  const waitingFor = (begun: Latch.Latch) => {
    const wait = (join: Effect.Effect<void>) => Effect.andThen(begun.open, join)
    return waiter === Starter ? { starter: wait } : { waiting: wait }
  }

  it.live(`${name} waits for a run and goes on when it ends`, () =>
    Effect.gen(function* () {
      const begun = yield* Latch.make()
      const release = yield* Latch.make()
      const ren = yield* startRen({ started: release.await, ...waitingFor(begun) })
      yield* ren.start(Starter)
      yield* ren.start(waiter)
      yield* begun.await
      yield* release.open
      expect(yield* ren.ended(waiter)).toBe(true)
      expect(yield* ren.stop).toBe(true)
    }),
  )

  it.live(`${name} waits for a run, Ren stops, and it goes on when the run ends in the next Ren`, () =>
    Effect.gen(function* () {
      const begun = yield* Latch.make()
      const first = yield* startRen({ started: Effect.never, ...waitingFor(begun) })
      yield* first.start(Starter)
      yield* first.start(waiter)
      yield* begun.await
      expect(yield* first.stop).toBe(true)

      const again = yield* Latch.make()
      const release = yield* Latch.make()
      const next = yield* startRen({ started: release.await, ...waitingFor(again) })
      yield* again.await
      yield* release.open
      expect(yield* next.ended(waiter)).toBe(true)
      expect(yield* next.stop).toBe(true)
    }),
  )
}
