export * as Connection from "./connection.js"

import type { SessionEvent } from "@ren/schema/session/event"
import {
  Clock,
  Data,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FiberHandle,
  Latch,
  Option,
  Pull,
  Ref,
  Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect"

export type Status = "connecting" | "connected" | "reconnecting" | "parked"

type Ended = (typeof SessionEvent.Ended.Type)["data"]["reason"]

export class Lost extends Data.TaggedError("Connection.Lost")<{
  readonly message: string
  readonly cause?: unknown
  readonly timedOut?: boolean
}> {}

export interface Options {
  readonly subscribe: Effect.Effect<Stream.Stream<SessionEvent.Frame, unknown>, unknown>
  readonly onFrames: (frames: ReadonlyArray<SessionEvent.Frame>) => Effect.Effect<void>
  readonly onStatus: (status: Status) => Effect.Effect<void>
  readonly canReconnect?: Effect.Effect<boolean>
  // oxlint-disable-next-line ren/no-comments -- The brain's URL took no connection, for example a paused sandbox: the next access asks Ren to check the sandbox, which wakes it (#196).
  readonly onUnreachable?: Effect.Effect<void>
  readonly connectTimeout?: Duration.Input
  readonly hedgeAfter?: Duration.Input
  readonly idleTimeout?: Duration.Input
  readonly reconnectDelay?: number
  readonly maxReconnectDelay?: number
  readonly flushInterval?: Duration.Input
}

export interface Connection {
  readonly status: SubscriptionRef.SubscriptionRef<Status>
  readonly retryAt: SubscriptionRef.SubscriptionRef<number>
  readonly wake: Effect.Effect<void>
  readonly retryNow: Effect.Effect<void>
  readonly resync: (reason: string) => Effect.Effect<void>
  readonly foreground: Effect.Effect<void>
}

export const defaults = {
  connectTimeout: "5 seconds",
  hedgeAfter: "1500 millis",
  idleTimeout: "45 seconds",
  reconnectDelay: 1_000,
  maxReconnectDelay: 15_000,
  flushInterval: "16 millis",
} as const

export const unreachableAfterTimeouts = 2

export const foregroundIdleThreshold = 20_000

export const make = Effect.fnUntraced(function* (options: Options) {
  const settings = { ...defaults, ...options }
  const scope = yield* Effect.scope
  const status = yield* SubscriptionRef.make<Status>("connecting")
  const buffer = yield* Ref.make<ReadonlyArray<SessionEvent.Frame>>([])
  const flushing = yield* Ref.make(false)
  const applying = yield* Semaphore.make(1)
  const awake = yield* Latch.make(true)
  const retryAt = yield* SubscriptionRef.make(0)
  const skip = yield* Latch.make(false)
  const forced = yield* Ref.make(false)
  const attempt = yield* Ref.make(0)
  const timeouts = yield* Ref.make(0)
  const current = yield* FiberHandle.make<Ended, Lost>()
  const activity = yield* Ref.make(0)

  const touch = Effect.flatMap(Clock.currentTimeMillis, (now) => Ref.set(activity, now))

  const setStatus = Effect.fnUntraced(function* (next: Status) {
    // oxlint-disable-next-line ren/no-comments -- Each retry reports reconnecting again; publishing it again would make every reader of the status ask Ren for access again (#196).
    if ((yield* SubscriptionRef.get(status)) === next) return
    yield* options.onStatus(next)
    yield* SubscriptionRef.set(status, next)
  })

  const flush = (): Effect.Effect<void> =>
    Effect.gen(function* () {
      const leading = yield* Ref.getAndSet(buffer, [])
      if (leading.length > 0) yield* applying.withPermits(1)(options.onFrames(leading))
      yield* Effect.sleep(settings.flushInterval)
      const trailing = yield* Ref.getAndSet(buffer, [])
      if (trailing.length > 0) yield* applying.withPermits(1)(options.onFrames(trailing))
      yield* Ref.set(flushing, false)
      if ((yield* Ref.get(buffer)).length > 0 && !(yield* Ref.getAndSet(flushing, true)))
        yield* Effect.forkIn(flush(), scope)
    })

  const publish = Effect.fnUntraced(function* (frames: ReadonlyArray<SessionEvent.Frame>) {
    yield* Ref.update(buffer, (pending) => [...pending, ...frames])
    if (!(yield* Ref.getAndSet(flushing, true))) yield* Effect.forkIn(flush(), scope)
  })

  const lost = (message: string) => () => Effect.fail(new Lost({ message }))

  // oxlint-disable-next-line ren/no-comments -- One try at the event stream, in its own scope: a try that loses the race below closes its stream at once.
  const open = (within: Duration.Input) =>
    Effect.gen(function* () {
      const own = yield* Scope.fork(yield* Effect.scope)
      return yield* Effect.gen(function* () {
        const pull = yield* options.subscribe.pipe(
          Effect.mapError((cause) => new Lost({ message: "Could not open the event stream", cause })),
          Effect.flatMap(Stream.toPull),
        )
        const next = pull.pipe(
          Effect.mapError((cause) => new Lost({ message: "The event stream failed", cause })),
          Pull.catchDone(lost("The event stream disconnected")),
          Effect.tap(() => touch),
        )
        const opening = yield* next.pipe(
          Effect.timeoutOrElse({
            duration: within,
            orElse: () => Effect.fail(new Lost({ message: "Timed out connecting to the session", timedOut: true })),
          }),
        )
        if (opening.at(0)?.type !== "server.connected")
          return yield* new Lost({ message: "The event stream did not start with server.connected" })
        return { next, opening }
      }).pipe(
        Scope.provide(own),
        Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : Scope.close(own, exit))),
      )
    })

  const connect = (first: boolean) =>
    Effect.gen(function* () {
      yield* SubscriptionRef.set(retryAt, 0)
      yield* setStatus(first ? "connecting" : "reconnecting")
      // oxlint-disable-next-line ren/no-comments -- Fail immediately before the hedge starts. Once both are in flight either valid stream can win.
      const failed = yield* Deferred.make<never, Lost>()
      const remaining = Duration.subtract(
        Duration.fromInputUnsafe(settings.connectTimeout),
        Duration.fromInputUnsafe(settings.hedgeAfter),
      )
      const won = yield* Effect.race(
        open(settings.connectTimeout).pipe(Effect.tapError((error) => Deferred.fail(failed, error))),
        Deferred.await(failed).pipe(Effect.timeoutOption(settings.hedgeAfter), Effect.andThen(open(remaining))),
      )
      const next = won.next
      const opening = won.opening
      yield* Ref.set(attempt, 0)
      yield* Ref.set(timeouts, 0)
      yield* setStatus("connected")
      yield* publish(opening)
      const read: Effect.Effect<Ended, Lost> = next.pipe(
        Effect.timeoutOrElse({ duration: settings.idleTimeout, orElse: lost("The event stream stalled") }),
        Effect.tap(publish),
        Effect.flatMap((frames) => {
          const end = frames.find((frame) => frame.type === "stream.ended")
          return end ? Effect.succeed(end.data.reason) : read
        }),
      )
      return yield* read
    }).pipe(Effect.scoped)

  const cycle = Effect.gen(function* () {
    yield* awake.await
    const count = yield* Ref.get(attempt)
    const fiber = yield* FiberHandle.run(current, connect(count === 0))
    const exit = yield* Fiber.await(fiber)
    // oxlint-disable-next-line ren/no-comments -- closing: the client token expired, so the runtime reconnects at once with new access; only idle parks.
    if (Exit.isSuccess(exit) && exit.value === "closing") {
      yield* Ref.set(attempt, 1)
      return yield* setStatus("reconnecting")
    }
    if (Exit.isSuccess(exit) || (options.canReconnect && !(yield* options.canReconnect))) {
      yield* awake.close
      yield* Ref.set(attempt, 0)
      return yield* setStatus("parked")
    }
    const failures = yield* Ref.updateAndGet(attempt, (previous) => previous + 1)
    if (Option.exists(Exit.findErrorOption(exit), (error) => error.timedOut === true)) {
      const timedOut = yield* Ref.updateAndGet(timeouts, (previous) => previous + 1)
      if (timedOut >= unreachableAfterTimeouts && options.onUnreachable) {
        yield* Ref.set(timeouts, 0)
        yield* options.onUnreachable
      }
    } else yield* Ref.set(timeouts, 0)
    yield* setStatus("reconnecting")
    if (yield* Ref.getAndSet(forced, false)) return
    const delay = Math.min(settings.reconnectDelay * 2 ** (failures - 1), settings.maxReconnectDelay)
    yield* skip.close
    yield* SubscriptionRef.set(retryAt, (yield* Clock.currentTimeMillis) + delay)
    yield* Effect.race(Effect.sleep(delay), skip.await)
  })

  yield* Effect.forkIn(Effect.forever(cycle), scope)

  const wake = awake.open.pipe(Effect.asVoid)

  const retryNow = skip.open.pipe(Effect.asVoid)

  const resync = (reason: string) =>
    Effect.gen(function* () {
      if ((yield* SubscriptionRef.get(status)) !== "connected") return
      yield* Effect.logInfo("The chat event stream resyncs", { reason })
      yield* Ref.set(forced, true)
      yield* FiberHandle.clear(current)
    })

  return {
    status,
    retryAt,
    wake,
    retryNow,
    resync,
    foreground: Effect.gen(function* () {
      yield* wake
      yield* retryNow
      if ((yield* Clock.currentTimeMillis) - (yield* Ref.get(activity)) < foregroundIdleThreshold) return
      yield* resync("The page returned to the foreground after the event stream went quiet")
    }),
  } satisfies Connection
})
