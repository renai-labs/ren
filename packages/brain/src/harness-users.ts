export * as HarnessUsers from "./harness-users.js"

import { Deferred, Effect, Exit, Option } from "effect"

interface State<A, E> {
  users: number
  current: Deferred.Deferred<A, E> | undefined
  closing: Deferred.Deferred<void> | undefined
}

export const make = <A, E>(open: Effect.Effect<A, E>, close: (value: A) => Effect.Effect<void>) => {
  const state: State<A, E> = { users: 0, current: undefined, closing: undefined }
  return {
    state: () => ({ open: Boolean(state.current), count: state.users }),
    acquire: Effect.gen(function* () {
      state.users += 1
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          state.users -= 1
        }),
      )
      if (state.closing) yield* Deferred.await(state.closing)
      const current = state.current
      if (current) return yield* Deferred.await(current)
      const opening = Deferred.makeUnsafe<A, E>()
      state.current = opening
      const exit = yield* Effect.uninterruptible(
        Effect.gen(function* () {
          const opened = yield* Effect.exit(open)
          if (Exit.isFailure(opened)) state.current = undefined
          yield* Deferred.done(opening, opened)
          return opened
        }),
      )
      return yield* exit
    }),
    acquireIfOpen: Effect.gen(function* () {
      const current = state.current
      if (!current) return Option.none<A>()
      state.users += 1
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          state.users -= 1
        }),
      )
      return Option.some(yield* Deferred.await(current))
    }),
    close: Effect.uninterruptible(
      Effect.gen(function* () {
        const current = state.current
        if (state.users > 0 || !current) return
        const closing = Deferred.makeUnsafe<void>()
        state.current = undefined
        state.closing = closing
        const opened = yield* Effect.exit(Deferred.await(current))
        const closed = yield* Effect.exit(Exit.isSuccess(opened) ? close(opened.value) : Effect.void)
        if (Exit.isSuccess(closed)) state.closing = undefined
        yield* Deferred.done(closing, closed)
        yield* closed
      }),
    ),
  }
}
