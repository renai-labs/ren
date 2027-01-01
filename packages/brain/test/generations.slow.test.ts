import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test"
import { brainTokenHeader } from "@ren/brain-api/brain-api"
import { Brain } from "@ren/schema/brain"
import { Session } from "@ren/schema/session"
import { Schema } from "effect"
import { FakeRen } from "./lib/ren.js"
import { Shared } from "./lib/shared.js"
import { StubModel } from "./lib/stub-model.js"
import { TestToken } from "./lib/token.js"

setDefaultTimeout(60_000)

const Chats = Schema.Struct({ data: Schema.Array(Schema.Struct({ id: Schema.String })) })
const State = Schema.Struct({ generation: Schema.Int })

const stub = Shared.stub()
let shared: Shared.Runtime
beforeAll(async () => {
  shared = await Shared.make({ worker: "src/durable-object/worker.ts" })
}, 120_000)
beforeEach(() => shared.ren.retire(1))
afterAll(() => shared.dispose())

const open = () => {
  const brain = Brain.ID.create()
  const id = Session.ID.create()
  const as = async (generation: number, path: string, body?: unknown) =>
    fetch(`${shared.url}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: TestToken.basic(
          await TestToken.sign({ scope: "server", brain, gen: generation, exp: TestToken.exp() }),
        ),
        [brainTokenHeader]: await FakeRen.brainToken(brain, 7200, { generation }),
        "content-type": "application/json",
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    })
  return {
    id,
    brain,
    as,
    asClient: async (generation: number, path: string, body?: unknown) =>
      fetch(`${shared.url}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          authorization: TestToken.basic(
            await TestToken.sign({
              scope: "client",
              brain,
              gen: generation,
              sid: id,
              sub: "user_1",
              exp: TestToken.exp(),
            }),
          ),
          "content-type": "application/json",
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      }),
    chats: async (generation: number) => {
      const response = await as(generation, "/api/session")
      return Schema.decodeUnknownSync(Chats)(await response.json()).data
    },
    generation: async (generation: number) => {
      const response = await as(generation, "/ren/state")
      return [response.status, Schema.decodeUnknownSync(State)(await response.json()).generation]
    },
    start: async (generation: number, script: StubModel.Script) => {
      const response = await as(generation, "/ren/sessions", {
        sessionId: id,
        harness: "opencode",
        interactive: true,
        initialMessage: {
          messageId: Session.MessageID.create(),
          prompt: { text: `${script.marker} go` },
          sender: { userId: "user_1" },
        },
      })
      expect([response.status, await response.text()]).toEqual([200, expect.any(String)])
      await script.called()
    },
  }
}

test("a newer generation ends the turn of the old one, deletes its chats, and keeps nothing that the old turn still writes", async () => {
  const brain = open()
  const script = stub.script({ hold: true, reply: "too late" })
  await brain.start(1, script)
  expect(await brain.chats(1)).toHaveLength(1)

  shared.ren.retire(2)
  expect(await brain.generation(2)).toEqual([200, 2])
  script.release()
  expect(await brain.chats(2)).toEqual([])
  expect((await brain.as(1, "/ren/state")).status).toBe(403)
  expect((await brain.asClient(1, "/chat/status")).status).toBe(403)
  expect((await brain.asClient(2, "/chat/status")).status).toBe(200)
  await brain.start(2, stub.script())
  expect(await brain.chats(2)).toHaveLength(1)
})

test("only Ren raises the generation: a person's token of a newer one is refused and deletes nothing", async () => {
  const brain = open()
  await brain.start(1, stub.script())
  expect((await brain.asClient(2, "/chat/status")).status).toBe(403)
  expect(await brain.chats(1)).toHaveLength(1)
})

test("an erase deletes the chats once: a second one, also a late one with an old token, leaves the new generation alone", async () => {
  const brain = open()
  await brain.start(1, stub.script())
  expect((await brain.asClient(1, "/ren/erase", { nextGeneration: 2 })).status).toBe(403)
  expect((await brain.as(1, "/ren/erase", { nextGeneration: 2 })).status).toBe(204)
  expect((await brain.as(1, "/ren/state")).status).toBe(403)

  shared.ren.retire(2)
  await brain.start(2, stub.script())
  expect((await brain.as(1, "/ren/erase", { nextGeneration: 2 })).status).toBe(204)
  expect(await brain.chats(2)).toHaveLength(1)
})

test("the generation survives a restart of the object", async () => {
  const brain = open()
  expect(await brain.generation(3)).toEqual([200, 3])
  await shared.kill()
  await shared.start()
  expect((await brain.as(2, "/ren/state")).status).toBe(403)
  expect(await brain.generation(3)).toEqual([200, 3])
})

test("a move names the chat whose turn it cut off, also when Ren asks again after the object restarted", async () => {
  const brain = open()
  const script = stub.script({ hold: true, reply: "too late" })
  await brain.start(1, script)
  const stop = async () => (await brain.as(1, "/ren/stop?reason=move", {})).json()
  expect(await stop()).toMatchObject({ interrupted: [brain.id] })
  await shared.kill()
  await shared.start()
  expect(await stop()).toMatchObject({ interrupted: [brain.id] })
  script.release()
})

test("a brain that cannot save takes no work during a move, and goes on with its turn when Ren gives the move up", async () => {
  const brain = open()
  const script = stub.script({ hold: true, reply: "too late" })
  await brain.start(1, script)
  shared.ren.refuseUploads(true)
  shared.ren.stopping(true)
  try {
    const stopped = await brain.as(1, "/ren/stop?reason=move", {})
    expect(await stopped.json()).toMatchObject({ drained: false, interrupted: [brain.id] })
    script.set({ reply: "finished here" })
    const send = (text: string) =>
      brain.as(1, `/ren/sessions/${brain.id}/messages`, {
        messageId: Session.MessageID.create(),
        prompt: { text },
        delivery: "steer",
        sender: { userId: "user_1" },
      })
    await brain.as(1, "/ren/pull", {})
    await shared.ren.reached(brain.brain, 2)
    expect((await send("too early")).status).toBe(503)
    expect(script.calls).toHaveLength(1)

    shared.ren.stopping(false)
    await brain.as(1, "/ren/pull", {})
    await script.called(2)
    const next = stub.script()
    expect((await send(next.marker)).status).toBe(200)
    await next.called()
  } finally {
    shared.ren.refuseUploads(false)
    shared.ren.stopping(undefined)
  }
})
