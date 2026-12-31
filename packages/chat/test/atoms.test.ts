import { expect, setDefaultTimeout, test } from "bun:test"
import { Shared } from "@ren/brain/testing"
import { BrainTest } from "@ren/brain/testing/brain"
import type { PreviewPlatform } from "@ren/schema/preview-platform"
import { SessionMessage } from "@ren/schema/session/message"
import { Shell } from "@ren/schema/shell"
import { readdirSync } from "node:fs"
import { DateTime, Effect, Layer, Option, Stream, Struct } from "effect"
import { FetchHttpClient } from "effect/http"
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity"
import { ChatAtoms } from "../src/atoms.js"
import { ChatState } from "../src/chat-state.js"
import { TimelineRow } from "../src/timeline-row.js"

setDefaultTimeout(60_000)

const stub = Shared.stub()

type Fetch = (path: string, request: Request | RequestInit) => Promise<Response>

const setupWith = (intercept?: (path: string, next: () => Promise<Response>) => Promise<Response>) =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.make()
    yield* brain.start()
    const chatFetch: Fetch = (path, request) => Promise.resolve(brain.chatFetch(path, request))
    const http = FetchHttpClient.layer.pipe(
      Layer.provide(
        Layer.succeed(
          FetchHttpClient.Fetch,
          Object.assign(
            (input: string | URL | Request, init?: RequestInit) => {
              const url = new URL(input instanceof Request ? input.url : String(input))
              const path = `${url.pathname}${url.search}`
              const next = () => chatFetch(path, input instanceof Request ? input : (init ?? {}))
              return intercept ? intercept(path, next) : next()
            },
            { preconnect: fetch.preconnect },
          ),
        ),
      ),
    )
    const atoms = ChatAtoms.make({
      runtime: Atom.runtime(http),
      access: () =>
        Effect.sync(() => ({
          status: "ready" as const,
          url: "http://brain",
          token: "a-client-token",
          expiresAt: DateTime.makeUnsafe(Date.now() + 3_600_000),
        })),
      liveInterval: "10 millis",
    })
    const registry = AtomRegistry.make()
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()))
    const until = <A>(atom: Atom.Atom<A>, predicate: (value: A) => boolean) =>
      AtomRegistry.toStream(registry, atom).pipe(
        Stream.filter(predicate),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
        Effect.timeoutOrElse({
          duration: "20 seconds",
          orElse: () => Effect.die(new Error("The atom never reached the expected value")),
        }),
      )
    return { brain, atoms, registry, until }
  })

const setup = setupWith()

test("the timeline atom of a session shows a prompt and its reply as rows", () =>
  Effect.gen(function* () {
    const made = yield* setup
    const brain = made.brain
    const timeline = made.atoms.timeline({ root: brain.id })
    yield* Effect.addFinalizer(() => Effect.sync(made.registry.mount(timeline)))
    yield* made.until(
      made.atoms.status(brain.id),
      (value) => AsyncResult.isSuccess(value) && value.value === "connected",
    )
    yield* made.atoms.run(made.registry, brain.id, (opened) =>
      opened.prompt({ text: stub.script({ reply: "rows for the UI" }).marker }),
    )
    const rows = yield* made.until(
      timeline,
      (value) =>
        AsyncResult.isSuccess(value) &&
        value.value.rows.some((row) => row._tag === "AssistantPart") &&
        !value.value.rows.some((row) => row._tag === "Thinking"),
    )
    expect(AsyncResult.isSuccess(rows) && rows.value.rows.map(TimelineRow.key)).toEqual([
      expect.stringMatching(/^user-message:/),
      expect.stringMatching(/^assistant-part:part:/),
    ])
  }).pipe(Effect.scoped, Effect.runPromise))

test("attention reports a session once something else opens it, and never opens it itself", () =>
  Effect.gen(function* () {
    const made = yield* setup
    const attention = made.atoms.attention
    const id = made.brain.id
    const reported = Effect.callback<string>((resume) => {
      const check = () => {
        const value = attention.read(id)
        if (value === undefined) return
        stop()
        resume(Effect.succeed(value))
      }
      const stop = attention.subscribe(check)
      check()
    })
    expect(attention.read(id)).toBeUndefined()
    expect(made.registry.getNodes().has(made.atoms.session(id))).toBe(false)
    const unmount = made.registry.mount(made.atoms.state(id))
    yield* Effect.addFinalizer(() => Effect.sync(unmount))
    expect(yield* reported).toBe("idle")
  }).pipe(Effect.scoped, Effect.runPromise))

test("a new chat's first prompt is in the timeline as soon as its session opens, before the session echoes it", () =>
  Effect.gen(function* () {
    const made = yield* setup
    const id = SessionMessage.ID.create()
    made.atoms.handoff(made.brain.id, { id, text: "Draft the quarterly report" })
    const state = made.atoms.state(made.brain.id)
    yield* Effect.addFinalizer(() => Effect.sync(made.registry.mount(state)))
    const opened = yield* made.until(state, AsyncResult.isSuccess)
    expect(
      AsyncResult.isSuccess(opened) &&
        ChatState.userMessages(opened.value, made.brain.id).map((message) => message.text),
    ).toEqual(["Draft the quarterly report"])
  }).pipe(Effect.scoped, Effect.runPromise))

test("what only the brain knows is asked while the event stream is open, and an older brain has no answer", () =>
  Effect.gen(function* () {
    const live = (path: string) => path.endsWith("/live")
    const older = { is: true }
    const made = yield* setupWith((path, next) =>
      live(path) && older.is ? Promise.resolve(new Response(null, { status: 404 })) : next(),
    )
    const atom = made.atoms.live(made.brain.id)
    yield* Effect.addFinalizer(() => Effect.sync(made.registry.mount(atom)))
    yield* made.until(
      made.atoms.status(made.brain.id),
      (value) => AsyncResult.isSuccess(value) && value.value === "connected",
    )
    const none = yield* made.until(atom, AsyncResult.isSuccess)
    expect(AsyncResult.isSuccess(none) && none.value).toBeUndefined()
    older.is = false
    const answered = yield* made.until(atom, (value) => AsyncResult.isSuccess(value) && value.value !== undefined)
    expect(AsyncResult.isSuccess(answered) && answered.value).toEqual({ unsavedSince: null, claude: null, files: [] })
  }).pipe(Effect.scoped, Effect.runPromise))

test("the file atom searches the session only once the mention has a query", () =>
  Effect.gen(function* () {
    const made = yield* setup
    yield* Effect.promise(() => Bun.write(`${made.brain.directory}/launch-plan.md`, "# Plan"))
    const empty = made.atoms.files({ root: made.brain.id, query: "" })
    const typed = made.atoms.files({ root: made.brain.id, query: "launch", type: "file" })
    yield* Effect.addFinalizer(() => Effect.sync(made.registry.mount(empty)))
    yield* Effect.addFinalizer(() => Effect.sync(made.registry.mount(typed)))
    const none = yield* made.until(empty, AsyncResult.isSuccess)
    expect(AsyncResult.isSuccess(none) && none.value).toEqual([])
    const found = yield* made.until(typed, AsyncResult.isSuccess)
    expect(AsyncResult.isSuccess(found) && found.value).toEqual([{ path: "launch-plan.md", type: "file" }])
  }).pipe(Effect.scoped, Effect.runPromise))

const withFolders = Effect.gen(function* () {
  const folder = { directory: "" }
  const made = yield* setupWith((path, next) => {
    if (!path.includes("/file/list")) return next()
    const requested = new URL(path, "http://brain").searchParams.get("path") ?? ""
    const entries = readdirSync(`${folder.directory}/${requested}`, { withFileTypes: true }).map((entry) => ({
      path: `${requested}${entry.name}`,
      type: entry.isDirectory() ? "directory" : "file",
    }))
    return Promise.resolve(Response.json({ entries, cursor: null, actions: [] }))
  })
  folder.directory = made.brain.directory
  return made
})

test("fileExists confirms a file in a folder, and a bare name only when exactly one file has it", () =>
  Effect.gen(function* () {
    const made = yield* withFolders
    const root = made.brain.id
    yield* Effect.promise(() =>
      Promise.all([
        Bun.write(`${made.brain.directory}/README.md`, "# Readme"),
        Bun.write(`${made.brain.directory}/src/app.tsx`, "export {}"),
        Bun.write(`${made.brain.directory}/src/only.ts`, "export {}"),
        Bun.write(`${made.brain.directory}/src/twin.ts`, "export {}"),
        Bun.write(`${made.brain.directory}/lib/twin.ts`, "export {}"),
      ]),
    )
    const check = (path: string) =>
      Effect.gen(function* () {
        const atom = made.atoms.fileExists({ root, path })
        yield* Effect.addFinalizer(() => Effect.sync(made.registry.mount(atom)))
        const settled = yield* made.until(atom, AsyncResult.isSuccess)
        return AsyncResult.isSuccess(settled) ? settled.value : "pending"
      })
    expect(yield* check("README.md")).toBe("README.md")
    expect(yield* check("src/app.tsx")).toBe("src/app.tsx")
    expect(yield* check("src/missing.ts")).toBeUndefined()
    expect(yield* check("only.ts")).toBe("src/only.ts")
    expect(yield* check("twin.ts")).toBeUndefined()
    expect(yield* check("missing.ts")).toBeUndefined()
  }).pipe(Effect.scoped, Effect.runPromise))

test("the child atom of a subagent session reads its transcript through the root session", () =>
  Effect.gen(function* () {
    const made = yield* setup
    const brain = made.brain
    yield* Effect.addFinalizer(() => Effect.sync(made.registry.mount(made.atoms.timeline({ root: brain.id }))))
    yield* made.until(
      made.atoms.status(brain.id),
      (value) => AsyncResult.isSuccess(value) && value.value === "connected",
    )
    const child = stub.script({ reply: "child rows" })
    yield* made.atoms.run(made.registry, brain.id, (opened) =>
      opened.prompt({
        text: stub.script({
          tool: { name: "subagent", input: { agent: "general", description: "Look", prompt: child.marker } },
        }).marker,
      }),
    )
    const spawned = yield* made.until(
      made.atoms.state(brain.id),
      (value) =>
        AsyncResult.isSuccess(value) && Object.values(value.value.info).some((info) => info.parentID === brain.id),
    )
    const childID = AsyncResult.isSuccess(spawned)
      ? Object.values(spawned.value.info).find((info) => info.parentID === brain.id)?.id
      : undefined
    if (!childID) return yield* Effect.die(new Error("No subagent session"))
    const view = made.atoms.child({ root: brain.id, sessionID: childID })
    yield* Effect.addFinalizer(() => Effect.sync(made.registry.mount(view)))
    const rows = yield* made.until(
      view,
      (value) => AsyncResult.isSuccess(value) && value.value.rows.some((row) => row._tag === "AssistantPart"),
    )
    expect(AsyncResult.isSuccess(rows) && rows.value.rows.map((row) => row._tag)).toContain("UserMessage")
  }).pipe(Effect.scoped, Effect.runPromise))

test("the shell output atom reads a shell's output through the root session", () =>
  Effect.gen(function* () {
    const made = yield* setup
    const brain = made.brain
    yield* Effect.addFinalizer(() => Effect.sync(made.registry.mount(made.atoms.state(brain.id))))
    yield* made.until(
      made.atoms.status(brain.id),
      (value) => AsyncResult.isSuccess(value) && value.value === "connected",
    )
    yield* brain.driver.shell(brain.id, "printf 'hello world'")
    const state = yield* made.until(
      made.atoms.state(brain.id),
      (value) =>
        AsyncResult.isSuccess(value) &&
        ChatState.messages(value.value, brain.id).some(
          (message) => message.type === "shell" && message.status !== "running",
        ),
    )
    const ran = AsyncResult.isSuccess(state)
      ? ChatState.messages(state.value, brain.id).find((message) => message.type === "shell")
      : undefined
    if (ran?.type !== "shell") return yield* Effect.die(new Error("No shell message"))
    const output = made.atoms.shellOutput({
      root: brain.id,
      sessionID: brain.id,
      shellID: Shell.ID.make(ran.shellID),
      running: false,
    })
    yield* Effect.addFinalizer(() => Effect.sync(made.registry.mount(output)))
    const read = yield* made.until(output, AsyncResult.isSuccess)
    expect(AsyncResult.isSuccess(read) && read.value).toBe("hello world")
  }).pipe(Effect.scoped, Effect.runPromise))

test("the models atom loads again once the connection is back when its first read failed", () =>
  Effect.gen(function* () {
    const streams: Array<ReadableStreamDefaultController<Uint8Array>> = []
    const network = { isDown: true }
    const made = yield* setupWith(async (path, next) => {
      if (path.startsWith("/chat/model") && network.isDown)
        return new Response("The brain is restarting", { status: 503 })
      const response = await next()
      const body = response.body
      if (!path.startsWith("/chat/event") || !body) return response
      const reader = body.getReader()
      return new Response(
        new ReadableStream<Uint8Array>({
          start: (controller) => {
            streams.push(controller)
          },
          pull: (controller) =>
            reader.read().then((chunk) => (chunk.done ? controller.close() : controller.enqueue(chunk.value))),
          cancel: () => reader.cancel(),
        }),
        { status: response.status, headers: response.headers },
      )
    })
    const id = made.brain.id
    const unmount = made.registry.mount(made.atoms.status(id))
    yield* Effect.addFinalizer(() => Effect.sync(unmount))
    const unmountModels = made.registry.mount(made.atoms.models(id))
    yield* Effect.addFinalizer(() => Effect.sync(unmountModels))
    yield* made.until(made.atoms.status(id), (value) => AsyncResult.isSuccess(value) && value.value === "connected")
    yield* made.until(made.atoms.models(id), AsyncResult.isFailure)
    network.isDown = false
    streams.at(-1)?.error(new Error("The network dropped"))
    yield* made.until(made.atoms.status(id), (value) => AsyncResult.isSuccess(value) && value.value === "reconnecting")
    const models = yield* made.until(made.atoms.models(id), AsyncResult.isSuccess)
    expect(AsyncResult.isSuccess(models) && models.value.length).toBeGreaterThan(0)
  }).pipe(Effect.scoped, Effect.runPromise))

test("an open chat reads the brain's model list again when the brain's models change, without a reconnect", () =>
  Effect.gen(function* () {
    let streams = 0
    const made = yield* setupWith(async (path, next) => {
      if (path.startsWith("/chat/event")) streams++
      return next()
    })
    const id = made.brain.id
    const unmount = made.registry.mount(made.atoms.status(id))
    yield* Effect.addFinalizer(() => Effect.sync(unmount))
    const unmountModels = made.registry.mount(made.atoms.models(id))
    yield* Effect.addFinalizer(() => Effect.sync(unmountModels))
    yield* made.until(made.atoms.status(id), (value) => AsyncResult.isSuccess(value) && value.value === "connected")
    const first = yield* made.until(made.atoms.models(id), AsyncResult.isSuccess)
    const ids = (value: typeof first) => (AsyncResult.isSuccess(value) ? value.value.map((model) => model.id) : [])
    expect(ids(first)).not.toContain("stub-new")
    const access = Shared.access()
    yield* made.brain.install({
      endpoints: access.endpoints.map((endpoint) =>
        Struct.evolve(endpoint, {
          models: (models) => [
            ...models,
            { id: "stub-new", type: "chat" as const, protocol: "openai-chat" as const, name: "Stub New" },
          ],
        }),
      ),
    })
    const after = yield* made.until(made.atoms.models(id), (value) => ids(value).includes("stub-new"))
    expect(ids(after)).toContain("stub-new")
    expect(streams).toBe(1)
  }).pipe(Effect.scoped, Effect.runPromise))

test("platforms are read again while a check runs, and a device that sleeps is not asked", () =>
  Effect.gen(function* () {
    const reads: { state: PreviewPlatform.State; count: number } = { state: "checking", count: 0 }
    const made = yield* setupWith((path, next) => {
      if (!path.endsWith("/preview-platform")) return next()
      reads.count += 1
      return Promise.resolve(Response.json([{ platform: "ios", state: reads.state, detail: null, missing: [] }]))
    })
    const root = made.brain.id
    const asleep = made.atoms.previewPlatforms({ root, device: undefined })
    yield* made.until(asleep, (result) => AsyncResult.isSuccess(result))
    expect(reads.count).toBe(0)
    const view = { root, device: "standard" }
    const platforms = made.atoms.previewPlatforms(view)
    made.registry.mount(made.atoms.previewPlatformPolling(view))
    const stateOf = (result: Atom.Type<typeof platforms>) =>
      AsyncResult.isSuccess(result) ? result.value.at(0)?.state : undefined
    yield* made.until(platforms, (result) => stateOf(result) === "checking")
    reads.state = "ready"
    yield* made.until(platforms, (result) => stateOf(result) === "ready")
    expect(reads.count).toBeGreaterThan(1)
  }).pipe(Effect.scoped, Effect.runPromise))

test("previews are read again every two seconds while one starts, and when a turn starts, a tool call ends and the turn ends", () =>
  Effect.gen(function* () {
    const reads: { state: "starting" | "live"; count: number } = { state: "starting", count: 0 }
    const made = yield* setupWith((path, next) => {
      if (!path.endsWith("/preview")) return next()
      reads.count += 1
      const preview = {
        id: "prv_checkout",
        sessionID: path.split("/").at(3),
        kind: "web",
        name: "Checkout",
        address: "localhost:3000",
        path: "/",
        state: reads.state,
        detail: null,
        runID: "run_1",
        viewers: 0,
        createdAtMs: 1,
        presentedAtMs: reads.count,
      }
      return Promise.resolve(Response.json([preview]))
    })
    const root = made.brain.id
    const previews = made.atoms.previews(root)
    made.registry.mount(made.atoms.previewPolling({ root, isSeen: false }))
    const first = (result: Atom.Type<typeof previews>) =>
      AsyncResult.isSuccess(result) ? result.value.at(0) : undefined
    yield* made.until(previews, (result) => first(result)?.state === "starting")
    reads.state = "live"
    yield* made.until(previews, (result) => first(result)?.state === "live")
    const settled = reads.count
    const script = stub.script({ tool: { name: "skill", input: { name: "missing" } } })
    yield* made.atoms.run(made.registry, root, (opened) => opened.prompt({ text: script.marker }))
    yield* made.until(previews, (result) => (first(result)?.presentedAtMs ?? 0) >= settled + 3)
  }).pipe(Effect.scoped, Effect.runPromise))
