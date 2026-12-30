import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { Effect, ManagedRuntime, Predicate } from "effect"
import type { Models } from "@ren/schema/models"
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
})
