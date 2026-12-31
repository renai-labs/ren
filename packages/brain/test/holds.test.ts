import { expect } from "bun:test"
import { SessionID } from "@opencode/schema/session-id"
import { testEffect } from "@ren/executor/testing"
import { Session } from "@ren/schema/session"
import { SessionFiles } from "@ren/schema/session-files"
import { SessionMessage } from "@ren/schema/session/message"
import { Effect, Fiber, Layer } from "effect"
import { BrainStorage } from "../src/brain-storage.js"
import { Holds } from "../src/holds.js"
import { BrainTest } from "./lib/brain.js"
import { Shared } from "./lib/shared.js"

const it = testEffect(Layer.empty)

const held = Effect.gen(function* () {
  const brain = yield* BrainTest.make()
  yield* brain.start()
  const moveId = SessionFiles.MoveID.create()
  const params = { id: brain.id }
  return {
    brain,
    hold: (forMs = 600_000, id = moveId) =>
      brain.client.brain["brain.holdSession"]({ params, payload: { moveId: id, forMs } }),
    release: (note: Parameters<typeof noteOf>[0] | null = null, id = moveId) =>
      brain.client.brain["brain.releaseSession"]({
        params,
        payload: { moveId: id, note: note === null ? null : noteOf(note) },
      }),
  }
})

const noteOf = (note: { readonly id: SessionMessage.ID; readonly text: string; readonly continues: boolean }) => ({
  ...note,
  description: "Moved to Node 24",
  note: { type: "handChanged" },
})

it.live("a chat that moves stops its turn, refuses messages and goes on once when Ren gives it back", () =>
  Effect.gen(function* () {
    const chat = yield* held
    const script = Shared.stub().script({ hold: true })
    yield* chat.brain.send(script.marker)
    yield* Effect.promise(() => script.called())
    script.set({ reply: "continued" })
    const first = yield* chat.hold()
    expect(first.wasRunning).toBe(true)
    expect(yield* chat.brain.opencode.session.active()).toEqual({})
    expect(yield* Effect.flip(chat.brain.send("Are you there?"))).toMatchObject({ _tag: "SyncUnavailableError" })
    const refused = yield* Effect.promise(() =>
      chat.brain.chatFetch(`/chat/session/${chat.brain.id}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: Session.MessageID.create(), text: "Are you there?", delivery: "steer" }),
      }),
    )
    expect(refused.status).toBe(503)
    const again = yield* chat.hold()
    expect(again).toMatchObject({ heldSince: first.heldSince, wasRunning: true })
    const note = { id: SessionMessage.ID.create(), text: `${script.marker} You are on Node 24 now.`, continues: true }
    yield* chat.release(note)
    yield* chat.release(note)
    yield* Effect.promise(() => script.called(2))
    yield* chat.brain.driver.wait(chat.brain.id)
    expect(script.calls).toHaveLength(2)
    expect(JSON.stringify(script.calls.at(1)?.body.messages)).toContain("You are on Node 24 now.")
    yield* chat.brain.send(script.marker)
    yield* Effect.promise(() => script.called(3))
  }),
)

it.live("a chat that did not work when it moved gets its note and starts no turn", () =>
  Effect.gen(function* () {
    const chat = yield* held
    const script = Shared.stub().script()
    expect((yield* chat.hold()).wasRunning).toBe(false)
    yield* chat.release({ id: SessionMessage.ID.create(), text: script.marker, continues: false })
    yield* chat.brain.checkUp
    yield* chat.brain.driver.wait(chat.brain.id)
    expect(script.calls).toHaveLength(0)
    expect(yield* chat.brain.opencode.session.inbox.list({ sessionID: SessionID.make(chat.brain.id) })).toHaveLength(1)
  }),
)

it.live("a hold that arrives after its move ended does not stop the chat again", () =>
  Effect.gen(function* () {
    const chat = yield* held
    yield* chat.hold()
    yield* chat.release()
    expect(yield* Effect.flip(chat.hold())).toMatchObject({ _tag: "BrainRejectedError" })
    const script = Shared.stub().script()
    yield* chat.brain.send(script.marker)
    yield* Effect.promise(() => script.called())
  }),
)

it.live("the end of a move that another one replaced does not give the chat back", () =>
  Effect.gen(function* () {
    const chat = yield* held
    const old = SessionFiles.MoveID.create()
    yield* chat.hold(600_000, old)
    yield* chat.hold()
    yield* chat.release(null, old)
    expect(yield* Effect.flip(chat.brain.send("Are you there?"))).toMatchObject({ _tag: "SyncUnavailableError" })
  }),
)

it.live(
  "a hold that a chat gets while its last one ends stays, also after a restart, and knows that the chat worked",
  () =>
    Effect.gen(function* () {
      const saved = new Map<string, string>()
      const [writing, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
      const gate = { isClosed: false }
      const layer = Holds.layer.pipe(
        Layer.provide(
          Layer.succeed(BrainStorage.Service, {
            get: async (key) => saved.get(key),
            put: async (key, value) => {
              if (gate.isClosed) {
                gate.isClosed = false
                writing.resolve()
                await goOn.promise
              }
              saved.set(key, value)
            },
            delete: async (key) => saved.delete(key),
          }),
        ),
      )
      const [first, second] = [SessionFiles.MoveID.create(), SessionFiles.MoveID.create()]
      const holdOf = (isLater: boolean) =>
        Effect.gen(function* () {
          const holds = yield* Holds.Service
          if (isLater) return yield* holds.find("ses_a")
          yield* holds.take("ses_a", { moveId: first, forMs: 600_000, isWorking: true })
          gate.isClosed = true
          const ending = yield* holds.startEnding("ses_a", first).pipe(Effect.forkChild)
          yield* Effect.promise(() => writing.promise)
          const taking = yield* holds
            .take("ses_a", { moveId: second, forMs: 600_000, isWorking: false })
            .pipe(Effect.forkChild({ startImmediately: true }))
          goOn.resolve()
          yield* Fiber.join(ending)
          yield* Fiber.join(taking)
          expect(yield* holds.end("ses_a", first)).toBe(false)
          return yield* holds.find("ses_a")
        }).pipe(Effect.provide(layer))
      const expected = { value: { moveId: second, wasRunning: true, isEnding: false } }
      expect(yield* holdOf(false)).toMatchObject(expected)
      expect(yield* holdOf(true)).toMatchObject(expected)
    }),
)

it.live("a chat that Ren never gives back goes on by itself, and a later hold has a new start", () =>
  Effect.gen(function* () {
    const chat = yield* held
    const script = Shared.stub().script({ hold: true })
    yield* chat.brain.send(script.marker)
    yield* Effect.promise(() => script.called())
    script.set({ reply: "continued" })
    const first = yield* chat.hold(0)
    yield* chat.brain.checkUp
    yield* Effect.promise(() => script.called(2))
    yield* chat.brain.driver.wait(chat.brain.id)
    expect((yield* chat.hold()).heldSince).not.toEqual(first.heldSince)
  }),
)
