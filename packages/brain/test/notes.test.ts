import { expect } from "bun:test"
import { SessionID } from "@opencode/schema/session-id"
import type { PullNote } from "@ren/brain-api/ren-api"
import { testEffect } from "@ren/executor/testing"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { Deferred, Effect, Layer, Ref, Schedule } from "effect"
import { BrainTest } from "./lib/brain.js"
import { Shared } from "./lib/shared.js"

const it = testEffect(Layer.empty)

type Brain = Effect.Success<ReturnType<typeof BrainTest.make>>

const noteFor = (
  chat: { readonly id: Session.ID },
  text: string,
  options: { readonly continues: boolean; readonly turn?: SessionMessage.ID; readonly deviceName?: string },
): PullNote => ({
  sessionId: chat.id,
  id: SessionMessage.ID.create(),
  text,
  description: "Ren replaced the device",
  note: options.deviceName
    ? { type: "deviceIsBack", name: options.deviceName, ...(options.turn && { turn: options.turn }) }
    : { type: "brainReplaced", stoppedSubagents: [], isFilesLost: true, ...(options.turn && { turn: options.turn }) },
  continues: options.continues,
})

const added = (brain: Brain) =>
  brain.waitingNotes.pipe(
    Effect.repeat({ until: (notes) => notes.length === 0, schedule: Schedule.spaced("10 millis") }),
    Effect.timeout("10 seconds"),
  )

const places = Effect.fnUntraced(function* (brain: Brain, note: PullNote) {
  const sessionID = SessionID.make(brain.id)
  const history = (yield* brain.opencode.message.list({ sessionID })).data
  return {
    inbox: (yield* brain.opencode.session.inbox.list({ sessionID })).filter((item) => String(item.id) === note.id)
      .length,
    history: history.filter((message) => String(message.id) === note.id).length,
  }
})

const subagentOf = Effect.fnUntraced(function* (brain: Brain) {
  const root = Shared.stub().script({
    tool: {
      name: "subagent",
      input: { agent: "general", description: "Look", prompt: Shared.stub().script().marker },
    },
  })
  yield* brain.driver.prompt(brain.id, root.marker)
  yield* brain.driver.wait(brain.id)
  const child = (yield* brain.opencode.session.list({ parentID: SessionID.make(brain.id) })).data.at(0)
  if (!child) return yield* Effect.die(new Error("The subagent did not start"))
  return Session.ID.make(child.id)
})

it.live("a note that continues starts one turn, and a brain that gets it again at each pull adds it once", () =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.make()
    yield* brain.start()
    const script = Shared.stub().script()
    const note = noteFor(brain, `${script.marker} Check first.`, { continues: true })
    yield* brain.offer([note])
    yield* Effect.promise(() => script.called())
    yield* brain.driver.wait(brain.id)
    yield* brain.offer([note])
    yield* added(brain)
    yield* brain.driver.wait(brain.id)
    expect(script.calls).toHaveLength(1)
    expect(yield* places(brain, note)).toEqual({ inbox: 0, history: 1 })
    const shown = (yield* brain.chat.session["session.messages"]({ params: { sessionID: brain.id }, query: {} })).items
    expect(shown.find((message) => message.id === note.id)).toMatchObject({
      type: "synthetic",
      description: "Ren replaced the device",
      metadata: { source: "ren.note", note: note.note },
    })
  }),
)

it.live("a note that does not continue waits, and the agent reads it before the next message of a person", () =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.make()
    yield* brain.start()
    const note = noteFor(brain, "The device was lost twice.", { continues: false })
    yield* brain.offer([note])
    yield* added(brain)
    expect(yield* places(brain, note)).toEqual({ inbox: 1, history: 0 })
    const script = Shared.stub().script()
    yield* brain.driver.prompt(brain.id, script.marker)
    yield* brain.driver.wait(brain.id)
    const asked = JSON.stringify(script.calls.at(0)?.body.messages)
    expect(asked.indexOf("The device was lost twice.")).toBeGreaterThan(-1)
    expect(asked.indexOf("The device was lost twice.")).toBeLessThan(asked.indexOf(script.marker))
  }),
)

it.live("an archived chat takes its note without a turn", () =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.make()
    yield* brain.start()
    yield* brain.settings.save(yield* brain.settings.layers, [{ id: brain.id, archived: true, agent: null }])
    const script = Shared.stub().script()
    const note = noteFor(brain, script.marker, { continues: true })
    yield* brain.offer([note])
    yield* added(brain)
    yield* brain.driver.wait(brain.id)
    expect(script.calls).toHaveLength(0)
    expect(yield* places(brain, note)).toEqual({ inbox: 1, history: 0 })
  }),
)

it.live("a stop holds against a note that arrives after it, and the next message of the person runs", () =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.make()
    yield* brain.start()
    const first = Shared.stub().script()
    yield* brain.driver.prompt(brain.id, first.marker)
    yield* brain.driver.wait(brain.id)
    const script = Shared.stub().script()
    const note = noteFor(brain, script.marker, { continues: true })
    yield* brain.chat.session["session.interrupt"]({ params: { sessionID: brain.id }, query: { resume: true } })
    yield* brain.offer([note])
    yield* added(brain)
    yield* brain.driver.wait(brain.id)
    expect(script.calls).toHaveLength(0)
    expect(yield* places(brain, note)).toEqual({ inbox: 1, history: 0 })
    const next = Shared.stub().script()
    yield* brain.driver.prompt(brain.id, next.marker)
    yield* brain.driver.wait(brain.id)
    expect(JSON.stringify(next.calls.at(0)?.body.messages)).toContain(script.marker)
    const later = Shared.stub().script()
    yield* brain.offer([noteFor(brain, later.marker, { continues: true })])
    yield* Effect.promise(() => later.called())
    yield* brain.driver.wait(brain.id)
  }),
)

it.live("a stop takes the note that waits for the chat, so the brain after a move does not continue the chat", () =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.make()
    yield* brain.start()
    const script = Shared.stub().script()
    const note = noteFor(brain, script.marker, { continues: true })
    yield* brain.keepNotes([note])
    yield* brain.chat.session["session.interrupt"]({ params: { sessionID: brain.id }, query: {} })
    expect(yield* places(brain, note)).toEqual({ inbox: 1, history: 0 })
    expect(yield* brain.waitingNotes).toEqual([])
    // oxlint-disable-next-line ren/no-comments -- The same pull again, as when Ren did not get the save yet.
    yield* brain.keepNotes([note])
    const stopped = yield* brain.client.brain["brain.stop"]({ query: { reason: "move" } })
    expect(stopped.interrupted).toEqual([])
    expect(script.calls).toHaveLength(0)
  }),
)

it.live("a stop of a subagent, and one that the token does not allow, leave the note of the chat to continue it", () =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.make()
    yield* brain.start()
    const child = yield* subagentOf(brain)
    const client = yield* brain.chatAs({ sid: brain.id, sub: "user_1" })
    for (const target of [child, Session.ID.create()]) {
      const script = Shared.stub().script()
      const note = noteFor(brain, script.marker, { continues: true })
      yield* brain.keepNotes([note])
      const stopped = yield* client.session["session.interrupt"]({ params: { sessionID: target }, query: {} }).pipe(
        Effect.result,
      )
      expect(stopped).toMatchObject(
        target === child ? { _tag: "Success" } : { _tag: "Failure", failure: { _tag: "ForbiddenError" } },
      )
      yield* brain.offer([note])
      yield* Effect.promise(() => script.called())
      yield* brain.driver.wait(brain.id)
    }
  }),
)

it.live("a note does not continue a turn after which the person sent a new message", () =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.make()
    yield* brain.start()
    const turn = SessionMessage.ID.create()
    yield* brain.chat.session["session.prompt"]({
      params: { sessionID: brain.id },
      payload: { id: turn, text: Shared.stub().script().marker, delivery: "steer" },
    })
    yield* brain.driver.wait(brain.id)
    const newer = Shared.stub().script()
    yield* brain.driver.prompt(brain.id, newer.marker)
    yield* brain.driver.wait(brain.id)
    const script = Shared.stub().script()
    const note = noteFor(brain, script.marker, { continues: true, turn })
    yield* brain.offer([note])
    yield* added(brain)
    yield* brain.driver.wait(brain.id)
    expect(script.calls).toHaveLength(0)
    expect(yield* places(brain, note)).toEqual({ inbox: 1, history: 0 })
  }),
)

it.live("the agent reads a note that the pull of a message brings before that message", () =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.make()
    yield* brain.start()
    const script = Shared.stub().script()
    const note = noteFor(brain, "The device was lost twice.", { continues: false })
    yield* brain.onPull(brain.keepNotes([note]))
    yield* brain.chat.session["session.prompt"]({
      params: { sessionID: brain.id },
      payload: { id: SessionMessage.ID.create(), text: script.marker, delivery: "steer" },
    })
    yield* brain.driver.wait(brain.id)
    const asked = JSON.stringify(script.calls.at(0)?.body.messages)
    expect(asked.indexOf("The device was lost twice.")).toBeGreaterThan(-1)
    expect(asked.indexOf("The device was lost twice.")).toBeLessThan(asked.indexOf(script.marker))
  }),
)

it.live("a laptop that is back starts a chat whose turn ended by itself, but not one that a person stopped last", () =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.make()
    yield* brain.start()
    const isBack = (text: string) => noteFor(brain, text, { continues: true, deviceName: "Studio" })
    const ended = Shared.stub().script()
    yield* brain.driver.prompt(brain.id, ended.marker)
    yield* brain.driver.wait(brain.id)
    const first = Shared.stub().script()
    yield* brain.offer([isBack(first.marker)])
    yield* Effect.promise(() => first.called())
    yield* brain.driver.wait(brain.id)
    const stopped = Shared.stub().script({ hold: true })
    yield* Effect.addFinalizer(() => Effect.sync(stopped.release))
    yield* brain.driver.prompt(brain.id, stopped.marker)
    yield* Effect.promise(() => stopped.called())
    yield* brain.chat.session["session.interrupt"]({ params: { sessionID: brain.id }, query: {} })
    yield* brain.driver.wait(brain.id)
    const second = Shared.stub().script()
    const note = isBack(second.marker)
    yield* brain.offer([note])
    yield* added(brain)
    yield* brain.driver.wait(brain.id)
    expect(second.calls).toHaveLength(0)
    expect(yield* places(brain, note)).toEqual({ inbox: 1, history: 0 })
  }),
)

it.live("a laptop that is back starts nothing when the person wrote again after the turn that needed it", () =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.make()
    yield* brain.start()
    const prompt = Effect.fnUntraced(function* () {
      yield* brain.driver.prompt(brain.id, Shared.stub().script().marker)
      yield* brain.driver.wait(brain.id)
      const sessionID = SessionID.make(brain.id)
      const messages = (yield* brain.opencode.message.list({ sessionID, order: "asc" })).data
      return SessionMessage.ID.make(messages.findLast((each) => each.type === "user")?.id ?? "")
    })
    const older = yield* prompt()
    const newer = yield* prompt()
    const late = Shared.stub().script()
    const note = noteFor(brain, late.marker, { continues: true, deviceName: "Studio", turn: older })
    yield* brain.offer([note])
    yield* added(brain)
    yield* brain.driver.wait(brain.id)
    expect(late.calls).toHaveLength(0)
    expect(yield* places(brain, note)).toEqual({ inbox: 1, history: 0 })
    const current = Shared.stub().script()
    yield* brain.offer([noteFor(brain, current.marker, { continues: true, deviceName: "Studio", turn: newer })])
    yield* Effect.promise(() => current.called())
    yield* brain.driver.wait(brain.id)
  }),
)

it.live("a stop while a chat waits for its laptop holds back the start, until a person writes again", () =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.make()
    yield* brain.start()
    const isBack = (text: string) => noteFor(brain, text, { continues: true, deviceName: "Studio" })
    const prompt = Effect.fnUntraced(function* () {
      const script = Shared.stub().script()
      yield* brain.driver.prompt(brain.id, script.marker)
      yield* brain.driver.wait(brain.id)
    })
    yield* prompt()
    yield* brain.chat.session["session.interrupt"]({ params: { sessionID: brain.id }, query: {} })
    const first = Shared.stub().script()
    const note = isBack(first.marker)
    yield* brain.offer([note])
    yield* added(brain)
    yield* brain.driver.wait(brain.id)
    expect(first.calls).toHaveLength(0)
    expect(yield* places(brain, note)).toEqual({ inbox: 1, history: 0 })
    yield* prompt()
    const second = Shared.stub().script()
    yield* brain.offer([isBack(second.marker)])
    yield* Effect.promise(() => second.called())
    yield* brain.driver.wait(brain.id)
  }),
)

it.live("a brain that is closing leaves a note for the next process, because a save would end the note", () =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.make()
    yield* brain.start()
    const note = noteFor(brain, "Check first.", { continues: true })
    yield* brain.keepNotes([note])
    yield* brain.fence.close("The brain is restarting.")
    yield* brain.chat.session["session.get"]({ params: { sessionID: brain.id } })
    expect(yield* places(brain, note)).toEqual({ inbox: 0, history: 0 })
    expect(yield* brain.waitingNotes).toEqual([note])
  }),
)

it.live("a chat that hangs while it loads for its note does not stop the check-up of the others", () =>
  Effect.gen(function* () {
    const loading = yield* Deferred.make<void>()
    const isHanging = yield* Ref.make(false)
    const brain = yield* BrainTest.make({
      restoring: Ref.get(isHanging).pipe(
        Effect.flatMap((hangs) =>
          hangs ? Deferred.succeed(loading, undefined).pipe(Effect.andThen(Effect.never)) : Effect.void,
        ),
      ),
    })
    yield* brain.start()
    const script = Shared.stub().script({ hold: true })
    yield* Effect.addFinalizer(() => Effect.sync(script.release))
    yield* brain.driver.prompt(brain.id, script.marker)
    yield* Effect.promise(() => script.called())
    yield* Ref.set(isHanging, true)
    yield* brain.offer([noteFor({ id: Session.ID.create() }, "Check first.", { continues: true })])
    yield* Deferred.await(loading)
    yield* brain.settings.save(yield* brain.settings.layers, [{ id: brain.id, archived: true, agent: null }])
    yield* brain.client.brain["brain.wake"]()
    yield* brain.opencode.session.active().pipe(
      Effect.repeat({
        until: (active) => Object.keys(active).length === 0,
        schedule: Schedule.spaced("10 millis"),
      }),
      Effect.timeout("3 seconds"),
    )
  }),
)
