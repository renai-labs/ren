import { expect, test } from "bun:test"
import type { SessionEvent } from "@ren/schema/session/event"
import { type Cause, Deferred, Effect, Option, Queue, type Scope, Stream, SubscriptionRef } from "effect"
import { TestClock } from "effect/testing"
import { Connection } from "../src/connection.js"

const effect = <A, E>(name: string, body: () => Effect.Effect<A, E, Scope.Scope>) =>
  test(name, () => body().pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise))

const connected: SessionEvent.Frame = { id: "evt_connected", created: 1, type: "server.connected", data: {} }
const heartbeat: SessionEvent.Frame = { id: "evt_heartbeat", created: 1, type: "server.heartbeat", data: {} }
const ended: SessionEvent.Frame = { id: "evt_ended", created: 1, type: "stream.ended", data: { reason: "idle" } }

effect("a terminal startup failure parks without reconnecting until explicitly woken", () =>
  Effect.gen(function* () {
    const statuses = yield* Queue.unbounded<Connection.Status>()
    const attempts = { count: 0 }
    const connection = yield* Connection.make({
      subscribe: Effect.suspend(() => {
        attempts.count += 1
        return Effect.fail(new Error("The machine failed to start"))
      }),
      canReconnect: Effect.succeed(false),
      onFrames: () => Effect.void,
      onStatus: (status) => Queue.offer(statuses, status).pipe(Effect.asVoid),
    })
    expect(yield* Queue.take(statuses)).toBe("parked")
    yield* TestClock.adjust("1 minute")
    expect(attempts.count).toBe(1)
    expect(yield* SubscriptionRef.get(connection.status)).toBe("parked")
    yield* connection.wake
    expect(yield* Queue.take(statuses)).toBe("connecting")
    expect(yield* Queue.take(statuses)).toBe("parked")
    expect(attempts.count).toBe(2)
  }),
)

interface Subscription {
  readonly queue: Queue.Queue<SessionEvent.Frame, Error | Cause.Done>
  readonly closed: Deferred.Deferred<void>
}

const setup = (options: Partial<Pick<Connection.Options, "idleTimeout" | "connectTimeout" | "hedgeAfter">> = {}) =>
  Effect.gen(function* () {
    const subscriptions = yield* Queue.unbounded<Subscription>()
    const statuses = yield* Queue.unbounded<Connection.Status>()
    const frames = yield* Queue.unbounded<SessionEvent.Frame>()
    const connection = yield* Connection.make({
      ...options,
      flushInterval: 0,
      subscribe: Effect.gen(function* () {
        const subscription = {
          queue: yield* Queue.unbounded<SessionEvent.Frame, Error | Cause.Done>(),
          closed: yield* Deferred.make<void>(),
        }
        yield* Queue.offer(subscriptions, subscription)
        return Stream.fromQueue(subscription.queue).pipe(
          Stream.ensuring(Deferred.succeed(subscription.closed, undefined)),
        )
      }),
      onFrames: (batch) => Queue.offerAll(frames, batch).pipe(Effect.asVoid),
      onStatus: (status) => Queue.offer(statuses, status).pipe(Effect.asVoid),
    })
    const until = (status: Connection.Status): Effect.Effect<void> =>
      Queue.take(statuses).pipe(Effect.flatMap((next) => (next === status ? Effect.void : until(status))))
    return { connection, subscriptions, statuses, frames, until }
  })

effect("a stream that goes silent past the idle timeout is replaced", () =>
  Effect.gen(function* () {
    const fake = yield* setup({ idleTimeout: "45 seconds" })
    const first = yield* Queue.take(fake.subscriptions)
    yield* Queue.offer(first.queue, connected)
    yield* fake.until("connected")
    expect(yield* Queue.take(fake.frames)).toEqual(connected)

    yield* TestClock.adjust("45 seconds")
    yield* fake.until("reconnecting")
    yield* Deferred.await(first.closed)
    yield* TestClock.adjust("1 second")
    const second = yield* Queue.take(fake.subscriptions)
    yield* Queue.offer(second.queue, { ...connected, id: "evt_connected_2" })
    yield* fake.until("connected")
    expect(yield* Queue.take(fake.frames)).toEqual({ ...connected, id: "evt_connected_2" })
    expect(yield* SubscriptionRef.get(fake.connection.status)).toBe("connected")
  }),
)

effect("keepalive comments hold a quiet stream open", () =>
  Effect.gen(function* () {
    const fake = yield* setup({ idleTimeout: "45 seconds" })
    const first = yield* Queue.take(fake.subscriptions)
    yield* Queue.offer(first.queue, connected)
    yield* fake.until("connected")

    yield* Effect.forEach(
      Array.from({ length: 5 }),
      () => Queue.offer(first.queue, heartbeat).pipe(Effect.andThen(TestClock.adjust("20 seconds"))),
      { discard: true },
    )

    expect(yield* Queue.size(fake.subscriptions)).toBe(0)
    expect(yield* Deferred.isDone(first.closed)).toBe(false)
    expect(yield* SubscriptionRef.get(fake.connection.status)).toBe("connected")
    expect((yield* Queue.takeAll(fake.frames)).filter((frame) => frame.type !== "server.heartbeat")).toEqual([
      connected,
    ])
  }),
)

effect("a forced resync replaces the stream immediately and only while connected", () =>
  Effect.gen(function* () {
    const fake = yield* setup()
    yield* fake.connection.resync("too early")
    const first = yield* Queue.take(fake.subscriptions)
    expect(yield* Deferred.isDone(first.closed)).toBe(false)
    yield* Queue.offer(first.queue, connected)
    yield* fake.until("connected")

    yield* fake.connection.resync("Network connection restored")
    const second = yield* Queue.take(fake.subscriptions)
    expect(yield* Deferred.isDone(first.closed)).toBe(true)
    yield* Queue.offer(second.queue, connected)
    yield* fake.until("connected")
  }),
)

effect("a page back in the foreground resyncs only a stream that went quiet", () =>
  Effect.gen(function* () {
    const fake = yield* setup()
    const first = yield* Queue.take(fake.subscriptions)
    yield* Queue.offer(first.queue, connected)
    yield* fake.until("connected")

    yield* TestClock.adjust("15 seconds")
    yield* fake.connection.foreground
    expect(yield* Deferred.isDone(first.closed)).toBe(false)

    yield* TestClock.adjust("5 seconds")
    yield* fake.connection.foreground
    const second = yield* Queue.take(fake.subscriptions)
    expect(yield* Deferred.isDone(first.closed)).toBe(true)
    yield* Queue.offer(second.queue, connected)
    yield* fake.until("connected")
  }),
)

test.each([
  ["closes", (queue: Subscription["queue"]) => Queue.end(queue)],
  ["fails", (queue: Subscription["queue"]) => Queue.fail(queue, new Error("contract failure"))],
] as const)("a stream the server %s reconnects and reports the disconnect", (_name, end) =>
  Effect.gen(function* () {
    const fake = yield* setup()
    const first = yield* Queue.take(fake.subscriptions)
    yield* Queue.offer(first.queue, connected)
    yield* fake.until("connected")

    yield* end(first.queue)
    yield* fake.until("reconnecting")
    yield* TestClock.adjust("1 second")
    const second = yield* Queue.take(fake.subscriptions)
    yield* Queue.offer(second.queue, connected)
    yield* fake.until("connected")
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise),
)

effect("a failed attempt waits until its retryAt, and retryNow ends the wait at once", () =>
  Effect.gen(function* () {
    const fake = yield* setup()
    const retryAt = (at: number) =>
      SubscriptionRef.changes(fake.connection.retryAt).pipe(
        Stream.filter((next) => next === at),
        Stream.runHead,
      )
    const first = yield* Queue.take(fake.subscriptions)
    yield* Queue.offer(first.queue, connected)
    yield* fake.until("connected")

    yield* Queue.end(first.queue)
    yield* retryAt(1_000)
    yield* TestClock.adjust("1 second")
    const second = yield* Queue.take(fake.subscriptions)
    expect(yield* SubscriptionRef.get(fake.connection.retryAt)).toBe(0)

    yield* Queue.end(second.queue)
    yield* retryAt(3_000)
    yield* fake.connection.retryNow
    yield* Queue.take(fake.subscriptions)
  }),
)

effect("a stream that does not start with server.connected is replaced", () =>
  Effect.gen(function* () {
    const fake = yield* setup()
    const first = yield* Queue.take(fake.subscriptions)
    yield* Queue.offer(first.queue, heartbeat)
    yield* fake.until("reconnecting")
    yield* TestClock.adjust("1 second")
    const second = yield* Queue.take(fake.subscriptions)
    yield* TestClock.adjust("5 seconds")
    yield* Deferred.await(second.closed)
    expect(yield* Queue.size(fake.frames)).toBe(0)
  }),
)

effect("frames that arrive together apply in one batch", () =>
  Effect.gen(function* () {
    const batches = yield* Queue.unbounded<ReadonlyArray<SessionEvent.Frame>>()
    const subscriptions = yield* Queue.unbounded<Queue.Queue<SessionEvent.Frame, Cause.Done>>()
    yield* Connection.make({
      subscribe: Effect.gen(function* () {
        const queue = yield* Queue.unbounded<SessionEvent.Frame, Cause.Done>()
        yield* Queue.offer(subscriptions, queue)
        return Stream.fromQueue(queue)
      }),
      onFrames: (frames) => Queue.offer(batches, frames).pipe(Effect.asVoid),
      onStatus: () => Effect.void,
    })
    const queue = yield* Queue.take(subscriptions)
    yield* Queue.offerAll(queue, [connected, heartbeat, heartbeat])
    yield* TestClock.adjust("16 millis")
    expect(yield* Queue.take(batches)).toEqual([connected, heartbeat, heartbeat])
  }),
)

effect("the first batch after an idle period applies without waiting for the flush interval", () =>
  Effect.gen(function* () {
    const batches = yield* Queue.unbounded<ReadonlyArray<SessionEvent.Frame>>()
    const subscriptions = yield* Queue.unbounded<Queue.Queue<SessionEvent.Frame, Cause.Done>>()
    yield* Connection.make({
      subscribe: Effect.gen(function* () {
        const queue = yield* Queue.unbounded<SessionEvent.Frame, Cause.Done>()
        yield* Queue.offer(subscriptions, queue)
        return Stream.fromQueue(queue)
      }),
      onFrames: (frames) => Queue.offer(batches, frames).pipe(Effect.asVoid),
      onStatus: () => Effect.void,
    })
    const queue = yield* Queue.take(subscriptions)
    yield* Queue.offer(queue, connected)
    yield* TestClock.adjust("1 millis")
    expect(yield* Queue.poll(batches)).toEqual(Option.some([connected]))
  }),
)

effect("a stream.ended frame parks the connection until it is woken", () =>
  Effect.gen(function* () {
    const fake = yield* setup()
    const first = yield* Queue.take(fake.subscriptions)
    yield* Queue.offer(first.queue, connected)
    yield* fake.until("connected")
    yield* Queue.offer(first.queue, ended)
    yield* fake.until("parked")
    yield* Deferred.await(first.closed)
    yield* TestClock.adjust("1 minute")
    expect(yield* Queue.size(fake.subscriptions)).toBe(0)

    yield* fake.connection.wake
    yield* fake.until("connecting")
    const second = yield* Queue.take(fake.subscriptions)
    yield* Queue.offer(second.queue, connected)
    yield* fake.until("connected")
  }),
)

effect("a stream that ends with closing reconnects at once without a wake", () =>
  Effect.gen(function* () {
    const fake = yield* setup()
    const first = yield* Queue.take(fake.subscriptions)
    yield* Queue.offer(first.queue, connected)
    yield* fake.until("connected")
    yield* Queue.offer(first.queue, { ...ended, id: "evt_closing", data: { reason: "closing" } })
    yield* fake.until("reconnecting")
    const second = yield* Queue.take(fake.subscriptions)
    yield* Queue.offer(second.queue, { ...connected, id: "evt_connected_2" })
    yield* fake.until("connected")
  }),
)

effect("connect timeouts back off the reconnect delay, and a stream that connects resets it (#196)", () =>
  Effect.gen(function* () {
    const fake = yield* setup({ connectTimeout: "2 seconds", hedgeAfter: "1 hour" })
    yield* Queue.take(fake.subscriptions)
    yield* TestClock.adjust("2 seconds")
    yield* TestClock.adjust("1 second")
    yield* Queue.take(fake.subscriptions)
    yield* TestClock.adjust("2 seconds")
    yield* TestClock.adjust("1 second")
    expect(yield* Queue.size(fake.subscriptions)).toBe(0)
    yield* TestClock.adjust("1 second")
    const third = yield* Queue.take(fake.subscriptions)
    yield* Queue.offer(third.queue, connected)
    yield* fake.until("connected")
    yield* Queue.end(third.queue)
    yield* fake.until("reconnecting")
    yield* TestClock.adjust("1 second")
    yield* Queue.take(fake.subscriptions)
  }),
)

effect(
  "a try that has no answer after hedgeAfter gets a second try beside it; the first to open wins and the other closes",
  () =>
    Effect.gen(function* () {
      const fake = yield* setup({ connectTimeout: "5 seconds", hedgeAfter: "1500 millis" })
      const hung = yield* Queue.take(fake.subscriptions)
      yield* TestClock.adjust("1 second")
      expect(yield* Queue.size(fake.subscriptions)).toBe(0)
      yield* TestClock.adjust("500 millis")
      const second = yield* Queue.take(fake.subscriptions)
      yield* Queue.offer(second.queue, connected)
      yield* fake.until("connected")
      expect(yield* Queue.take(fake.frames)).toEqual(connected)
      yield* Deferred.await(hung.closed)
    }),
)

effect("a failed backup leaves the original stream free to connect", () =>
  Effect.gen(function* () {
    const fake = yield* setup()
    const first = yield* Queue.take(fake.subscriptions)
    yield* TestClock.adjust("1500 millis")
    const backup = yield* Queue.take(fake.subscriptions)
    yield* Queue.fail(backup.queue, new Error("unavailable"))
    yield* Deferred.await(backup.closed)
    yield* TestClock.adjust("100 millis")
    yield* Queue.offer(first.queue, connected)
    expect(yield* Queue.take(fake.statuses)).toBe("connected")
  }),
)

effect("two connect timeouts in a row report the brain unreachable once, so Ren checks its sandbox (#196)", () =>
  Effect.gen(function* () {
    const unreachable = yield* Queue.unbounded<void>()
    const subscriptions = yield* Queue.unbounded<void>()
    yield* Connection.make({
      connectTimeout: "2 seconds",
      subscribe: Queue.offer(subscriptions, undefined).pipe(Effect.as(Stream.never)),
      onFrames: () => Effect.void,
      onStatus: () => Effect.void,
      onUnreachable: Queue.offer(unreachable, undefined).pipe(Effect.asVoid),
    })
    yield* Queue.take(subscriptions)
    yield* TestClock.adjust("2 seconds")
    expect(yield* Queue.size(unreachable)).toBe(0)
    yield* TestClock.adjust("1 second")
    yield* Queue.take(subscriptions)
    yield* TestClock.adjust("2 seconds")
    expect(yield* Queue.size(unreachable)).toBe(1)
    yield* TestClock.adjust("2 seconds")
    yield* Queue.take(subscriptions)
    yield* TestClock.adjust("2 seconds")
    expect(yield* Queue.size(unreachable)).toBe(1)
  }),
)

effect("a repeated status is not published again (#196)", () =>
  Effect.gen(function* () {
    const statuses = yield* Queue.unbounded<Connection.Status>()
    const attempts = { count: 0 }
    yield* Connection.make({
      subscribe: Effect.suspend(() => {
        attempts.count += 1
        return Effect.fail(new Error("The brain is unreachable"))
      }),
      onFrames: () => Effect.void,
      onStatus: (status) => Queue.offer(statuses, status).pipe(Effect.asVoid),
    })
    expect(yield* Queue.take(statuses)).toBe("reconnecting")
    yield* TestClock.adjust("10 seconds")
    expect(attempts.count).toBeGreaterThanOrEqual(3)
    expect(yield* Queue.clear(statuses)).toEqual([])
  }),
)
