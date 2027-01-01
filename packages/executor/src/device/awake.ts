export * as Awake from "./awake.js"

import { HandApi } from "@ren/hand-api/hand-api"
import { Clock, Duration, Effect, Exit, Scope, Semaphore, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

// oxlint-disable-next-line ren/no-comments -- Both programs end with the executor, also when it is killed: caffeinate watches its process id, and cat ends when its input closes.
const keepAwake =
  process.platform === "darwin"
    ? ChildProcess.make("caffeinate", ["-i", "-w", String(process.pid)], { stdin: "ignore" })
    : ChildProcess.make(
        "systemd-inhibit",
        ["--what=sleep", "--who=Ren", "--why=Ren works on this computer", "--mode=block", "cat"],
        { stdin: { stream: Stream.never } },
      )

export const unavailable = "This device can go to sleep while Ren works."

// oxlint-disable-next-line ren/no-comments -- One process keeps the computer awake until the latest time that a brain asked for. No call can ask for longer than the limit, so a brain that stops or a wrong call never keeps a laptop awake.
export const make = Effect.fn("Awake.make")(function* (
  // oxlint-disable-next-line ren/no-comments -- Runs one time, when nothing on this computer can keep it awake.
  onUnavailable: Effect.Effect<void>,
  program: ChildProcess.Command = keepAwake,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const scope = yield* Effect.scope
  const changing = yield* Semaphore.make(1)
  const state = { untilMs: 0, isHeld: false, isWarned: false }

  const warn = Effect.suspend(() => {
    if (state.isWarned) return Effect.void
    state.isWarned = true
    return Effect.andThen(Effect.logWarning(unavailable), onUnavailable)
  })

  const release = (held: Scope.Closeable) =>
    Scope.close(held, Exit.void).pipe(Effect.andThen(Effect.sync(() => (state.isHeld = false))))

  // oxlint-disable-next-line ren/no-comments -- A hold that comes at the last moment waits for the permit, so it finds either the process that goes on or none.
  const releaseWhenOver = (held: Scope.Closeable): Effect.Effect<void> =>
    Effect.gen(function* () {
      const leftMs = state.untilMs - (yield* Clock.currentTimeMillis)
      if (leftMs > 0) {
        yield* Effect.sleep(Duration.millis(leftMs))
        return yield* releaseWhenOver(held)
      }
      const isOver = yield* changing.withPermit(
        Effect.gen(function* () {
          if (state.untilMs > (yield* Clock.currentTimeMillis)) return false
          yield* release(held)
          return true
        }),
      )
      if (!isOver) yield* releaseWhenOver(held)
    })

  return {
    hold: Effect.fn("Awake.hold")(function* (forMs: number) {
      yield* changing.withPermit(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          state.untilMs = Math.max(state.untilMs, now + Math.min(forMs, Duration.toMillis(HandApi.holdFor)))
          if (state.isHeld) return
          const held = yield* Scope.fork(scope)
          const running = yield* spawner.spawn(program).pipe(
            Scope.provide(held),
            Effect.tapError(() => Scope.close(held, Exit.void).pipe(Effect.andThen(warn))),
            Effect.mapError(() => new HandApi.AwakeError({ message: unavailable })),
          )
          state.isHeld = true
          const ended = running.exitCode.pipe(Effect.ignore, Effect.andThen(warn), Effect.andThen(release(held)))
          yield* Effect.raceFirst(releaseWhenOver(held), ended).pipe(Effect.withErrorReporting, Effect.forkIn(scope))
        }),
      )
    }, Effect.uninterruptible),
  }
})

export type Interface = Effect.Success<ReturnType<typeof make>>
