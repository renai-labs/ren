import { expect } from "bun:test"
import { SessionID } from "@opencode/schema/session-id"
import { testEffect } from "@ren/executor/testing"
import { Session } from "@ren/schema/session"
import { SessionFiles } from "@ren/schema/session-files"
import { SessionMessage } from "@ren/schema/session/message"
import { Effect, Layer } from "effect"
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
