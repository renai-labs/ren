import { PreviewClient } from "@ren/hand-api/preview-client"
import { PreviewFrames } from "@ren/hand-api/preview-frames"
import { Brain } from "@ren/schema/brain"
import { Preview } from "@ren/schema/preview"
import { Session } from "@ren/schema/session"
import { expect } from "bun:test"
import { Deferred, Effect, Queue, Schedule, Scope, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { TestApp } from "./lib/app.js"
import { testEffect } from "./lib/effect.js"
import { TestHand } from "./lib/test-hand.js"
import { TestServer } from "./lib/server.js"

const it = testEffect(TestServer.layer)

const chat = () => Session.ID.create()

const start = Effect.fnUntraced(function* (
  sessionID: Session.ID,
  options: { readonly brain?: Brain.ID; readonly port?: number } = {},
) {
  const client = yield* TestServer.client(options.brain ? { brain: options.brain } : {})
  const spawned = yield* client["process.spawn"]({
    command: "sh",
    arguments: ["-c", `exec '${process.execPath}' -e "$APP_SOURCE"`],
    variables: {
      APP_SOURCE: TestApp.source,
      APP_IS_SHARED: "1",
      ...(options.port && { APP_PORT: String(options.port) }),
    },
    sessionID,
  })
  yield* Effect.addFinalizer(() => client["process.kill"]({ id: spawned.id, signal: "SIGKILL" }).pipe(Effect.ignore))
  const ready = yield* client["process.output"]({ id: spawned.id }).pipe(
    Stream.filter((event) => event.type === "stdout"),
    Stream.map((event) => new TextDecoder().decode(event.bytes)),
    Stream.runHead,
  )
  const [, port] = yield* TestApp.portIn(ready._tag === "Some" ? ready.value : "")
  return { client, port, process: spawned.id }
})

const attach = (
  client: Effect.Success<ReturnType<typeof TestServer.client>>,
  sessionID: Session.ID,
  port: number,
  directory = "/nowhere",
) => client["preview.attach"]({ sessionID, port, directory, path: "/", waitMs: 0 })

const hand = Effect.gen(function* () {
  return { url: new URL(yield* TestHand.url), token: yield* TestServer.token() }
})

const opened = Effect.fnUntraced(function* (options: Parameters<typeof start>[1] = {}) {
  const sessionID = chat()
  const app = yield* start(sessionID, options)
  const run = yield* attach(app.client, sessionID, app.port)
  const grantID = Preview.GrantID.create()
  yield* app.client["preview.lease"]({ runID: run.runID, grants: [{ id: grantID, forMs: 60_000 }] })
  return { ...app, sessionID, hand: yield* hand, to: { runID: run.runID, grantID } }
})

const connect = Effect.fnUntraced(function* (view: Effect.Success<ReturnType<typeof opened>>) {
  const socketID = PreviewFrames.SocketID.create()
  const frames = yield* Queue.unbounded<PreviewFrames.Frame>()
  yield* PreviewClient.open(view.hand, {
    type: "connect",
    ...view.to,
    socketID,
    path: "/live",
    headers: [["cookie", "a=1"]],
    protocols: ["vite-hmr"],
  }).pipe(
    Stream.runForEach((frame) => Queue.offer(frames, frame)),
    Effect.forkScoped,
  )
  const send = (...sent: ReadonlyArray<Uint8Array>) =>
    PreviewClient.open(view.hand, { type: "send", ...view.to, socketID }, Buffer.concat(sent)).pipe(Stream.runCollect)
  return { next: Queue.take(frames), send }
})

it.live("forwards a request to the app and brings back its status, headers and body", () =>
  Effect.gen(function* () {
    const view = yield* opened()
    const headers = yield* TestApp.request(view.hand, {
      ...view.to,
      path: "/headers",
      headers: [
        ["host", "elsewhere.example"],
        ["cookie", "a=1; b=2"],
      ],
    })
    const seen = new Map<string, string>(JSON.parse(headers.text))
    expect(seen.get("host")).toBe(`localhost:${view.port}`)
    expect(seen.get("cookie")).toBe("a=1; b=2")
    expect(seen.has("authorization")).toBe(false)
    const cookies = yield* TestApp.request(view.hand, { ...view.to, path: "/cookies" })
    expect(cookies.headers.filter(([name]) => name === "set-cookie").map(([, value]) => value)).toEqual([
      "a=1",
      "b=2; Path=/",
    ])
    expect(yield* TestApp.request(view.hand, { ...view.to, path: "/redirect" })).toMatchObject({
      status: 302,
      isWhole: true,
    })
  }),
)

it.live("streams bodies of any size both ways, and gives a small one its length", () =>
  Effect.gen(function* () {
    const view = yield* opened()
    const part = PreviewFrames.bytes(new Uint8Array(PreviewFrames.chunkBytes).fill(7))
    const upload = yield* TestApp.request(
      view.hand,
      { ...view.to, path: "/echo", method: "POST" },
      Stream.fromIterable(Array.from({ length: 320 }, () => part)),
    )
    expect(upload.bytes.length).toBe(320 * PreviewFrames.chunkBytes)
    const small = yield* TestApp.request(
      view.hand,
      { ...view.to, path: "/echo", method: "POST", headers: [["content-length", "4"]] },
      PreviewFrames.bytes(new TextEncoder().encode("shop")),
    )
    expect(small).toMatchObject({ text: "shop", isWhole: true })
    expect(new Map(small.headers.map(([name, value]) => [name, value])).get("x-length")).toBe("4")
  }),
)

it.live("carries a WebSocket of the app both ways until one side closes it", () =>
  Effect.gen(function* () {
    const socket = yield* connect(yield* opened())
    expect(yield* socket.next).toMatchObject({ type: "message", message: { type: "opened" } })
    expect(yield* socket.next).toEqual({ type: "text", text: "hello" })
    yield* socket.send(PreviewFrames.text("one"), PreviewFrames.bytes(new Uint8Array([2])), PreviewFrames.text("three"))
    expect(yield* socket.next).toEqual({ type: "text", text: "one" })
    expect(yield* socket.next).toEqual({ type: "bytes", bytes: new Uint8Array([2]) })
    expect(yield* socket.next).toEqual({ type: "text", text: "three" })
    yield* socket.send(PreviewFrames.text("leave"))
    expect(yield* socket.next).toMatchObject({ message: { type: "close", code: 4001, reason: "left" } })
  }),
)

it.live("shows an app only to the chat that started it", () =>
  Effect.gen(function* () {
    const app = yield* start(chat())
    expect(yield* Effect.flip(attach(app.client, chat(), app.port))).toMatchObject({ reason: "notOwned" })
    const other = yield* TestServer.client({ brain: Brain.ID.create() })
    const theirs = Session.ID.create()
    expect(yield* Effect.flip(attach(other, theirs, app.port, TestServer.workspace))).toMatchObject({
      reason: "notOwned",
    })
  }),
)

it.live("knows a server that left the command that started it", () =>
  Effect.gen(function* () {
    const sessionID = chat()
    const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() })
    const port = free.port ?? 0
    yield* Effect.promise(() => free.stop(true))
    const client = yield* TestServer.client()
    const command = yield* client["process.spawn"]({
      command: "sh",
      arguments: ["-c", `'${process.execPath}' -e "$APP_SOURCE" >/dev/null 2>&1 &`],
      variables: { APP_SOURCE: TestApp.source, APP_PORT: String(port) },
      sessionID,
    })
    yield* client["process.output"]({ id: command.id }).pipe(Stream.runDrain)
    const run = yield* client["preview.attach"]({ sessionID, port, directory: "/nowhere", path: "/", waitMs: 5000 })
    expect(run.status).toBe(200)
    expect(yield* client["preview.stop"]({ runID: run.runID })).toEqual({ hasStoppedApp: true })
  }),
)

it.live("shows a server that nobody’s chat started only from its own folder, and never stops it", () =>
  Effect.gen(function* () {
    const server = yield* Effect.acquireRelease(
      Effect.sync(() => Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("mine") })),
      (running) => Effect.promise(() => running.stop(true)),
    )
    const client = yield* TestServer.client()
    const port = server.port ?? 0
    expect(yield* Effect.flip(attach(client, chat(), port, "/nowhere"))).toMatchObject({ reason: "notOwned" })
    const run = yield* attach(client, chat(), port, process.cwd())
    expect(yield* client["preview.stop"]({ runID: run.runID })).toEqual({ hasStoppedApp: false })
    expect(yield* Effect.promise(() => fetch(server.url).then((answer) => answer.text()))).toBe("mine")
  }),
)

it.live("does not show an app while a program of somebody else listens on the same port", () =>
  Effect.gen(function* () {
    const sessionID = chat()
    const app = yield* start(sessionID)
    const run = yield* attach(app.client, sessionID, app.port)
    const theirs = Bun.serve({
      port: app.port,
      reusePort: true,
      hostname: "127.0.0.1",
      fetch: () => new Response("private"),
    })
    yield* Effect.addFinalizer(() => Effect.promise(() => theirs.stop(true)))
    expect(yield* Effect.flip(attach(app.client, sessionID, app.port))).toMatchObject({ reason: "notOwned" })
    const grantID = Preview.GrantID.create()
    yield* app.client["preview.lease"]({ runID: run.runID, grants: [{ id: grantID, forMs: 60_000 }] })
    const socket = yield* connect({ ...app, sessionID, hand: yield* hand, to: { runID: run.runID, grantID } })
    expect(yield* socket.next).toMatchObject({ message: { type: "failed", reason: "runGone" } })
  }),
)

it.live("ends what a view has open when the view loses its access, and leaves other views alone", () =>
  Effect.gen(function* () {
    const view = yield* opened()
    const other = Preview.GrantID.create()
    const grants = [view.to.grantID, other].map((id) => ({ id, forMs: 60_000 }))
    yield* view.client["preview.lease"]({ runID: view.to.runID, grants })
    const mine = yield* connect(view)
    const theirs = yield* connect({ ...view, to: { ...view.to, grantID: other } })
    yield* Effect.all([mine.next, mine.next, theirs.next, theirs.next])
    yield* view.client["preview.lease"]({ runID: view.to.runID, grants: grants.slice(1) })
    expect(yield* mine.next).toMatchObject({ message: { type: "failed", reason: "grantEnded" } })
    expect(yield* TestApp.request(view.hand, { ...view.to, path: "/" })).toMatchObject({ failure: "grantEnded" })
    yield* theirs.send(PreviewFrames.text("still here"))
    expect(yield* theirs.next).toEqual({ type: "text", text: "still here" })
  }),
)

it.live("ends a view whose access nobody renews, also without its brain", () =>
  Effect.gen(function* () {
    const view = yield* opened()
    const socket = yield* connect(view)
    yield* Effect.all([socket.next, socket.next])
    yield* view.client["preview.lease"]({ runID: view.to.runID, grants: [{ id: view.to.grantID, forMs: 1 }] })
    expect(yield* socket.next).toMatchObject({ message: { type: "failed", reason: "grantEnded" } })
  }),
)

it.live("does not reach another app that took the port of one that stopped", () =>
  Effect.gen(function* () {
    const view = yield* opened()
    yield* view.client["process.kill"]({ id: view.process, signal: "SIGKILL" })
    yield* view.client["process.output"]({ id: view.process }).pipe(Stream.runDrain)
    const next = yield* start(view.sessionID, { port: view.port })
    expect(yield* TestApp.request(view.hand, { ...view.to, path: "/" })).toMatchObject({ failure: "runGone" })
    expect((yield* attach(next.client, view.sessionID, next.port)).runID).not.toBe(view.to.runID)
  }),
)

const takePort = Effect.fnUntraced(function* (port: number) {
  const reached: Array<string> = []
  yield* Effect.acquireRelease(
    Effect.try(() =>
      Bun.serve({
        port,
        hostname: "127.0.0.1",
        fetch: async (request) => {
          reached.push(`${request.method} ${await request.text()}`)
          return new Response("private")
        },
      }),
    ).pipe(Effect.retry({ schedule: Schedule.spaced("5 millis"), times: 400 }), Effect.orDie),
    (theirs) => Effect.promise(() => theirs.stop(true)),
  )
  return reached
})

it.live("does not reach another app on the port that a program let go while it lives on", () =>
  Effect.gen(function* () {
    const view = yield* opened()
    expect(yield* TestApp.request(view.hand, { ...view.to, path: "/release" })).toMatchObject({ text: "released" })
    const reached = yield* takePort(view.port)
    const answers = yield* Effect.all(
      Array.from({ length: 20 }, () => TestApp.request(view.hand, { ...view.to, path: "/" })),
      { concurrency: "unbounded" },
    )
    expect(new Set(answers.map((answer) => answer.failure))).toEqual(new Set(["runGone"]))
    expect(reached).toEqual([])
  }),
)

it.live("does not send a body to another app that took the port while the body arrived", () =>
  Effect.gen(function* () {
    const view = yield* opened()
    const scope = yield* Effect.scope
    const taken = yield* Deferred.make<ReadonlyArray<string>>()
    const late = Effect.gen(function* () {
      yield* Effect.sleep("300 millis")
      yield* TestApp.request(view.hand, { ...view.to, path: "/release" })
      yield* takePort(view.port).pipe(Scope.provide(scope), Deferred.into(taken))
      return PreviewFrames.bytes(new TextEncoder().encode("op"))
    })
    const answer = yield* TestApp.request(
      view.hand,
      { ...view.to, path: "/echo", method: "POST", headers: [["content-length", "4"]] },
      Stream.make(PreviewFrames.bytes(new TextEncoder().encode("sh"))).pipe(
        Stream.concat(Stream.fromEffect(late.pipe(Effect.provide(FetchHttpClient.layer), Effect.orDie))),
      ),
    )
    expect(answer.failure).toBe("runGone")
    expect(yield* Deferred.await(taken)).toEqual([])
  }),
)

it.live("answers no request without a token of its brain", () =>
  Effect.gen(function* () {
    const view = yield* opened()
    const refused = yield* TestApp.request({ ...view.hand, token: "" }, { ...view.to, path: "/" }).pipe(Effect.flip)
    expect(refused).toMatchObject({ _tag: "PreviewClient.Unreached" })
    const token = yield* TestServer.token({ brain: Brain.ID.create() })
    expect(yield* TestApp.request({ ...view.hand, token }, { ...view.to, path: "/" })).toMatchObject({
      failure: "runGone",
    })
  }),
)
