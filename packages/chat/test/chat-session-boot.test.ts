import { expect, test } from "bun:test"
import { Session } from "@ren/schema/session"
import { DateTime, Effect, type Scope, SubscriptionRef } from "effect"
import { FetchHttpClient } from "effect/http"
import { TestClock } from "effect/testing"
import { ChatSession } from "../src/chat-session.js"
import { ChatTest } from "./lib/chat.js"

const run = <A, E>(body: Effect.Effect<A, E, Scope.Scope>) =>
  body.pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise)

const effect = <A, E>(name: string, body: () => Effect.Effect<A, E, Scope.Scope>) => test(name, () => run(body()))

const opened = Effect.fnUntraced(function* (first: Session.ClientAccess) {
  const ren = { answer: first, asked: 0, restarts: 0 }
  const chat = yield* ChatSession.make({
    sessionID: Session.ID.create(),
    access: () =>
      Effect.sync(() => {
        ren.asked += 1
        return ren.answer
      }),
    restart: Effect.sync(() => void (ren.restarts += 1)),
  }).pipe(Effect.provide(FetchHttpClient.layer))
  const reaches = (tag: ChatSession.Boot["_tag"]) => ChatTest.until(chat.boot, (boot) => boot._tag === tag)
  return { chat, ren, reaches }
})

effect("a failed brain is asked for again at its retry time, and not before", () =>
  Effect.gen(function* () {
    const subject = yield* opened({ status: "failed", reason: "no image", retryAt: DateTime.makeUnsafe(60_000) })
    expect(yield* subject.reaches("Failed")).toEqual({
      _tag: "Failed",
      reason: "no image",
      retryAt: 60_000,
      isPermanent: false,
    })
    yield* TestClock.adjust("59 seconds")
    expect((yield* SubscriptionRef.get(subject.chat.boot))._tag).toBe("Failed")
    subject.ren.answer = { status: "starting", phase: "creating" }
    yield* TestClock.adjust("1 second")
    yield* subject.reaches("Starting")
    expect(subject.ren.restarts).toBe(0)
  }),
)

test.each<Session.ClientAccess>([{ status: "stopped" }, { status: "failed", reason: "no image" }])(
  "an open chat whose space $status notices that somebody else started it",
  (ending) =>
    run(
      Effect.gen(function* () {
        const subject = yield* opened(ending)
        yield* ChatTest.until(subject.chat.boot, (boot) => boot._tag === "Stopped" || boot._tag === "Failed")
        subject.ren.answer = { status: "starting", phase: "creating" }
        yield* TestClock.adjust("30 seconds")
        yield* subject.reaches("Starting")
        expect(subject.ren.restarts).toBe(0)
      }),
    ),
)

effect("a page that comes back asks at once whether its space runs again", () =>
  Effect.gen(function* () {
    const subject = yield* opened({ status: "stopped" })
    yield* subject.reaches("Stopped")
    yield* TestClock.adjust("1 second")
    subject.ren.answer = { status: "starting", phase: "creating" }
    yield* subject.chat.foreground
    yield* subject.reaches("Starting")
    expect(subject.ren.restarts).toBe(0)
  }),
)

effect("a start keeps the time of its first step, also when an older Ren sends none", () =>
  Effect.gen(function* () {
    const subject = yield* opened({ status: "starting", phase: "creating" })
    yield* subject.reaches("Starting")
    subject.ren.answer = { status: "starting", phase: "booting", since: DateTime.makeUnsafe(1_500) }
    yield* TestClock.adjust("2 seconds")
    expect(
      yield* ChatTest.until(subject.chat.boot, (boot) => boot._tag === "Starting" && boot.phase === "booting"),
    ).toEqual({ _tag: "Starting", phase: "booting", since: 0 })
  }),
)

effect("Retry starts a chat again whose space was shut down", () =>
  Effect.gen(function* () {
    const subject = yield* opened({ status: "stopped" })
    yield* subject.reaches("Stopped")
    subject.ren.answer = { status: "starting", phase: "creating" }
    yield* subject.chat.retry
    expect((yield* SubscriptionRef.get(subject.chat.boot))._tag).toBe("Starting")
    expect(subject.ren.restarts).toBe(1)
  }),
)
