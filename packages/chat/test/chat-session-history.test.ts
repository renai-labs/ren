import { expect, setDefaultTimeout, test } from "bun:test"
import { Shared } from "@ren/brain/testing"
import { BrainTest } from "@ren/brain/testing/brain"
import { DateTime, Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { ChatSession } from "../src/chat-session.js"
import { ChatState } from "../src/chat-state.js"
import { ChatTest } from "./lib/chat.js"

setDefaultTimeout(60_000)

const stub = Shared.stub()

test("a history that does not come while the chat is connected is read again with growing waits, says why, and comes once the chat answers", () =>
  ChatTest.live(
    Effect.gen(function* () {
      const brain = yield* BrainTest.make()
      yield* brain.start()
      const script = stub.script({ reply: "saved before opening" })
      yield* brain.send(script.marker)
      yield* brain.driver.wait(brain.id)
      const link = { isDown: true, reads: 0 }
      const clock = yield* Layer.build(TestClock.layer())
      const chat = yield* ChatSession.make({
        sessionID: brain.id,
        access: () =>
          Effect.succeed({
            status: "ready",
            url: "http://brain",
            token: "a-client-token",
            expiresAt: DateTime.makeUnsafe(Date.now() + 3_600_000),
          }),
      }).pipe(
        Effect.provide(
          ChatTest.link(brain, async (url, next) => {
            if (!url.pathname.endsWith("/message")) return next()
            link.reads += 1
            if (link.isDown) throw new TypeError("connection reset")
            return next()
          }),
        ),
        Effect.provideContext(clock),
      )
      yield* ChatTest.until(chat.status, (status) => status === "connected")
      // ast-grep-ignore: no-test-sleep -- the failed fetch settles on the real event loop, which TestClock does not drive
      const settle = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 5)))
      const pass = (seconds: number) =>
        settle.pipe(
          Effect.andThen(TestClock.adjust("1 second").pipe(Effect.provideContext(clock))),
          Effect.repeat({ times: seconds - 1 }),
          Effect.andThen(settle),
        )
      const shown = (state: ChatState.State) => [
        ChatState.messages(state, brain.id).some((message) => message.type === "assistant"),
        state.unread[brain.id],
      ]
      yield* chat.open(brain.id).pipe(Effect.provideContext(clock), Effect.forkScoped)
      yield* pass(3)
      expect(link.reads).toBeGreaterThan(1)
      expect(shown(yield* ChatTest.until(chat.state, () => true))).toEqual([false, undefined])
      yield* pass(5)
      expect(shown(yield* ChatTest.until(chat.state, () => true))).toEqual([false, "the chat did not answer"])
      link.isDown = false
      yield* pass(10)
      expect(shown(yield* ChatTest.until(chat.state, (state) => state.loaded.has(brain.id)))).toEqual([true, undefined])
    }),
  ))
