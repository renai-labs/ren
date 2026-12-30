export * as HarnessUsers from "./harness-users.js"

import { Deferred, Effect, Exit, Option } from "effect"

interface State<A, E> {
  users: number
  current: Deferred.Deferred<Option.Option<A>, E> | undefined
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
      // oxlint-disable-next-line ren/no-comments -- The first request can time out before the harness does. Its waiters still have their own deadlines and can take over opening it.
      while (state.current) {
        const current = yield* Deferred.await(state.current)
        if (Option.isSome(current)) return current.value
      }
      const opening = Deferred.makeUnsafe<Option.Option<A>, E>()
      state.current = opening
      const exit = yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const opened = yield* Effect.exit(
            restore(
              open.pipe(
                Effect.timeoutOrElse({
                  duration: "2 minutes",
                  orElse: () => Effect.die(new Error("The harness did not open within two minutes")),
                }),
              ),
            ),
          )
          if (Exit.isFailure(opened)) state.current = undefined
          yield* Deferred.done(
            opening,
            Exit.hasInterrupts(opened) ? Exit.succeed(Option.none()) : Exit.map(opened, Option.some),
          )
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
      return yield* Deferred.await(current)
    }),
    close: Effect.uninterruptible(
      Effect.gen(function* () {
        const current = state.current
        if (state.users > 0 || !current) return
        const closing = Deferred.makeUnsafe<void>()
        state.current = undefined
        state.closing = closing
        const opened = yield* Effect.exit(Deferred.await(current))
        const closed = yield* Effect.exit(
          Exit.isSuccess(opened) && Option.isSome(opened.value) ? close(opened.value.value) : Effect.void,
        )
        if (Exit.isSuccess(closed)) state.closing = undefined
        yield* Deferred.done(closing, closed)
        yield* closed
      }),
    ),
  }
}
