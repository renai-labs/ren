import { expect, setDefaultTimeout, test } from "bun:test"
import { Shared } from "@ren/brain/testing"
import { BrainTest } from "@ren/brain/testing/brain"
import { SessionMessage } from "@ren/schema/session/message"
import { DateTime, Effect, Layer, SubscriptionRef } from "effect"
import { TestClock } from "effect/testing"
import { ChatSession } from "../src/chat-session.js"
import { ChatState } from "../src/chat-state.js"
import { ChatTest } from "./lib/chat.js"

setDefaultTimeout(60_000)

const stub = Shared.stub()

const message = (text: string, delivery: "steer" | "queue" = "steer") => ({
  id: SessionMessage.ID.create(),
  text,
  delivery,
})

const refusals = {
  restarting: () =>
    Response.json(
      { _tag: "UnavailableError", message: "The brain is restarting", retryAfterMs: 5000 },
      { status: 503 },
    ),
  invalid: () => Response.json({ _tag: "InvalidRequestError", message: "No such file" }, { status: 400 }),
}

const subject = Effect.fnUntraced(function* (
  send: (next: () => Promise<Response>, attempt: number) => Promise<Response> = (next) => next(),
) {
  const brain = yield* BrainTest.make()
  yield* brain.start()
  const outbox = ChatTest.outbox(brain.id)
  const ren = { isReachable: true, attempts: 0 }
  const page = ChatSession.make({
    sessionID: brain.id,
    access: () =>
      ren.isReachable
        ? Effect.succeed({
            status: "ready",
            url: "http://brain",
            token: "a-client-token",
            expiresAt: DateTime.makeUnsafe(Date.now() + 3_600_000),
          })
        : Effect.fail(new Error("Ren is unreachable")),
    outbox,
    sender: { userId: "user_1" },
  }).pipe(
    Effect.provide(
      ChatTest.link(brain, (url, next) => (url.pathname.endsWith("/prompt") ? send(next, ++ren.attempts) : next())),
    ),
  )
  const texts = (chat: ChatSession.ChatSession) =>
    Effect.map(SubscriptionRef.get(chat.state), (state) =>
      ChatState.messages(state, brain.id).flatMap((each) => (each.type === "user" ? [each.text] : [])),
    )
  return { brain, outbox, ren, page, texts }
})

test("a message from before a reload stays while the brain restarts, and is sent once it is back", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const refused = Promise.withResolvers<void>()
      const { page, outbox, ren } = yield* subject(async (next, attempt) => {
        if (attempt > 1) return next()
        refused.resolve()
        return refusals.restarting()
      })
      const script = stub.script()
      const kept = message(script.marker)
      yield* outbox.put(kept)
      const clock = yield* Layer.build(TestClock.layer())
      const chat = yield* page.pipe(Effect.provideContext(clock))
      yield* Effect.promise(() => refused.promise)
      expect(yield* outbox.load).toEqual([kept])
      // ast-grep-ignore: no-test-sleep -- the refused fetch settles on the real event loop, which TestClock does not drive
      const settle = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 5)))
      yield* settle.pipe(
        Effect.andThen(TestClock.adjust("1 second").pipe(Effect.provideContext(clock))),
        Effect.repeat({ until: () => ren.attempts > 1 }),
      )
      yield* Effect.promise(() => script.called())
      yield* ChatTest.until(chat.state, (state) => !state.outbox.has(kept.id))
      yield* ChatTest.stored(outbox, [])
    }),
  ))

test("a message from before a reload that the brain refuses shows as unsent, holds back no other, and can be taken back", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const { brain, page, outbox, texts } = yield* subject(async (next, attempt) =>
        attempt === 2 ? next() : refusals.invalid(),
      )
      const refused = message("with a lost file")
      const script = stub.script()
      const next = message(script.marker)
      yield* outbox.put(refused)
      yield* outbox.put(next)
      const chat = yield* page
      yield* Effect.promise(() => script.called())
      yield* ChatTest.until(chat.state, (state) => !state.outbox.has(next.id))
      yield* chat.retryUnsent
      const state = yield* SubscriptionRef.get(chat.state)
      expect(ChatState.pendingStatus(state, brain.id, refused.id)).toBe("unsent")
      yield* ChatTest.stored(outbox, [refused])
      expect(yield* chat.removeMessage(refused.id)).toEqual(refused)
      expect(yield* texts(chat)).toEqual([script.marker])
      yield* ChatTest.stored(outbox, [])
    }),
  ))

test("a message leaves the device when an event says that the brain has it, before the receipt comes", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const accepted = Promise.withResolvers<void>()
      const receipt = Promise.withResolvers<void>()
      yield* Effect.addFinalizer(() => Effect.sync(receipt.resolve))
      const { page, outbox } = yield* subject(async (next) => {
        const response = await next()
        accepted.resolve()
        await receipt.promise
        return response
      })
      const chat = yield* page
      yield* ChatTest.until(chat.state, (state) => state.connection > 0)
      const sent = message(stub.script().marker)
      yield* chat.prompt(sent).pipe(Effect.forkScoped)
      yield* Effect.promise(() => accepted.promise)
      yield* ChatTest.stored(outbox, [])
    }),
  ))

test("an unsent message that one page removed is not sent by another open page", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const { page, outbox, ren, texts } = yield* subject()
      ren.isReachable = false
      const removed = message("never mind")
      yield* outbox.put(removed)
      const first = yield* page
      const second = yield* page
      const isUnsent = (state: ChatState.State) => ChatState.stalled(state, removed.id) === "unsent"
      yield* Effect.forEach([first, second], (chat) => ChatTest.until(chat.state, isUnsent))
      yield* first.removeMessage(removed.id)
      yield* ChatTest.stored(outbox, [])
      ren.isReachable = true
      yield* second.retryUnsent
      expect(yield* texts(second)).toEqual([])
      expect(ren.attempts).toBe(0)
    }),
  ))
