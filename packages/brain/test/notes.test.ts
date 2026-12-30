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
  options: { readonly continues: boolean },
): PullNote => ({
  sessionId: chat.id,
  id: SessionMessage.ID.create(),
  text,
  description: "Ren replaced the device",
  note: { type: "brainReplaced", stoppedSubagents: [], isFilesLost: true },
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

it.live("a person who stops the chat before its note arrives stops the turn that the note would start", () =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.make()
    yield* brain.start()
    const script = Shared.stub().script()
    const note = noteFor(brain, script.marker, { continues: true })
    yield* brain.keepNotes([note])
    yield* brain.chat.session["session.interrupt"]({ params: { sessionID: brain.id }, query: {} })
    yield* brain.offer([note])
    yield* added(brain)
    yield* brain.driver.wait(brain.id)
    expect(script.calls).toHaveLength(0)
    expect(yield* places(brain, note)).toEqual({ inbox: 1, history: 0 })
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
