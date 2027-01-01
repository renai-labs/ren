import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { Effect, ManagedRuntime, Predicate, Schedule } from "effect"
import type { Models } from "@ren/schema/models"
import { Session } from "@ren/schema/session"
import { Shared } from "./lib/shared.js"
import { StubModel } from "./lib/stub-model.js"
import { TestBrain } from "./lib/test-brain.js"

setDefaultTimeout(120_000)

const runtime = ManagedRuntime.make(Shared.layer)
let shared: Shared.Runtime
beforeAll(async () => {
  shared = await runtime.runPromise(Shared.Service)
}, 120_000)
afterAll(() => runtime.dispose())

const stub = Shared.stub()

const restart = async () => {
  await shared.kill()
  await shared.start()
}

const started = async (models?: Models.Access, target = shared) => {
  const opened = await TestBrain.make(target, models)
  await opened.start()
  return {
    ...opened,
    ended: () => opened.settled(60_000),
    outcome: async () => (await opened.opencode.session.get({ sessionID: opened.id })).outcome,
    answers: async () =>
      (await opened.messages()).flatMap((message) =>
        message.type === "assistant"
          ? message.content.flatMap((part) => (part.type === "text" ? [part.text] : []))
          : [],
      ),
  }
}

const hour = 60 * 60 * 1000
const managed = (value: string, expiresAtMs: number) => Shared.apiKey(value, expiresAtMs)

const configure = async (opened: Awaited<ReturnType<typeof started>>, apiKeys: Parameters<typeof Shared.access>[0]) => {
  const response = await opened.models(Shared.access(apiKeys))
  if (response.status !== 204) throw new Error(`models answered ${response.status}: ${await response.text()}`)
}

const brainStart = async (opened: Awaited<ReturnType<typeof started>>) => {
  const response = await opened.brain("/ren/sessions", { sessionId: opened.id, harness: "opencode" })
  if (response.status !== 200) throw new Error(`start answered ${response.status}: ${await response.text()}`)
}

const users = (call: StubModel.Call) =>
  call.body.messages
    .filter((message) => message.role === "user")
    .map((message) =>
      Predicate.isString(message.content) ? message.content.replace(/\n\n<sent_at [^>]*\/>$/u, "") : message.content,
    )

describe("crash recovery", () => {
  test("a chat archived while the brain is down stops before its next model call", async () => {
    const opened = await started()
    const script = stub.script({ hold: true })
    await opened.prompt(`archive ${script.marker}`)
    await script.called()
    await shared.kill()
    shared.ren.chats([{ id: Session.ID.make(opened.id), agent: null, archived: true }])
    script.set({ reply: "should not run" })
    await shared.start()
    await opened.ended()
    expect(await opened.outcome()).toBe("interrupted")
    expect(script.calls).toHaveLength(1)
  })

  test("a chat deleted while the brain is down never reaches the model again", async () => {
    const opened = await started()
    const script = stub.script({ hold: true })
    await opened.prompt(`delete ${script.marker}`)
    await script.called()
    await shared.kill()
    shared.ren.remove(Session.ID.make(opened.id))
    script.set({ reply: "should not run" })
    await shared.start()
    await opened.ended()
    await expect(opened.opencode.session.get({ sessionID: opened.id })).rejects.toMatchObject({
      _tag: "SessionNotFoundError",
    })
    expect(script.calls).toHaveLength(1)
  })

  test("killed after a prompt is queued behind a running turn: the turn resumes, then the queued prompt is answered, with no client request", async () => {
    const opened = await started()
    const first = stub.script({ hold: true, reply: "cut off" })
    const second = stub.script({ reply: "after the crash" })
    await opened.prompt(`first ${first.marker}`)
    await first.called()
    await opened.prompt(`second ${second.marker}`, { delivery: "queue" })
    first.set({ reply: "resumed" })
    await restart()
    expect(users(await first.called(2))).toEqual([`first ${first.marker}`, StubModel.restarted])
    expect(users(await second.called())).toEqual([
      `first ${first.marker}`,
      StubModel.restarted,
      `second ${second.marker}`,
    ])
    expect(await opened.ended()).toEqual(TestBrain.idle)
    expect(await opened.outcome()).toBe("succeeded")
    expect((await opened.messages()).filter((message) => message.type === "user")).toHaveLength(2)
    expect((await opened.answers()).slice(-2)).toEqual(["resumed", "after the crash"])
    expect([first.calls.length, second.calls.length]).toEqual([2, 1])
    first.release()
  })

  test("killed mid-stream, and again once the alarm reopens OpenCode: the turn resumes with the restart message and finishes with no client request", async () => {
    const opened = await started()
    const script = stub.script({ hold: true, reply: "cut off" })
    await opened.prompt(`hold ${script.marker}`)
    await script.called()
    await restart()
    await opened.until((state) => state.isOpen, 60_000)
    await shared.kill()
    const calls = script.calls.length
    script.set({ reply: "resumed" })
    await shared.start()
    expect(calls).toBe(1)
    expect((await script.called(2)).text).toBe(StubModel.restarted)
    expect(await opened.ended()).toEqual(TestBrain.idle)
    expect(await opened.outcome()).toBe("succeeded")
    expect(TestBrain.kinds(await opened.messages()).slice(-3)).toEqual(["synthetic", "assistant", "idle:succeeded"])
    expect((await opened.answers()).at(-1)).toBe("resumed")
    expect(script.calls).toHaveLength(2)
  })

  test("killed with nothing running: the brain restarts with no alarm and makes no model call", async () => {
    const opened = await started()
    await opened.prompt(`once ${stub.script({ reply: "done" }).marker}`)
    await opened.opencode.experimental.session.wait({ sessionID: opened.id })
    await opened.ended()
    const calls = stub.calls.length
    await restart()
    expect(await opened.settled()).toEqual(TestBrain.idle)
    expect(stub.calls).toHaveLength(calls)
  })

  test("killed right after send is accepted: the turn runs with no client request", async () => {
    const opened = await started()
    await configure(opened, undefined)
    expect((await opened.brain("/ren/sessions", { sessionId: opened.id, harness: "opencode" })).status).toBe(200)
    const script = stub.script({ hold: true, reply: "cut off" })
    const messageId = `msg_${crypto.randomUUID().replaceAll("-", "")}`
    const sent = await opened.brain(`/ren/sessions/${opened.id}/messages`, {
      messageId,
      prompt: { text: `send ${script.marker}` },
      sender: { userId: "user_1" },
    })
    await shared.kill()
    expect(sent.status).toBe(200)
    const before = script.calls.length
    script.set({ reply: "after the crash" })
    await shared.start()
    await script.called(before + 1)
    expect(await opened.ended()).toEqual(TestBrain.idle)
    expect(await opened.outcome()).toBe("succeeded")
    expect((await opened.messages()).filter((message) => message.id === messageId)).toHaveLength(1)
    expect((await opened.answers()).at(-1)).toBe("after the crash")
    script.release()
  })

  test("killed after a newer key is configured during a turn: the resumed model call carries the newer key", () =>
    runtime.runPromise(
      Effect.acquireUseRelease(
        Effect.promise(() => Shared.make()),
        (target) =>
          Effect.promise(async () => {
            const opened = await started(Shared.access({ stub: managed("sk-older", Date.now() + hour) }), target)
            await brainStart(opened)
            const script = stub.script({ hold: true, reply: "cut off" })
            const sent = await opened.brain(`/ren/sessions/${opened.id}/messages`, {
              messageId: `msg_${crypto.randomUUID().replaceAll("-", "")}`,
              prompt: { text: `send ${script.marker}` },
              sender: { userId: "user_1" },
            })
            expect(sent.status).toBe(200)
            await script.called()
            await configure(opened, { stub: managed("sk-newer", Date.now() + 2 * hour) })
            script.set({ reply: "resumed" })
            await target.kill()
            await target.start()
            expect(await script.called(2)).toMatchObject({
              text: StubModel.restarted,
              authorization: "Bearer sk-newer",
            })
            expect(await opened.ended()).toEqual(TestBrain.idle)
            expect(await opened.outcome()).toBe("succeeded")
          }),
        (target) => Effect.promise(() => target.dispose()),
      ),
    ))

  test("killed again and again: the turn is continued 10 times, then it ends with an error, and the next message works", async () => {
    const opened = await started()
    const script = stub.script({ hold: true })
    await opened.prompt(`hold ${script.marker}`)
    await script.called()
    for (const tries of Array.from({ length: 10 }, (_, index) => index + 1)) {
      await restart()
      await script.called(tries + 1)
    }
    await restart()
    expect(await opened.ended()).toEqual(TestBrain.idle)
    expect(script.calls).toHaveLength(11)
    expect(await opened.outcome()).toBe("failed")
    expect(TestBrain.kinds(await opened.messages()).slice(-2)).toEqual(["synthetic", "idle:failed"])
    const next = stub.script({ reply: "next" })
    await opened.prompt(`Continue. ${next.marker}`)
    await next.called()
    script.release()
  }, 400_000)

  test("killed while a question waits: the question is there again, no model call is made, and the answer continues the turn", async () => {
    const opened = await started()
    const script = stub.script({
      tool: {
        name: "question",
        input: { questions: [{ question: "Which one?", header: "Pick", options: [{ label: "A", description: "a" }] }] },
      },
    })
    const asked = () =>
      Effect.promise(() => opened.opencode.session.form.list({ sessionID: opened.id })).pipe(
        Effect.map((forms) => forms.at(0)?.id ?? ""),
        Effect.repeat({ until: Boolean, schedule: Schedule.spaced("25 millis") }),
        Effect.runPromise,
      )
    await opened.prompt(`ask ${script.marker}`)
    await asked()
    await restart()
    const formID = await asked()
    expect(script.calls).toHaveLength(1)
    script.set({ reply: "thanks" })
    await opened.opencode.session.form.reply({ sessionID: opened.id, formID, answer: { q0: "A" } })
    await stub.waitFor((call) => {
      const messages = JSON.stringify(call.body.messages)
      return messages.includes(script.marker) && messages.includes("User has answered your questions")
    })
    expect(await opened.ended()).toEqual(TestBrain.idle)
    expect(await opened.outcome()).toBe("succeeded")
  })

  test("asked to move twice: both answers name the chat whose turn it cut off, and other calls wait", async () => {
    const opened = await started()
    const script = stub.script({ hold: true, reply: "too late" })
    await opened.prompt(`move ${script.marker}`)
    await script.called()
    const stop = async () => (await opened.brain("/ren/stop?reason=move", {})).json()
    expect(await stop()).toMatchObject({ interrupted: [opened.id] })
    expect(await stop()).toMatchObject({ interrupted: [opened.id] })
    const send = {
      messageId: Session.MessageID.create(),
      prompt: { text: "too late" },
      delivery: "steer",
      sender: { userId: "user_1" },
    }
    expect((await opened.brain(`/ren/sessions/${opened.id}/messages`, send)).status).toBe(503)
    script.release()
    await restart()
  })
})
