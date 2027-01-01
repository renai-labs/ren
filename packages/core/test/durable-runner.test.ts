import { expect, setDefaultTimeout } from "bun:test"
import { Testing } from "@ren/db/testing"
import { Context, Effect, Exit, Fiber, Latch, Layer, Option, Schedule, Schema, Scope } from "effect"
import { SqlError } from "effect/sql"
import { TestClock } from "effect/testing"
import { WorkflowEngine } from "effect/workflow"
import { DurableRunner } from "../src/durable-runner.js"
import { testEffect } from "./lib/effect.js"
import { Host } from "./lib/host.js"

setDefaultTimeout(30_000)

const it = testEffect(Testing.layer)

const options = {
  payload: { id: Schema.String },
  idempotencyKey: (run: { readonly id: string }) => run.id,
}

const databaseError = (reason: SqlError.SqlErrorReason) => Effect.die(new SqlError.SqlError({ reason }))

const isAway = databaseError(new SqlError.ConnectionError({ cause: new Error("connection refused") }))

it.effect("a run waits for a database that is away, and then ends its work", () =>
  Effect.gen(function* () {
    const ended: Array<string> = []
    let isBack = false
    const work = (name: string) => Effect.suspend(() => (isBack ? Effect.sync(() => ended.push(name)) : isAway))
    const runs = yield* Effect.all(
      [
        DurableRunner.supervise("supervised", work("supervised")),
        DurableRunner.finish("finished", work("finished"), {
          retryable: () => false,
          fail: () => Effect.sync(() => ended.push("failed")),
        }),
      ],
      { concurrency: "unbounded", discard: true },
    ).pipe(Effect.forkChild)
    yield* TestClock.adjust("1 day")
    expect(ended).toEqual([])
    isBack = true
    yield* TestClock.adjust("1 minute")
    yield* Fiber.join(runs)
    expect(ended.toSorted()).toEqual(["finished", "supervised"])
  }),
)

it.effect("a run ends at an error in Ren and at a query that Postgres refuses, and says so", () =>
  Effect.gen(function* () {
    const tries: Array<string> = []
    const errors = {
      bug: Effect.die(new Error("a value is missing")),
      refused: databaseError(new SqlError.ConstraintError({ cause: new Error("violates a check") })),
    }
    yield* Effect.forEach(Object.entries(errors), ([name, error]) => {
      const work = Effect.andThen(
        Effect.sync(() => tries.push(name)),
        error,
      )
      return DurableRunner.supervise(name, work).pipe(
        Effect.andThen(
          DurableRunner.finish(name, work, {
            retryable: () => false,
            fail: () => Effect.sync(() => tries.push(`${name} failed`)),
          }),
        ),
      )
    })
    expect(tries).toEqual(["bug", "bug", "bug failed", "refused", "refused", "refused failed"])
  }),
)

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
  // oxlint-disable-next-line ren/no-comments -- Closed also when the test fails, so no run of it goes on.
  const scope = yield* Effect.acquireRelease(Scope.make(), (made) =>
    Scope.close(made, Exit.void).pipe(
      Effect.forkDetach,
      Effect.flatMap(Fiber.await),
      Effect.timeoutOption("10 seconds"),
    ),
  )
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
  const poll = (run: typeof Starter | typeof Started | typeof Waiting) =>
    Effect.flatMap(run.executionId({ id }), (execution) => engine.poll(run, execution))
  return {
    poll,
    start: (run: typeof Starter | typeof Waiting) => DurableRunner.ensure(run, { id }).pipe(inEngine),
    // oxlint-disable-next-line ren/no-comments -- True when the run did all its work. A run that waits, or that ended with an error, did not.
    succeeded: (run: typeof Starter | typeof Started | typeof Waiting) =>
      poll(run).pipe(
        Effect.repeat({
          until: Option.exists((result) => result._tag === "Complete"),
          schedule: Schedule.spaced("20 millis"),
        }),
        Effect.timeoutOption("10 seconds"),
        Effect.map(
          (found) =>
            Option.isSome(found) &&
            Option.exists(found.value, (result) => result._tag === "Complete" && Exit.isSuccess(result.exit)),
        ),
      ),
    stop: Scope.close(scope, Exit.void).pipe(
      Effect.forkDetach,
      Effect.flatMap(Fiber.await),
      Effect.timeoutOption("10 seconds"),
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
    expect(yield* ren.succeeded(Started)).toBe(true)
    expect(Option.isNone(yield* ren.poll(Starter))).toBe(true)
    expect(yield* ren.stop).toEqual(Option.some(Exit.void))
  }),
)

for (const waiter of [Starter, Waiting]) {
  const name = waiter === Starter ? "the run that started it" : "another run"

  // oxlint-disable-next-line ren/no-comments -- A waiter that says when it begins to wait, and that leaves a mark after its wait.
  const waitingFor = (begun: Latch.Latch, marks: Array<string>, mark: string) => {
    const wait = (join: Effect.Effect<void>) =>
      begun.open.pipe(Effect.andThen(join), Effect.andThen(Effect.sync(() => marks.push(mark))), Effect.asVoid)
    return waiter === Starter ? { starter: wait } : { waiting: wait }
  }
  // oxlint-disable-next-line ren/no-comments -- The started run works before the waiter begins, so the waiter only waits for it and never starts it itself.
  const begin = Effect.fnUntraced(function* (options: {
    readonly work: Effect.Effect<void>
    readonly marks: Array<string>
    readonly mark: string
    readonly isFirst: boolean
  }) {
    const works = yield* Latch.make()
    const begun = yield* Latch.make()
    const waiting = waitingFor(begun, options.marks, options.mark)
    const ren = yield* startRen({
      started: Effect.andThen(works.open, options.work),
      ...(waiter === Starter
        ? { starter: (join) => Effect.andThen(works.await, waiting.starter?.(join) ?? Effect.void) }
        : waiting),
    })
    if (options.isFirst) yield* ren.start(Starter)
    yield* works.await
    if (options.isFirst) yield* ren.start(waiter)
    yield* begun.await
    expect(Option.isNone(yield* ren.poll(waiter))).toBe(true)
    expect(options.marks).toEqual([])
    return ren
  })

  it.live(`${name} waits for a run and goes on when it ends`, () =>
    Effect.gen(function* () {
      const release = yield* Latch.make()
      const marks: Array<string> = []
      const ren = yield* begin({ work: release.await, marks, mark: "went on", isFirst: true })
      yield* release.open
      expect(yield* ren.succeeded(waiter)).toBe(true)
      expect(marks).toEqual(["went on"])
      expect(yield* ren.stop).toEqual(Option.some(Exit.void))
    }),
  )

  it.live(`${name} waits for a run, Ren stops, and it goes on when the run ends in the next Ren`, () =>
    Effect.gen(function* () {
      const marks: Array<string> = []
      const first = yield* begin({ work: Effect.never, marks, mark: "first Ren", isFirst: true })
      expect(yield* first.stop).toEqual(Option.some(Exit.void))

      const release = yield* Latch.make()
      const next = yield* begin({ work: release.await, marks, mark: "next Ren", isFirst: false })
      yield* release.open
      expect(yield* next.succeeded(waiter)).toBe(true)
      expect(marks).toEqual(["next Ren"])
      expect(yield* next.stop).toEqual(Option.some(Exit.void))
    }),
  )
}
