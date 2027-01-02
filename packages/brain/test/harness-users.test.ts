import { describe, expect, test } from "bun:test"
import { Deferred, Effect, Exit, Fiber, Scope } from "effect"
import { TestClock } from "effect/testing"
import { HarnessUsers } from "../src/harness-users.js"

const harness = (
  options: { readonly opening?: Deferred.Deferred<void>; readonly closing?: Deferred.Deferred<void> } = {},
) => {
  const state: { opened: number; closed: Array<number> } = { opened: 0, closed: [] }
  return {
    state,
    users: HarnessUsers.make(
      Effect.sync(() => (state.opened += 1)).pipe(
        Effect.tap(() => (options.opening ? Deferred.await(options.opening) : Effect.void)),
      ),
      (value) =>
        (options.closing ? Deferred.await(options.closing) : Effect.void).pipe(
          Effect.andThen(
            Effect.sync(() => {
              state.closed.push(value)
            }),
          ),
        ),
    ),
  }
}

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

describe("harness users", () => {
  test("a timed-out opener does not interrupt a check-up waiting on the same harness", () =>
    run(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>()
        const opened = harness({ opening: gate })
        const stop = yield* Effect.forkChild(
          Effect.scoped(opened.users.acquire).pipe(Effect.timeoutOption("30 seconds")),
        )
        yield* TestClock.adjust(0)
        const checkUp = yield* Effect.forkChild(Effect.exit(Effect.scoped(opened.users.acquire)))
        yield* TestClock.adjust(0)
        expect(opened.users.state().count).toBe(2)
        yield* TestClock.adjust("30 seconds")
        yield* Fiber.join(stop)
        yield* Deferred.succeed(gate, undefined)
        expect(yield* Fiber.join(checkUp)).toEqual(Exit.succeed(2))
        expect(opened.users.state()).toEqual({ open: true, count: 0 })
      }).pipe(Effect.provide(TestClock.layer())),
    ))

  test("a harness that never gets ready releases every waiter and can open again", () =>
    run(
      Effect.gen(function* () {
        const opening = yield* Deferred.make<void>()
        const opened = harness({ opening })
        const waiting = yield* Effect.forkChild(
          Effect.all(
            [Effect.exit(Effect.scoped(opened.users.acquire)), Effect.exit(Effect.scoped(opened.users.acquire))],
            { concurrency: 2 },
          ),
        )
        yield* TestClock.adjust("2 minutes")
        const state = opened.users.state()
        yield* Deferred.succeed(opening, undefined)
        const exits = yield* Fiber.join(waiting)
        expect(state).toEqual({ open: false, count: 0 })
        expect(exits.every(Exit.isFailure)).toBe(true)
        expect(yield* Effect.scoped(opened.users.acquire)).toBe(2)
      }).pipe(Effect.provide(TestClock.layer())),
    ))

  test("failed disposal fails waiting and future users without opening a second harness", () =>
    run(
      Effect.gen(function* () {
        const closing = yield* Deferred.make<void>()
        const state = { opens: 0 }
        const failure = new Error("dispose failed")
        const users = HarnessUsers.make(
          Effect.sync(() => ++state.opens),
          () => Deferred.await(closing).pipe(Effect.andThen(Effect.die(failure))),
        )
        yield* Effect.scoped(users.acquire)
        const closed = yield* Effect.forkChild(Effect.exit(users.close))
        yield* Effect.yieldNow
        const waiting = yield* Effect.forkChild(Effect.exit(Effect.scoped(users.acquire)))
        yield* Effect.yieldNow
        yield* Deferred.succeed(closing, undefined)
        expect(yield* Fiber.join(closed)).toEqual(Exit.die(failure))
        expect(yield* Fiber.join(waiting)).toEqual(Exit.die(failure))
        expect(yield* Effect.exit(Effect.scoped(users.acquire))).toEqual(Exit.die(failure))
        expect(state.opens).toBe(1)
        expect(users.state().count).toBe(0)
      }),
    ))

  test("users that come while the harness opens share one open, and later users reuse it", () =>
    run(
      Effect.gen(function* () {
        const opening = yield* Deferred.make<void>()
        const opened = harness({ opening })
        expect(opened.users.state()).toEqual({ open: false, count: 0 })
        const waiting = yield* Effect.forkChild(
          Effect.scoped(
            Effect.all([opened.users.acquire, opened.users.acquire, opened.users.acquire], { concurrency: 3 }),
          ),
        )
        yield* Effect.yieldNow
        expect(opened.users.state()).toEqual({ open: true, count: 3 })
        yield* Deferred.succeed(opening, undefined)
        expect(yield* Fiber.join(waiting)).toEqual([1, 1, 1])
        expect(yield* Effect.scoped(opened.users.acquire)).toBe(1)
        expect(opened.state.opened).toBe(1)
        expect(opened.users.state()).toEqual({ open: true, count: 0 })
      }),
    ))

  test("a failed open is not kept: every waiting user fails and the next user opens again", () =>
    run(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>()
        const state = { attempts: 0 }
        const users = HarnessUsers.make(
          Effect.suspend(() => {
            state.attempts += 1
            return state.attempts === 1
              ? Deferred.await(gate).pipe(Effect.andThen(Effect.fail("down")))
              : Effect.succeed(state.attempts)
          }),
          () => Effect.void,
        )
        const waiting = yield* Effect.forkChild(
          Effect.all([Effect.exit(Effect.scoped(users.acquire)), Effect.exit(Effect.scoped(users.acquire))], {
            concurrency: 2,
          }),
        )
        yield* Effect.yieldNow
        yield* Deferred.succeed(gate, undefined)
        expect(yield* Fiber.join(waiting)).toEqual([Exit.fail("down"), Exit.fail("down")])
        expect(users.state()).toEqual({ open: false, count: 0 })
        expect(yield* Effect.scoped(users.acquire)).toBe(2)
      }),
    ))

  test("close does nothing while the harness has a user, and closes it once the user is gone", () =>
    run(
      Effect.gen(function* () {
        const opened = harness()
        const scope = yield* Scope.make()
        yield* opened.users.acquire.pipe(Scope.provide(scope))
        yield* opened.users.close
        expect({ closed: opened.state.closed, state: opened.users.state() }).toEqual({
          closed: [],
          state: { open: true, count: 1 },
        })
        yield* Scope.close(scope, Exit.void)
        yield* opened.users.close
        expect({ closed: opened.state.closed, state: opened.users.state() }).toEqual({
          closed: [1],
          state: { open: false, count: 0 },
        })
      }),
    ))

  test("a user that comes while the harness closes waits for the close, then opens a new harness", () =>
    run(
      Effect.gen(function* () {
        const closing = yield* Deferred.make<void>()
        const opened = harness({ closing })
        yield* Effect.scoped(opened.users.acquire)
        const closed = yield* Effect.forkChild(opened.users.close)
        yield* Effect.yieldNow
        const next = yield* Effect.forkChild(Effect.scoped(opened.users.acquire))
        yield* Effect.yieldNow
        expect({ opened: opened.state.opened, closed: opened.state.closed }).toEqual({ opened: 1, closed: [] })
        yield* Deferred.succeed(closing, undefined)
        yield* Fiber.join(closed)
        expect(yield* Fiber.join(next)).toBe(2)
        expect(opened.state.closed).toEqual([1])
      }),
    ))
})
