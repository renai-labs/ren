import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { Effect, ManagedRuntime, Schedule, Schema } from "effect"
import { Session } from "@ren/schema/session"
import type { Sync } from "@ren/schema/sync"
import { FakeRen } from "./lib/ren.js"
import { Shared } from "./lib/shared.js"
import { TestBrain } from "./lib/test-brain.js"
import { TestToken } from "./lib/token.js"

setDefaultTimeout(30_000)

const runtime = ManagedRuntime.make(Shared.layer)
let shared: Shared.Runtime
beforeAll(async () => {
  shared = await runtime.runPromise(Shared.Service)
}, 120_000)
afterAll(() => runtime.dispose())
const stub = Shared.stub()
const idle = TestBrain.idle
const brain = () => TestBrain.make(shared)

describe("brain contract", () => {
  test("answers 401 without a token, to a malformed token and to a brain token, with OpenCode's body", async () => {
    const opened = await brain()
    const headers = [
      {},
      { authorization: TestToken.basic("not-a-token") },
      { authorization: TestToken.basic(await FakeRen.brainToken(opened.brainId)) },
    ]
    const responses = await Promise.all(
      headers.map((header) =>
        fetch(`${shared.url}/api/session`, { headers: header }).then(async (response) => ({
          status: response.status,
          type: response.headers.get("content-type"),
          body: await response.json(),
        })),
      ),
    )
    expect(responses).toEqual(
      headers.map(() => ({
        status: 401,
        type: expect.stringContaining("application/json"),
        body: { _tag: "UnauthorizedError", message: "Authentication required" },
      })),
    )
    expect(await opened.settled()).toEqual(idle)
  })

  test("client tokens reach only the Chat API, with CORS; Ren tokens reach every path", async () => {
    const opened = await brain()
    const client = TestToken.basic(opened.client)
    const paths = [
      "/ren",
      "/ren/state",
      "/ren/unknown/deeper",
      `/ren/sessions/${opened.id}/messages`,
      "/ren/models",
      "/api/session",
      "/api/event",
      "/api/credential",
      "/api/integration/stub/connect/key",
    ]
    expect(await Promise.all(paths.map(async (path) => (await opened.request(path, {}, client)).status))).toEqual(
      paths.map(() => 403),
    )
    expect(await opened.settled()).toEqual(idle)
    const preflight = await fetch(`${shared.url}/chat/status`, { method: "OPTIONS" })
    expect([preflight.status, preflight.headers.get("access-control-allow-headers")]).toEqual([
      204,
      "authorization, content-type",
    ])
    const status = await opened.request("/chat/status", {}, client)
    expect([status.status, status.headers.get("access-control-allow-origin"), await status.json()]).toEqual([
      200,
      "*",
      {},
    ])
    const server = await Promise.all(
      ["/ren/state", "/api/credential", "/chat/status"].map(async (path) => (await opened.request(path)).status),
    )
    expect([...server, (await opened.brain("/ren/unknown/deeper", {})).status]).toEqual([200, 200, 200, 404])
  })

  test("the worker bounds request bodies even without Content-Length", async () => {
    const opened = await brain()
    const state = { chunks: 0 }
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (state.chunks++ > Session.maxBodyBytes / 1_000_000) return controller.close()
        controller.enqueue(new Uint8Array(1_000_000))
      },
    })
    const streamed = await fetch(`${shared.url}/ren/sessions`, {
      method: "POST",
      headers: { authorization: opened.server },
      body,
    })
    expect({ status: streamed.status, body: await streamed.text() }).toEqual({ status: 413, body: "" })
    const declared = await opened.brain("/ren/sessions", { text: "a".repeat(Session.maxBodyBytes) })
    expect({ status: declared.status, body: await declared.text() }, await shared.logs()).toEqual({
      status: 413,
      body: "",
    })
    expect(await opened.settled()).toEqual(idle)
  })

  test("the deployed Brain API creates, sends and reports the same host under server authorization", async () => {
    const opened = await brain()
    expect((await opened.models()).status).toBe(204)
    const initial = stub.script()
    const startedResponse = await opened.brain("/ren/sessions", {
      sessionId: opened.id,
      harness: "opencode",
      interactive: false,
      initialMessage: {
        messageId: Session.MessageID.create(),
        prompt: { text: `initial ${initial.marker}` },
        sender: { userId: "user_1" },
      },
    })
    expect([startedResponse.status, await startedResponse.text()]).toEqual([200, expect.any(String)])
    await opened.opencode.experimental.session.wait({ sessionID: opened.id })
    expect(initial.calls).toHaveLength(1)
    const script = stub.script()
    const messageId = Session.MessageID.create()
    const sent = await opened.brain(`/ren/sessions/${opened.id}/messages`, {
      messageId,
      prompt: { text: `hello ${script.marker}` },
      sender: { userId: "user_1" },
    })
    expect(await sent.json()).toEqual({ messageId })
    await opened.opencode.experimental.session.wait({ sessionID: opened.id })
    expect(script.calls).toHaveLength(1)
    expect(await opened.opencode.session.get({ sessionID: opened.id })).toMatchObject({ outcome: "succeeded" })
  })

  test.skipIf(Shared.kind() === "bun")(
    "two brain ids reach two separate brains: a session created in one is not in the other",
    async () => {
      const first = await brain()
      const second = await brain()
      await first.start()
      expect((await second.opencode.session.list()).data).toEqual([])
      await expect(second.opencode.session.get({ sessionID: first.id })).rejects.toMatchObject({
        _tag: "SessionNotFoundError",
      })
      expect((await first.opencode.session.list()).data.map((session) => session.id)).toEqual([first.id])
    },
  )

  test("forwards the method, path, query and body of any route, and passes OpenCode's status codes and bodies through", async () => {
    const opened = await brain()
    await opened.start()
    await opened.opencode.session.create({ id: `${opened.id}_second` })
    const renamed = await opened.request(`/api/session/${opened.id}`, {
      method: "PATCH",
      body: JSON.stringify({ title: "Renamed" }),
    })
    expect(renamed.status).toBeLessThan(300)
    expect(await opened.opencode.session.get({ sessionID: opened.id })).toMatchObject({ title: "Renamed" })
    const page = async (limit: number) =>
      Schema.decodeUnknownSync(Schema.Struct({ data: Schema.Array(Schema.Struct({ id: Schema.String })) }))(
        await (await opened.request(`/api/session?limit=${limit}`)).json(),
      ).data.map((session) => session.id)
    const ours = async () => (await page(1000)).filter((id) => id.startsWith(opened.id)).length
    expect([(await page(1)).length, await ours()]).toEqual([1, 2])
    expect((await opened.request(`/api/session/${opened.id}_second`, { method: "DELETE" })).status).toBeLessThan(300)
    expect(await ours()).toBe(1)
    const missing = await opened.request("/api/session/ses_missing")
    expect(missing.status).toBe(404)
    expect(missing.headers.get("content-type")).toContain("application/json")
    expect(await missing.json()).toMatchObject({ _tag: "SessionNotFoundError" })
    const invalid = await opened.request("/api/session", { method: "POST", body: JSON.stringify({ id: 5 }) })
    expect(invalid.status).toBe(400)
  })

  test("a finished turn and a later rename are saved to Ren with no further request", async () => {
    const opened = await brain()
    await opened.start()
    await opened.prompt(`save ${stub.script().marker}`)
    await opened.opencode.experimental.session.wait({ sessionID: opened.id })
    const saved = (isSaved: (row: Sync.OpenCodeSessionRow) => boolean) =>
      Effect.sync(() => shared.ren.synced(Session.ID.make(opened.id))).pipe(
        Effect.repeat({
          until: (found) => Boolean(found && isSaved(found.row)),
          schedule: Schedule.spaced("25 millis"),
        }),
        Effect.runPromise,
      )
    expect((await saved((row) => row.idle_outcome === "succeeded"))?.row.time_suspended).toBeNull()
    await opened.opencode.session.update({ sessionID: opened.id, title: "Renamed later" })
    expect((await saved((row) => row.title === "Renamed later"))?.row.title).toBe("Renamed later")
  })

  test("streams a session's events to a client token as they happen", async () => {
    const opened = await brain()
    const controller = new AbortController()
    const response = await fetch(`${shared.url}/chat/event`, {
      headers: { authorization: TestToken.basic(opened.client) },
      signal: controller.signal,
    })
    const frames = response.body?.pipeThrough(new TextDecoderStream()).getReader()
    if (!frames) throw new Error("the event stream has no body")
    const read = async (text = ""): Promise<string> => {
      const next = await frames.read()
      if (next.done) throw new Error("the event stream ended")
      return text.includes("session.execution.succeeded") ? text : read(text + next.value)
    }
    const text = read()
    await opened.start()
    await opened.prompt(stub.script({ reply: "streamed" }).marker)
    expect(await text).toContain('"type":"session.text.ended"')
    controller.abort()
  })

  test("an open event stream holds the harness until the client disconnects", async () => {
    const opened = await brain()
    const stream = await opened.stream()
    expect(await opened.state()).toMatchObject({ isOpen: true, holders: idle.holders + 1 })
    stream.close()
    expect((await opened.until((state) => state.holders === idle.holders, 45_000)).holders).toBe(idle.holders)
  }, 60_000)

  test.skipIf(Shared.kind() === "bun")(
    "the idle alarm closes the harness with no alarm left, sync is drained, and a request after it sees the same sessions and messages",
    async () => {
      const opened = await brain()
      await opened.start()
      await opened.prompt(`remember ${stub.script().marker}`)
      await opened.opencode.experimental.session.wait({ sessionID: opened.id })
      const messages = await opened.messages()
      expect(await opened.until((state) => Bun.deepEquals(state, idle))).toEqual(idle)
      expect(await (await opened.brain("/ren/sync", {})).json()).toEqual({ drained: true })
      expect(await opened.settled()).toEqual(idle)
      expect(await opened.messages()).toEqual(messages)
      expect((await opened.opencode.session.list()).data.map((session) => session.id)).toEqual([opened.id])
      expect((await opened.state()).isOpen).toBe(true)
    },
  )
})
