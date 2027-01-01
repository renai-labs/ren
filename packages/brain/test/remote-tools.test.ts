import { expect, test } from "bun:test"
import { TestAccess } from "./lib/access.js"
import { OpenCode, SessionMessage } from "@opencode/client/effect"
import { SessionID } from "@opencode/schema/session-id"
import { Tool } from "@opencode/schema/tool"
import { createEmbeddedRoutes } from "@opencode/server/routes"
import { HandConnections } from "../src/hand/connections.js"
import { HandAccess } from "../src/hand/access.js"
import { HandError } from "../src/hand/error.js"
import { TestHand, Processes, Relay, testEffect } from "@ren/executor/testing"
import { RelayFrames } from "@ren/hand-api/relay-frames"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import { SessionInfo } from "@ren/schema/session/info"
import { Shell } from "@ren/schema/shell"
import {
  Context,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Ref,
  Schedule,
  Schema,
  Scope,
  Stream,
} from "effect"
import { FetchHttpClient, HttpServer } from "effect/http"
import { mkdir, mkdtemp, realpath, rm, stat, utimes } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { Env } from "../src/env.js"
import type { Harness } from "../src/harness/harness.js"
import { OpenCodeHarness } from "../src/harness/opencode/harness.js"
import { RenPlugin } from "../src/harness/opencode/plugin.js"
import { OpenCodeServer } from "../src/harness/opencode/server.js"
import { RenWorkspaceDriver } from "../src/harness/opencode/workspace-driver.js"
import { FrozenMachine } from "./lib/frozen-machine.js"
import { McpPeer } from "./lib/mcp.js"
import { Pid } from "./lib/pid.js"
import { ModelsTest } from "./lib/models.js"
import { TestSettings } from "./lib/settings.js"
import { Shared } from "./lib/shared.js"
import { ChatSettings } from "../src/chat-settings.js"
import type { Settings } from "@ren/schema/settings"
import type { StubModel } from "./lib/stub-model.js"

const machineId = Machine.ID.create()
const workspace = await realpath(await mkdtemp(join(tmpdir(), "ren-hand-")))
const local = await realpath(await mkdtemp(join(tmpdir(), "ren-local-")))
const stub = Shared.stub()
const fileTools = ["read", "write", "edit", "glob", "grep", "shell"]

const served = TestHand.layer({ machineId, workspace })

const it = testEffect(served)

const live = <A, E>(body: Effect.Effect<A, E, Layer.Success<typeof served> | Scope.Scope>) =>
  body.pipe(Effect.scoped, Effect.provide(served), Effect.runPromise)

const folder = (sessionId: Session.ID) => join(workspace, sessionId)

const accessTo = (url: string, sessionId: Session.ID) =>
  TestHand.access({ url, machineId, brain: Brain.ofSession(sessionId), directory: folder(sessionId) })

// oxlint-disable-next-line ren/no-comments -- A hand on another machine: its executor keeps each path under handRoot, so the brain finds none of the chat's files on its own disk.
const handRoot = await realpath(await mkdtemp(join(tmpdir(), "ren-hand-")))
const hand = testEffect(TestHand.layer({ machineId, workspace: handRoot, executor: TestHand.rooted(handRoot) }))
const handWorkspace = `/ren-hand-${crypto.randomUUID()}`
const handFolder = (sessionId: Session.ID) => join(handWorkspace, sessionId)
const onHand = (path: string) => join(handRoot, path)

const open = Effect.fnUntraced(function* (
  beforeOpen: Effect.Effect<void> = Effect.void,
  options: {
    readonly database?: string
    readonly confinement?: RenPlugin.ConfinementOf
    readonly settings?: { readonly sessionId: Session.ID; readonly organization: Partial<Settings.Info> }
  } = {},
) {
  const context = yield* Layer.build(TestAccess.memory(new Map()))
  const memory = Context.get(context, TestAccess.Memory)
  const opens = yield* Ref.make(0)
  const counted = Layer.succeed(
    HandAccess.Service,
    HandAccess.Service.of({
      ...TestAccess.withoutCheckpoints,
      renew: () => Effect.void,
      open: (sessionId, options) =>
        Ref.update(opens, (count) => count + 1).pipe(
          Effect.andThen(beforeOpen),
          Effect.andThen(Context.get(context, HandAccess.Service).open(sessionId, options)),
        ),
    }),
  )
  const hands = Context.get(
    yield* Layer.build(HandConnections.layer.pipe(Layer.provide(counted), Layer.provide(FetchHttpClient.layer))),
    HandConnections.Service,
  )
  const vars = Schema.decodeUnknownSync(Env.Vars)(Shared.vars(stub.url))
  const endpoints = Shared.access(undefined, stub.url).endpoints
  const settings = Context.get(
    yield* Layer.build(ChatSettings.layer.pipe(Layer.provide(ModelsTest.storage()))),
    ChatSettings.Service,
  )
  if (options.settings)
    yield* settings.save(TestSettings.layers({ organization: options.settings.organization }), [
      { id: options.settings.sessionId, agent: null, archived: false },
    ])
  const host = yield* OpenCodeServer.make(
    (replacements) =>
      createEmbeddedRoutes(
        {
          database: { path: options.database ?? ":memory:" },
          config: { project: false, content: vars.OPENCODE_CONFIG },
          models: { fetch: false },
          fs: { filewatcher: false, fff: false },
        },
        [...replacements, ...RenWorkspaceDriver.replacements(hands)],
      ).pipe(Layer.provide(HttpServer.layerServices)),
    endpoints,
    () => Effect.succeedNone,
    Option.some(hands),
    {
      saved: Option.some(settings.saved),
      directoryOf: () => local,
      ...(options.confinement && { confinement: options.confinement }),
    },
  )
  return {
    harness: yield* OpenCodeHarness.make(host, endpoints, options.settings && Option.some(settings)),
    host,
    memory,
    opens: Ref.get(opens),
  }
})

type Opened = Effect.Success<ReturnType<typeof open>>

const sendTo = (
  harness: Harness.Instance,
  sessionId: Session.ID,
  script: StubModel.Script,
  delivery: Session.Delivery = "steer",
) =>
  harness.send({
    sessionId,
    messageId: Session.MessageID.create(),
    prompt: { text: `${script.marker} use the tool` },
    delivery,
    sender: { userId: "user_1" },
  })

const restart = (
  harness: Harness.Instance,
  sessionId: Session.ID,
  directory?: string,
  agent?: string,
  initialMessage?: Session.StartInput["initialMessage"],
) =>
  harness.start({
    sessionId,
    harness: "opencode",
    interactive: false,
    ...(directory && { directory }),
    ...(agent && { agent }),
    ...(initialMessage && { initialMessage }),
  })

const begin = Effect.fnUntraced(function* (
  opened: Opened,
  options: {
    readonly onHand?: boolean
    readonly agent?: string
    readonly url?: string
    readonly machineId?: Machine.ID
    readonly brainId?: Brain.ID
    readonly prepare?: (directory: string) => Promise<void>
    readonly folderOf?: (sessionId: Session.ID) => string
    readonly sessionId?: Session.ID
  } = {},
) {
  const sessionId = options.sessionId ?? Session.ID.create()
  const onHand = options.onHand ?? true
  const directory = (options.folderOf ?? folder)(sessionId)
  if (onHand)
    yield* opened.memory.set(
      sessionId,
      yield* TestHand.access({
        url: options.url ?? (yield* TestHand.url),
        machineId: options.machineId ?? machineId,
        brain: options.brainId ?? Brain.ofSession(sessionId),
        directory,
      }),
    )
  const prepare = options.prepare
  if (prepare) yield* Effect.promise(() => prepare(directory))
  yield* restart(opened.harness, sessionId, onHand ? directory : undefined, options.agent)
  const send = (script: StubModel.Script) => sendTo(opened.harness, sessionId, script)
  return {
    sessionId,
    send,
    turn: (script: StubModel.Script, calls = 2) =>
      send(script).pipe(Effect.andThen(Effect.promise(() => script.called(calls)))),
  }
})

const toolOutput = (call: StubModel.Call) =>
  call.body.messages
    .filter((message) => message.role === "tool")
    .map((message) => JSON.stringify(message.content))
    .join("\n")

const lastToolResult = (call: StubModel.Call) =>
  JSON.stringify(call.body.messages.findLast((message) => message.role === "tool")?.content ?? "")

const shell = (command: string) => ({ tool: { name: "shell", input: { command } } })

const execute = (code: string) => ({ tool: { name: "execute", input: { code } } })

const longLines = (name: string) =>
  execute(`return Array.from({ length: 3000 }, (_, line) => \`${name} \${line}\`).join('\\n')`)

const savedTo = (result: string) => /full output saved to ([^\]\\]+)\]/.exec(result)?.[1] ?? ""

const isFile = (path: string) => Effect.promise(() => Bun.file(path).exists())

const ShellID = Schema.Struct({ shellID: Shell.ID })

const text = (path: string) => Effect.promise(() => Bun.file(path).text())

const refusedTurn = Effect.fnUntraced(function* (session: {
  readonly sessionId: Session.ID
  readonly turn: (script: StubModel.Script) => Effect.Effect<StubModel.Call, unknown>
}) {
  const marker = join(workspace, `${crypto.randomUUID()}.ran`)
  const result = lastToolResult(yield* session.turn(stub.script(shell(`touch ${marker}`))))
  return { result, ran: yield* Effect.promise(() => Bun.file(marker).exists()) }
})

const marker = crypto.randomUUID()

it.live("the native image tool saves its default output in the chat's hand and read can open it", () =>
  Effect.gen(function* () {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
    const provider = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          fetch: () => Response.json({ created: 1, data: [{ b64_json: png }] }),
        }),
      ),
      (server) => Effect.promise(() => server.stop(true)),
    )
    const sessionId = Session.ID.create()
    const opened = yield* open(Effect.void, {
      settings: {
        sessionId,
        organization: { defaultModels: { image_generation: { providerId: "image", modelId: "painter" } } },
      },
    })
    yield* opened.harness.configure({
      models: [
        ...Shared.access(undefined, stub.url).endpoints,
        {
          id: "image",
          protocol: "openai-chat",
          baseUrl: `${provider.url.origin}/v1`,
          apiKey: { key: Redacted.make("key") },
          models: [{ id: "painter", type: "image", protocol: "openai-images" }],
        },
      ],
    })
    const session = yield* begin(opened, { sessionId })
    const notified = yield* opened.harness.chat.events.pipe(
      Stream.filter((event) => event.type === "session.inbox.enqueued" && event.data.item.type === "synthetic"),
      Stream.runHead,
      Effect.forkScoped({ startImmediately: true }),
    )
    const started = yield* session.turn(
      stub.script({
        tool: { name: "execute", input: { code: 'return await tools.generate_image({ prompt: "A dot" })' } },
      }),
    )
    yield* Fiber.join(notified)
    const stem = /It will be saved as (\S+) with/u.exec(lastToolResult(started))?.[1] ?? ""
    expect(stem.startsWith(`${folder(session.sessionId)}/`)).toBe(true)
    const file = `${stem}.png`
    yield* session.turn(stub.script({ tool: { name: "read", input: { path: file } } }), 1)
    yield* opened.host.client.experimental.session.wait({ sessionID: SessionID.make(session.sessionId) })
    expect(JSON.stringify(yield* opened.harness.chat.messages(session.sessionId, {}))).toContain(
      "Image read successfully",
    )
    expect(yield* Effect.promise(async () => Buffer.from(await Bun.file(file).arrayBuffer()).toString("base64"))).toBe(
      png,
    )
  }),
)

test.each<
  [
    string,
    { readonly name: string; readonly input: unknown },
    Readonly<Record<string, string>>,
    ReadonlyArray<string>,
    Readonly<Record<string, string>>,
  ]
>([
  [
    "shell",
    { name: "shell", input: { command: `echo ${marker} > shell.txt && ls && pwd` } },
    {},
    ["shell.txt"],
    { "shell.txt": `${marker}\n` },
  ],
  ["read", { name: "read", input: { path: "notes.md" } }, { "notes.md": `remote ${marker}\n` }, [marker], {}],
  [
    "grep",
    { name: "grep", input: { pattern: `needle${marker.slice(0, 8)}` } },
    { "src/found.ts": `export const needle${marker.slice(0, 8)} = 1\n` },
    ["found.ts"],
    {},
  ],
  [
    "write",
    { name: "write", input: { path: "written.txt", content: `written ${marker}\n` } },
    {},
    [],
    { "written.txt": `written ${marker}\n` },
  ],
  [
    "edit",
    { name: "edit", input: { path: "edited.txt", oldString: "before", newString: "after" } },
    { "edited.txt": "before edit\n" },
    [],
    { "edited.txt": "after edit\n" },
  ],
  [
    "glob",
    { name: "glob", input: { pattern: `**/globbed-${marker.slice(0, 8)}.ts` } },
    { [`deep/er/globbed-${marker.slice(0, 8)}.ts`]: "export {}\n" },
    [`globbed-${marker.slice(0, 8)}.ts`],
    {},
  ],
])("runs the %s tool on the session's sandbox, in the session's folder", (_name, tool, before, output, after) =>
  live(
    Effect.gen(function* () {
      const opened = yield* open()
      const session = yield* begin(opened)
      yield* Effect.forEach(Object.entries(before), (entry) =>
        Effect.promise(() => Bun.write(join(folder(session.sessionId), entry[0]), entry[1])),
      )
      const result = toolOutput(yield* session.turn(stub.script({ tool })))
      expect(output.filter((part) => !result.includes(part))).toEqual([])
      expect(yield* Effect.forEach(Object.keys(after), (path) => text(join(folder(session.sessionId), path)))).toEqual(
        Object.values(after),
      )
    }),
  ),
)

it.live(
  "a start and a turn with no file or shell call contact neither Ren nor the sandbox; the first file call does",
  () =>
    Effect.gen(function* () {
      const opened = yield* open()
      const session = yield* begin(opened)
      const held = stub.script({ hold: true })
      yield* session.send(held)
      yield* Effect.promise(() => held.called())
      expect((yield* opened.harness.sessions).find((state) => String(state.id) === session.sessionId)?.active).toBe(
        true,
      )
      expect(yield* opened.opens).toBe(0)
      expect((yield* Effect.promise(() => stat(folder(session.sessionId)).catch(() => undefined))) === undefined).toBe(
        true,
      )
      held.release()
      yield* session.turn(stub.script(shell("pwd")))
      expect(yield* opened.opens).toBe(1)
      expect((yield* Effect.promise(() => stat(folder(session.sessionId)))).isDirectory()).toBe(true)
      yield* session.turn(stub.script(shell("pwd")))
      expect(yield* opened.opens).toBe(1)
    }),
)

it.live("two sessions on one sandbox work in their own folders", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const first = yield* begin(opened)
    const second = yield* begin(opened)
    yield* first.turn(stub.script(shell("echo first > mine.txt")))
    const listed = toolOutput(yield* second.turn(stub.script(shell("ls; pwd"))))
    expect(listed).toContain(folder(second.sessionId))
    expect(listed).not.toContain("mine.txt")
    expect(yield* text(join(folder(first.sessionId), "mine.txt"))).toBe("first\n")
  }),
)

it.live("two chats on one brain write files, browse them and save long results on their own hands", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const brainId = Brain.ID.create()
    const remoteId = Machine.ID.create()
    const remote = yield* Layer.build(
      TestHand.layer({ machineId: remoteId, workspace: handRoot, executor: TestHand.rooted(handRoot) }),
    )
    const first = yield* begin(opened, { brainId })
    const second = yield* begin(opened, {
      brainId,
      machineId: remoteId,
      url: yield* TestHand.url.pipe(Effect.provide(remote)),
    })
    const write = (name: string) =>
      stub.script({
        tools: [
          { name: "write", input: { path: "mine.txt", content: `${name} file\n` } },
          shell(`git init -q -b ${name} && echo ${name} shell >> mine.txt`).tool,
        ],
      })
    yield* Effect.all([first.turn(write("first"), 3), second.turn(write("second"), 3)], { concurrency: 2 })
    const firstFile = join(folder(first.sessionId), "mine.txt")
    const secondFile = join(folder(second.sessionId), "mine.txt")
    expect(yield* text(firstFile)).toBe("first file\nfirst shell\n")
    expect(yield* text(onHand(secondFile))).toBe("second file\nsecond shell\n")
    expect(yield* Effect.promise(() => Bun.file(onHand(firstFile)).exists())).toBe(false)
    expect(yield* Effect.promise(() => Bun.file(secondFile).exists())).toBe(false)
    const chat = opened.harness.chat
    expect((yield* chat.readFile(first.sessionId, "mine.txt")).content).toBe("first file\nfirst shell\n")
    expect((yield* chat.readFile(second.sessionId, "mine.txt")).content).toBe("second file\nsecond shell\n")
    expect(yield* chat.vcs(first.sessionId, undefined)).toMatchObject({ branch: { current: "first" } })
    expect(yield* chat.vcs(second.sessionId, undefined)).toMatchObject({ branch: { current: "second" } })
    yield* Effect.promise(() => Bun.write(firstFile, "changed on the first hand\n"))
    yield* Effect.promise(() => Bun.write(onHand(secondFile), "changed on the second hand\n"))
    expect((yield* chat.readFile(first.sessionId, "mine.txt")).content).toBe("changed on the first hand\n")
    expect((yield* chat.readFile(second.sessionId, "mine.txt")).content).toBe("changed on the second hand\n")
    const results = yield* Effect.all(
      [first.turn(stub.script(longLines("first"))), second.turn(stub.script(longLines("second")))],
      { concurrency: 2 },
    )
    const [firstSaved = "", secondSaved = ""] = results.map((call) => savedTo(lastToolResult(call)))
    expect(yield* text(firstSaved)).toEndWith("first 2999")
    expect(yield* text(onHand(secondSaved))).toEndWith("second 2999")
    expect(yield* isFile(onHand(firstSaved))).toBe(false)
    expect(yield* isFile(secondSaved)).toBe(false)
  }),
)

it.live("runs a subagent's tools on its parent session's sandbox", () =>
  Effect.gen(function* () {
    const file = `${crypto.randomUUID()}.txt`
    const child = stub.script(shell(`echo $((40 + 2)) > ${file}`))
    const opened = yield* open()
    const session = yield* begin(opened)
    yield* session.turn(
      stub.script({
        tool: {
          name: "subagent",
          input: { agent: "general", description: "Write a file", prompt: `${child.marker} write it` },
        },
      }),
    )
    yield* Effect.promise(() => child.called(2))
    expect(yield* text(join(folder(session.sessionId), file))).toBe("42\n")
  }),
)

test.each<[string, boolean, string | undefined, string]>([
  ["with an environment", true, undefined, "Your file and shell tools run in "],
  ["without an environment", false, undefined, "This session has no environment"],
  ["without an environment, under an agent that allows the shell", false, "explore", "This session has no environment"],
])(
  "a session %s gets the file and shell tools only with an environment, is told where they run, keeps the other tools, and never questions",
  (_name, onHand, agent, told) =>
    live(
      Effect.gen(function* () {
        const opened = yield* open()
        const session = yield* begin(opened, { onHand, ...(agent && { agent }) })
        const call = yield* session.turn(stub.script(), 1)
        expect(fileTools.filter((tool) => call.tools.includes(tool))).toEqual(onHand ? fileTools : [])
        expect(call.tools).toContain("webfetch")
        expect(call.tools).not.toContain("question")
        expect(JSON.stringify(call.body.messages)).toContain(told)
      }),
    ),
)

it.live("keeps a session's hand when a later start does not name one", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened)
    yield* restart(opened.harness, session.sessionId)
    yield* restart(opened.harness, session.sessionId, folder(session.sessionId))
    yield* session.turn(stub.script(shell("echo kept > kept.txt")))
    expect(yield* text(join(folder(session.sessionId), "kept.txt"))).toBe("kept\n")
  }),
)

it.live("a later start that names a folder gives a session that started without one its workspace there", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened, { onHand: false })
    yield* opened.memory.set(session.sessionId, yield* accessTo(yield* TestHand.url, session.sessionId))
    yield* Effect.promise(() => mkdir(folder(session.sessionId), { recursive: true }))
    yield* restart(opened.harness, session.sessionId, folder(session.sessionId))
    yield* session.turn(stub.script(shell("echo gained > gained.txt")))
    expect(yield* text(join(folder(session.sessionId), "gained.txt"))).toBe("gained\n")
  }),
)

it.live("the same start twice makes one session", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const sessionId = Session.ID.create()
    yield* opened.memory.set(sessionId, yield* accessTo(yield* TestHand.url, sessionId))
    yield* Effect.all(
      [restart(opened.harness, sessionId, folder(sessionId)), restart(opened.harness, sessionId, folder(sessionId))],
      {
        concurrency: "unbounded",
      },
    )
    const roots = yield* opened.harness.sessions
    expect(roots.filter((state) => String(state.id) === sessionId).length).toBe(1)
  }),
)

it.live("a new session started with a first message runs that first turn on the sandbox", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const sessionId = Session.ID.create()
    yield* opened.memory.set(sessionId, yield* accessTo(yield* TestHand.url, sessionId))
    const script = stub.script(shell("echo first > first.txt"))
    yield* restart(opened.harness, sessionId, folder(sessionId), undefined, {
      messageId: Session.MessageID.create(),
      prompt: { text: `${script.marker} use the tool` },
      sender: { userId: "user_1" },
    })
    yield* Effect.promise(() => script.called(2))
    expect(yield* text(join(folder(sessionId), "first.txt"))).toBe("first\n")
  }),
)

test("a tool that already explains the failure retains its text, cause and metadata alongside the retry time", () => {
  const cause = HandError.failed(
    "renUnreachable",
    "Ren couldn't get access to the device.",
    DateTime.makeUnsafe(30_000),
  )
  const original = new Tool.Error({ message: cause.message, error: cause, metadata: { output: "retained" } })
  const error = RenPlugin.handToolError(original)
  expect(error.message).toBe(original.message)
  expect(error.error).toBe(cause)
  expect(error.metadata).toEqual({
    output: "retained",
    hand: { kind: "retry", code: "renUnreachable", retryAt: "1970-01-01T00:00:30.000Z" },
  })
})

it.live(
  "a sandbox that cannot be used does not stop the start; the first tool call fails with the cause, and contacts the sandbox once",
  () =>
    Effect.gen(function* () {
      const opened = yield* open()
      const dead = yield* begin(opened, { url: "http://127.0.0.1:9" })
      const deadTurn = yield* refusedTurn(dead)
      expect([deadTurn.ran, deadTurn.result]).toEqual([false, expect.stringContaining("does not answer")])
      const fileSession = Session.ID.create()
      yield* Effect.promise(() => Bun.write(folder(fileSession), "a file, not a folder"))
      yield* opened.memory.set(fileSession, yield* accessTo(yield* TestHand.url, fileSession))
      yield* restart(opened.harness, fileSession, folder(fileSession))
      const fileTurn = yield* refusedTurn({
        sessionId: fileSession,
        turn: (script) =>
          sendTo(opened.harness, fileSession, script).pipe(Effect.andThen(Effect.promise(() => script.called(2)))),
      })
      expect([fileTurn.ran, fileTurn.result]).toEqual([
        false,
        expect.stringContaining("Could not create the chat folder"),
      ])
      const missing = Session.ID.create()
      yield* restart(opened.harness, missing, folder(missing))
      const missingTurn = yield* refusedTurn({
        sessionId: missing,
        turn: (script) =>
          sendTo(opened.harness, missing, script).pipe(Effect.andThen(Effect.promise(() => script.called(2)))),
      })
      expect([missingTurn.ran, missingTurn.result]).toEqual([
        false,
        expect.stringContaining("This chat has no device. Do not retry."),
      ])
      expect(missingTurn.result.match(/This chat has no device\./gu)).toHaveLength(1)
      const page = yield* opened.harness.chat.messages(missing, {})
      const failed = page.items
        .flatMap((message) => (message.type === "assistant" ? message.content : []))
        .flatMap((part) => (part.type === "tool" && part.state.status === "error" ? [part.state.metadata] : []))
      expect(failed).toEqual([expect.objectContaining({ hand: { code: "noHand", kind: "final", retryAt: null } })])
    }),
)

it.live(
  "a long command's notice keeps its first and last lines and names a file on the sandbox that has the full output",
  () =>
    Effect.gen(function* () {
      const opened = yield* open()
      const session = yield* begin(opened)
      const result = lastToolResult(yield* session.turn(stub.script(shell("seq 1 30000"))))
      const file = /full output saved to ([^\]\\]+)\]/.exec(result)?.[1] ?? ""
      expect(result).toContain("[lines 1001-29000 of 30000 cut")
      const saved = yield* text(file)
      expect([saved.split("\n").length - 1, saved.endsWith("29999\n30000\n")]).toEqual([30000, true])
    }),
)

it.live("a background command's output file on the sandbox grows while the command runs", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened)
    const pidFile = join(workspace, `${crypto.randomUUID()}.pid`)
    const job = stub.script({
      tool: { name: "shell", input: { command: `echo $$ > ${pidFile}; echo first; exec sleep 30`, background: true } },
    })
    const result = lastToolResult(yield* session.turn(job))
    const file = /Output is streaming to: ([^\]\\"]+)/.exec(result)?.[1] ?? ""
    const pid = yield* Pid.read(pidFile)
    yield* text(file).pipe(
      Effect.repeat({ until: (written) => written === "first\n", schedule: Schedule.spaced(100) }),
      Effect.timeout("10 seconds"),
      Effect.ensuring(Effect.sync(() => Processes.running(pid) && process.kill(pid, "SIGKILL"))),
    )
  }),
)

it.live("a chat that is stopped for its move ends the command it left in the background", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened)
    const pidFile = join(workspace, `${crypto.randomUUID()}.pid`)
    yield* session.turn(
      stub.script({
        tool: { name: "shell", input: { command: `echo $$ > ${pidFile}; exec sleep 30`, background: true } },
      }),
    )
    const pid = yield* Pid.read(pidFile)
    expect(yield* opened.harness.transcript.stop(session.sessionId)).toBe(1)
    yield* Effect.sync(() => Processes.running(pid)).pipe(
      Effect.repeat({ until: (isRunning) => !isRunning, schedule: Schedule.spaced(100) }),
      Effect.timeout("5 seconds"),
      Effect.ensuring(Effect.sync(() => Processes.running(pid) && process.kill(pid, "SIGKILL"))),
    )
  }),
)

it.live(
  "a chat with a shell that still runs after its turn reports a background process, and stops after the shell ends",
  () =>
    Effect.gen(function* () {
      const opened = yield* open()
      const session = yield* begin(opened)
      const background = opened.harness.sessions.pipe(
        Effect.map((states) => states.find((state) => String(state.id) === session.sessionId)?.background),
      )
      expect(yield* background).toBe(false)
      const pidFile = join(workspace, `${crypto.randomUUID()}.pid`)
      yield* session.turn(
        stub.script({
          tool: { name: "shell", input: { command: `echo $$ > ${pidFile}; exec sleep 30`, background: true } },
        }),
      )
      const pid = yield* Pid.read(pidFile)
      expect(yield* background).toBe(true)
      process.kill(pid, "SIGKILL")
      yield* background.pipe(
        Effect.repeat({ until: (found) => found === false, schedule: Schedule.spaced(100) }),
        Effect.timeout("10 seconds"),
      )
    }),
)

it.live("the Chat API lists the shells that still run, reads a shell's output from a cursor, and stops one", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened)
    const chat = opened.harness.chat
    const shellIDs = chat.messages(session.sessionId, {}).pipe(
      Effect.map((page) =>
        page.items
          .flatMap((message) => (message.type === "assistant" ? message.content : []))
          .flatMap((part) => (part.type === "tool" && part.state.status === "completed" ? [part.state.metadata] : []))
          .flatMap((metadata) => Option.toArray(Schema.decodeUnknownOption(ShellID)(metadata)))
          .map((found) => found.shellID),
      ),
    )
    expect(yield* chat.shells(session.sessionId)).toEqual([])
    const notified = yield* chat.events.pipe(
      Stream.filter((event) => event.type === "session.inbox.enqueued" && event.data.item.type === "synthetic"),
      Stream.runHead,
      Effect.forkScoped,
    )
    yield* session.turn(
      stub.script({ tool: { name: "shell", input: { command: "printf 'hello world'", background: true } } }),
      1,
    )
    yield* Fiber.join(notified)
    const [printed] = yield* shellIDs
    if (!printed) return yield* Effect.die(new Error("The shell tool reported no shell"))
    expect(yield* chat.shells(session.sessionId)).toEqual([])
    expect(yield* chat.shellOutput(session.sessionId, printed, {})).toEqual({
      output: "hello world",
      cursor: 11,
      size: 11,
      truncated: false,
    })
    expect(yield* chat.shellOutput(session.sessionId, printed, { cursor: 6 })).toMatchObject({
      output: "world",
      cursor: 11,
    })

    const pidFile = join(workspace, `${crypto.randomUUID()}.pid`)
    yield* session.turn(
      stub.script({
        tool: { name: "shell", input: { command: `echo $$ > ${pidFile}; exec sleep 30`, background: true } },
      }),
    )
    const pid = yield* Pid.read(pidFile)
    yield* Effect.addFinalizer(() => Effect.sync(() => Processes.running(pid) && process.kill(pid, "SIGKILL")))
    const sleeping = (yield* shellIDs).find((id) => id !== printed)
    if (!sleeping) return yield* Effect.die(new Error("The shell tool reported no second shell"))
    expect(yield* chat.shells(session.sessionId)).toMatchObject([
      { id: sleeping, sessionID: session.sessionId, status: "running", command: `echo $$ > ${pidFile}; exec sleep 30` },
    ])
    yield* chat.removeShell(session.sessionId, sleeping)
    expect(yield* chat.shells(session.sessionId)).toEqual([])
    expect((yield* chat.shellOutput(session.sessionId, sleeping, {}).pipe(Effect.flip))._tag).toBe("Harness.NotFound")
    expect((yield* chat.shells(Session.ID.create()).pipe(Effect.flip))._tag).toBe("Harness.NotFound")
  }),
)

it.live("a client runs a command on the session's sandbox, follows its output and reads how it ended", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened)
    const chat = opened.harness.chat
    const events = yield* chat.events.pipe(
      Stream.filter((event) => event.type === "shell.created" || event.type === "shell.exited"),
      Stream.take(2),
      Stream.runCollect,
      Effect.forkScoped,
    )
    const started = yield* chat.createShell(session.sessionId, { command: "echo hi; pwd; exit 3" })
    expect(started).toMatchObject({ sessionID: session.sessionId, command: "echo hi; pwd; exit 3" })
    expect((yield* Fiber.join(events)).map((event) => event.type)).toEqual(["shell.created", "shell.exited"])
    expect(yield* chat.shell(session.sessionId, started.id)).toMatchObject({
      id: started.id,
      sessionID: session.sessionId,
      status: "exited",
      exit: 3,
    })
    expect((yield* chat.shellOutput(session.sessionId, started.id, {})).output).toBe(
      `hi\n${folder(session.sessionId)}\n`,
    )
  }),
)

it.live("a command that runs long does not hold up shell.create", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened)
    const chat = opened.harness.chat
    const started = yield* chat.createShell(session.sessionId, { command: "sleep 30" })
    expect(started).toMatchObject({ sessionID: session.sessionId, status: "running", command: "sleep 30" })
    yield* chat.removeShell(session.sessionId, started.id)
  }),
)

it.live("shell.create stops a command after its timeout", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened)
    const chat = opened.harness.chat
    const started = yield* chat.createShell(session.sessionId, { command: "sleep 30", timeout: 300 })
    yield* chat.shell(session.sessionId, started.id).pipe(
      Effect.repeat({
        until: (shell) => shell.status === "timeout",
        schedule: Schedule.spaced("50 millis"),
        times: 100,
      }),
    )
    expect(yield* chat.shell(session.sessionId, started.id)).toMatchObject({ status: "timeout" })
  }),
)

// oxlint-disable-next-line ren/no-comments -- The workspace panel reads the chat's hand: the brain's own machine (co-located), or another machine through the Hand API (remote).
const places = [
  { name: "the sandbox", it, folderOf: folder, real: (path: string) => path },
  { name: "a remote hand", it: hand, folderOf: handFolder, real: onHand },
] as const

const git = (directory: string, ...args: ReadonlyArray<string>) =>
  Bun.spawn(["git", "-c", "user.email=ren@example.com", "-c", "user.name=Ren", ...args], { cwd: directory }).exited

for (const place of places) {
  place.it.live(
    `the Chat API lists a folder on ${place.name} and reads its files: text as utf8, anything else as base64, an image whole, and the start of a large file`,
    () =>
      Effect.gen(function* () {
        const opened = yield* open()
        const session = yield* begin(opened, {
          folderOf: place.folderOf,
          prepare: (directory) =>
            Promise.all([
              Bun.write(place.real(join(directory, "notes.md")), "# Notes ✓\n"),
              Bun.write(place.real(join(directory, "src/image.bin")), new Uint8Array([137, 80, 0, 255])),
              Bun.write(place.real(join(directory, "src/large.txt")), "a".repeat(2 * 1024 * 1024)),
              Bun.write(place.real(join(directory, "src/photo.png")), new Uint8Array(3 * 1024 * 1024)),
            ]).then(() => undefined),
        })
        const chat = opened.harness.chat
        expect(yield* chat.listFiles(session.sessionId, undefined)).toEqual({
          entries: [
            { path: "src/", type: "directory" },
            { path: "notes.md", type: "file" },
          ],
          cursor: null,
          actions: [],
        })
        expect((yield* chat.listFiles(session.sessionId, "src/")).entries).toEqual([
          { path: "src/image.bin", type: "file" },
          { path: "src/large.txt", type: "file" },
          { path: "src/photo.png", type: "file" },
        ])
        expect(yield* chat.readFile(session.sessionId, "notes.md")).toEqual({
          path: "notes.md",
          mime: "text/markdown",
          size: 12,
          encoding: "utf8",
          content: "# Notes ✓\n",
          truncated: false,
        })
        expect(yield* chat.readFile(session.sessionId, "src/image.bin")).toMatchObject({
          encoding: "base64",
          content: "iVAA/w==",
          truncated: false,
        })
        const large = yield* chat.readFile(session.sessionId, "src/large.txt")
        expect([large.size, large.content.length, large.truncated]).toEqual([2 * 1024 * 1024, 1024 * 1024, true])
        const photo = yield* chat.readFile(session.sessionId, "src/photo.png")
        expect([photo.content.length, photo.truncated]).toEqual([4 * 1024 * 1024, false])
        expect(
          (yield* Effect.all([
            chat.readFile(session.sessionId, "missing.md").pipe(Effect.flip),
            chat.listFiles(session.sessionId, "missing/").pipe(Effect.flip),
          ])).map((error) => error._tag),
        ).toEqual(["Harness.NotFound", "Harness.NotFound"])
      }),
  )

  place.it.live(
    `the Chat API reads the session's repository on ${place.name}: its branch, and a diff that includes a file nobody added yet`,
    () =>
      Effect.gen(function* () {
        const opened = yield* open()
        const session = yield* begin(opened, {
          folderOf: place.folderOf,
          prepare: async (directory) => {
            await Bun.write(place.real(join(directory, "kept.txt")), "one\n")
            await git(place.real(directory), "init", "-q", "-b", "main")
            await git(place.real(directory), "add", ".")
            await git(place.real(directory), "commit", "-qm", "first")
          },
        })
        const directory = place.real(place.folderOf(session.sessionId))
        yield* Effect.promise(() =>
          Promise.all([
            Bun.write(join(directory, "kept.txt"), "two\n"),
            Bun.write(join(directory, "new.txt"), "new\n"),
          ]),
        )
        const chat = opened.harness.chat
        expect(yield* chat.vcs(session.sessionId, undefined)).toEqual({
          provider: "git",
          branch: { current: "main", default: "main" },
        })
        expect(yield* chat.vcsDiff(session.sessionId, { mode: "working" })).toMatchObject([
          { file: "kept.txt", status: "modified", additions: 1, deletions: 1 },
          { file: "new.txt", status: "added", additions: 1, deletions: 0 },
        ])
      }),
  )

  place.it.live(
    `V3 a revert with files to a turn that changed a file on ${place.name} lists the file and restores it`,
    () =>
      Effect.gen(function* () {
        const opened = yield* open()
        const session = yield* begin(opened, {
          folderOf: place.folderOf,
          prepare: async (directory) => {
            await Bun.write(place.real(join(directory, "kept.txt")), "kept\n")
            await git(place.real(directory), "init", "-q", "-b", "main")
          },
        })
        const file = join(place.folderOf(session.sessionId), "notes.txt")
        const first = stub.script({ tool: { name: "write", input: { path: file, content: "one\n" } } })
        yield* session.send(first)
        yield* Effect.promise(() => first.called(2))
        const second = stub.script({ tool: { name: "write", input: { path: file, content: "two\n" } } })
        const sent = yield* session.send(second)
        yield* Effect.promise(() => second.called(2))
        yield* opened.host.client.session.wait({ sessionID: SessionID.make(session.sessionId) }).pipe(Effect.orDie)
        const staged = yield* opened.host.sessions.revert.stage({
          sessionID: SessionID.make(session.sessionId),
          messageID: SessionMessage.ID.make(sent.messageId),
          files: true,
        })
        expect([staged.files?.map((diff) => diff.file), yield* text(place.real(file))]).toEqual([
          ["notes.txt"],
          "one\n",
        ])
      }),
  )
}

it.live("a revert that grows after the brain restarted still restores the files, and can be undone", () =>
  Effect.gen(function* () {
    const database = join(local, `${crypto.randomUUID()}.db`)
    const stage = (opened: Opened, sessionId: Session.ID, messageId: Session.MessageID) =>
      opened.host.sessions.revert.stage({
        sessionID: SessionID.make(sessionId),
        messageID: SessionMessage.ID.make(messageId),
        files: true,
      })
    const before = yield* Effect.gen(function* () {
      const opened = yield* open(Effect.void, { database })
      const session = yield* begin(opened, {
        prepare: async (directory) => {
          await Bun.write(join(directory, "kept.txt"), "kept\n")
          await git(directory, "init", "-q", "-b", "main")
        },
      })
      const ended = opened.host.client.experimental.session
        .wait({ sessionID: SessionID.make(session.sessionId) })
        .pipe(Effect.orDie)
      const wrote = stub.script({ tool: { name: "write", input: { path: "notes.txt", content: "one\n" } } })
      const write = yield* session.send(wrote)
      yield* Effect.promise(() => wrote.called(2))
      yield* ended
      const opens = yield* opened.opens
      const talk = yield* session.send(stub.script())
      yield* ended
      const staged = yield* stage(opened, session.sessionId, talk.messageId)
      expect([staged.files, yield* opened.opens]).toEqual([[], opens])
      return { sessionId: session.sessionId, messageId: write.messageId }
    }).pipe(Effect.scoped)
    const file = join(folder(before.sessionId), "notes.txt")
    const opened = yield* open(Effect.void, { database })
    yield* opened.memory.set(before.sessionId, yield* accessTo(yield* TestHand.url, before.sessionId))
    const staged = yield* stage(opened, before.sessionId, before.messageId)
    expect([staged.files?.map((diff) => diff.file), yield* isFile(file)]).toEqual([["notes.txt"], false])
    yield* opened.host.client.session.revert.clear({ sessionID: SessionID.make(before.sessionId) }).pipe(Effect.orDie)
    expect(yield* text(file)).toBe("one\n")
  }),
)

const stays = (file: string) => `These files changed after the undo, so they stay as they are: ${file}.`

// oxlint-disable-next-line ren/no-comments -- A chat in a repository, whose turns each write one text to notes.txt, or say something without a tool.
const notebook = Effect.gen(function* () {
  const opened = yield* open()
  const session = yield* begin(opened, {
    prepare: async (directory) => {
      await Bun.write(join(directory, "notes.txt"), "first\n")
      await git(directory, "init", "-q", "-b", "main")
    },
  })
  const file = join(folder(session.sessionId), "notes.txt")
  const sessionID = SessionID.make(session.sessionId)
  const turn = Effect.fnUntraced(function* (options: Parameters<typeof stub.script>[0] = {}, calls = 1) {
    const script = stub.script(options)
    const sent = yield* session.send(script)
    yield* Effect.promise(() => script.called(calls))
    yield* opened.host.client.session.wait({ sessionID }).pipe(Effect.orDie)
    return SessionMessage.ID.make(sent.messageId)
  })
  const removed = (staged: {
    readonly files?: ReadonlyArray<{ readonly file: string; readonly patch: string }> | undefined
  }) => staged.files?.map((diff) => [diff.file, /^-(?!--)(.*)$/m.exec(diff.patch)?.[1]])
  return {
    file,
    say: turn(),
    run: (command: string) => turn(shell(command), 2),
    delegate: (content: string) =>
      Effect.gen(function* () {
        const child = stub.script({ hold: true, tool: { name: "write", input: { path: "notes.txt", content } } })
        const input = { agent: "general", description: "Write it", prompt: child.marker }
        // oxlint-disable-next-line ren/no-comments -- A step of the chat begins before the one of its subagent writes and ends after it, so both see the same change.
        const gate = join(local, crypto.randomUUID())
        const waits = shell(`touch ${gate}.up; until [ -e ${gate}.go ]; do sleep 0.02; done`).tool
        const ended = yield* turn({ tools: [{ name: "subagent", input }, waits] }, 2).pipe(Effect.forkScoped)
        yield* isFile(`${gate}.up`).pipe(
          Effect.repeat({ until: (isUp) => isUp, schedule: Schedule.spaced("20 millis") }),
        )
        child.release()
        yield* Effect.promise(() => child.called(2))
        yield* Effect.promise(() => Bun.write(`${gate}.go`, ""))
        yield* Fiber.join(ended)
      }),
    // oxlint-disable-next-line ren/no-comments -- A subagent that is still at work when the turn of the chat has ended.
    delegateLate: Effect.fnUntraced(function* (content: string) {
      const chat = stub.script()
      const write = { name: "write", input: { path: "notes.txt", content } }
      const child = stub.script({ hold: true, tool: write, reply: chat.marker })
      yield* Effect.addFinalizer(() => Effect.sync(child.release))
      const input = { agent: "general", description: "Write it", prompt: child.marker }
      chat.set({ tool: { name: "subagent", input } })
      const sent = yield* session.send(chat)
      yield* Effect.promise(() => Promise.all([chat.called(2), child.called()]))
      chat.set({})
      yield* opened.host.client.session.wait({ sessionID }).pipe(Effect.orDie)
      return {
        messageID: SessionMessage.ID.make(sent.messageId),
        // oxlint-disable-next-line ren/no-comments -- The chat answers the report of its subagent.
        ends: Effect.gen(function* () {
          child.release()
          yield* Effect.promise(() => chat.called(3))
          yield* opened.host.client.session.wait({ sessionID }).pipe(Effect.orDie)
        }),
        isActive: opened.host.sessions.active.pipe(Effect.map((active) => active.size > 0)),
      }
    }),
    write: (content: string, path = "notes.txt") => turn({ tool: { name: "write", input: { path, content } } }, 2),
    edit: (content: string) => Effect.promise(() => Bun.write(file, content)),
    // oxlint-disable-next-line ren/no-comments -- The files of the undo: the text that it removed, or nothing for a file that it left as it is.
    undo: (messageID: SessionMessage.ID) =>
      opened.harness.chat.revert
        .stage(session.sessionId, SessionInfo.Revert.fields.messageID.make(messageID), { undoesAll: false })
        .pipe(Effect.map(removed)),
    undoAll: (messageID: SessionMessage.ID) =>
      opened.harness.chat.revert
        .stage(session.sessionId, SessionInfo.Revert.fields.messageID.make(messageID), { undoesAll: true })
        .pipe(Effect.map(removed)),
    // oxlint-disable-next-line ren/no-comments -- The notice about the files that the redo left as they are, or nothing.
    redo: Effect.gen(function* () {
      yield* opened.harness.chat.revert.clear(session.sessionId)
      const inbox = yield* opened.host.client.session.inbox.list({ sessionID }).pipe(Effect.orDie)
      return inbox.flatMap((item) => (item.type === "synthetic" ? [item.payload.description] : []))
    }),
    keep: (revert: Parameters<typeof opened.host.keepRevert>[1]) => opened.host.keepRevert(sessionID, revert),
    staged: opened.host.client.session.get({ sessionID }).pipe(
      Effect.orDie,
      Effect.map((info) => info.revert),
    ),
    content: text(file),
  }
})

const speaker = Effect.fnUntraced(function* (confinement?: RenPlugin.ConfinementOf) {
  const provider = yield* Effect.acquireRelease(
    Effect.sync(() => Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("RIFF\0\0\0\0WAVE") })),
    (server) => Effect.promise(() => server.stop(true)),
  )
  const sessionId = Session.ID.create()
  const opened = yield* open(Effect.void, {
    ...(confinement && { confinement }),
    settings: {
      sessionId,
      organization: {
        defaultModels: {
          audio_speech: { providerId: "voice", modelId: "speaker" },
          audio_transcription: { providerId: "voice", modelId: "listener" },
        },
      },
    },
  })
  yield* opened.harness.configure({
    models: [
      ...Shared.access(undefined, stub.url).endpoints,
      {
        id: "voice",
        protocol: "openai-chat",
        baseUrl: `${provider.url.origin}/v1`,
        apiKey: { key: Redacted.make("key") },
        models: [
          { id: "speaker", type: "speech", protocol: "openai-speech" },
          { id: "listener", type: "transcription", protocol: "openai-transcription" },
        ],
      },
    ],
  })
  const session = yield* begin(opened, {
    sessionId,
    prepare: async (directory) => {
      await Bun.write(join(directory, "notes.txt"), "first\n")
      await git(directory, "init", "-q", "-b", "main")
    },
  })
  return { opened, session, sessionId }
})

it.live("on a cloud hand the speech and audio tools work only in the chat's folder", () =>
  Effect.gen(function* () {
    const chat = yield* speaker((each) => Effect.succeed({ workspace: dirname(each.folder), allow: [] }))
    const outside = join(tmpdir(), `${crypto.randomUUID()}.wav`)
    yield* Effect.addFinalizer(() => Effect.promise(() => rm(outside, { force: true })))
    const spoken = yield* chat.session.turn(
      stub.script(
        execute(
          `return await tools.generate_speech({ text: "Hello", voice: "alloy", path: ${JSON.stringify(outside)} })`,
        ),
      ),
    )
    expect([lastToolResult(spoken), yield* isFile(outside)]).toEqual([
      expect.stringContaining("works only in its own folder"),
      false,
    ])
    yield* Effect.promise(() => Bun.write(outside, "RIFF\0\0\0\0WAVE"))
    const heard = yield* chat.session.turn(
      stub.script(execute(`return await tools.audio_transcription({ file: ${JSON.stringify(outside)} })`)),
    )
    expect(lastToolResult(heard)).toContain("works only in its own folder")
  }),
)

it.live("a revert names the speech that a chat made, and takes it back only when a person asks for it", () =>
  Effect.gen(function* () {
    const { opened, session, sessionId } = yield* speaker()
    const script = stub.script(
      execute('return await tools.generate_speech({ text: "Hello", voice: "alloy", path: "hello.wav" })'),
    )
    const sent = yield* session.send(script)
    yield* Effect.promise(() => script.called(2))
    const sessionID = SessionID.make(sessionId)
    yield* opened.host.client.session.wait({ sessionID }).pipe(Effect.orDie)
    const made = join(folder(sessionId), "hello.wav")
    const messageID = SessionMessage.ID.make(sent.messageId)
    const staged = yield* opened.host.sessions.revert.stage({ sessionID, messageID })
    expect([staged.files?.map((diff) => diff.file), yield* isFile(made)]).toEqual([["hello.wav"], true])
    yield* opened.harness.chat.revert.stage(sessionId, SessionInfo.Revert.fields.messageID.make(messageID), {
      undoesAll: true,
    })
    expect(yield* isFile(made)).toBe(false)
  }),
)

it.live("a revert brings back an edit that a person made before the chat wrote the file", () =>
  Effect.gen(function* () {
    const chat = yield* notebook
    yield* chat.write("chat\n")
    const said = yield* chat.say
    yield* chat.edit("person\n")
    yield* chat.write("chat again\n")
    expect([yield* chat.undo(said), yield* chat.content]).toEqual([[["notes.txt", "chat again"]], "person\n"])
  }),
)

it.live("a revert leaves a file that a person changed after the chat wrote it, and names it", () =>
  Effect.gen(function* () {
    const chat = yield* notebook
    const wrote = yield* chat.write("chat\n")
    yield* chat.edit("person\n")
    expect([yield* chat.undo(wrote), yield* chat.content]).toEqual([[["notes.txt", undefined]], "person\n"])
  }),
)

it.live("a revert leaves a file that a person changed between two writes of the chat, and names it", () =>
  Effect.gen(function* () {
    const chat = yield* notebook
    const first = yield* chat.write("chat\n")
    yield* chat.edit("person\n")
    yield* chat.write("chat again\n")
    expect([yield* chat.undo(first), yield* chat.content]).toEqual([[["notes.txt", undefined]], "chat again\n"])
  }),
)

it.live(
  "a revert takes back what the chat and its subagent wrote to one file",
  () =>
    Effect.gen(function* () {
      const chat = yield* notebook
      const wrote = yield* chat.write("chat\n")
      yield* chat.delegate("subagent\n")
      expect(yield* chat.content).toBe("subagent\n")
      expect([yield* chat.undo(wrote), yield* chat.content]).toEqual([[["notes.txt", "subagent"]], "first\n"])
    }),
  20_000,
)

it.live("a revert takes back what a subagent wrote after the turn of the chat, and a redo brings it back", () =>
  Effect.gen(function* () {
    const chat = yield* notebook
    const late = yield* chat.delegateLate("subagent\n")
    yield* late.ends
    expect(yield* chat.content).toBe("subagent\n")
    expect([yield* chat.undo(late.messageID), yield* chat.content]).toEqual([[["notes.txt", "subagent"]], "first\n"])
    expect([yield* chat.redo, yield* chat.content]).toEqual([[], "subagent\n"])
  }),
)

it.live("a revert stops a subagent that still works, but not one that an earlier message asked for", () =>
  Effect.gen(function* () {
    const chat = yield* notebook
    const late = yield* chat.delegateLate("subagent\n")
    yield* chat.undo(yield* chat.say)
    expect(yield* late.isActive).toBe(true)
    yield* chat.undo(late.messageID)
    expect(yield* late.isActive).toBe(false)
  }),
)

it.live(
  "a revert leaves the files that changed while a command ran, and undoes them only when a person asks for it, unless they changed again",
  () =>
    Effect.gen(function* () {
      const chat = yield* notebook
      const gate = join(local, crypto.randomUUID())
      const running = yield* chat
        .run(
          `touch ${gate}.up; until [ -e ${gate}.go ]; do sleep 0.02; done; echo chat > made.txt; echo chat > later.txt`,
        )
        .pipe(Effect.forkScoped)
      yield* isFile(`${gate}.up`).pipe(Effect.repeat({ until: (isUp) => isUp, schedule: Schedule.spaced("20 millis") }))
      yield* chat.edit("person\n")
      yield* Effect.promise(() => Bun.write(`${gate}.go`, ""))
      const ran = yield* Fiber.join(running)
      const made = join(dirname(chat.file), "made.txt")
      const later = join(dirname(chat.file), "later.txt")
      const left = [
        ["later.txt", undefined],
        ["made.txt", undefined],
        ["notes.txt", undefined],
      ]
      expect([yield* chat.undo(ran), yield* chat.content, yield* text(made)]).toEqual([left, "person\n", "chat\n"])
      yield* Effect.promise(() => Bun.write(later, "person\n"))
      const all = [
        ["later.txt", undefined],
        ["made.txt", "chat"],
        ["notes.txt", "person"],
      ]
      expect((yield* chat.undoAll(ran))?.toSorted()).toEqual(all)
      expect([yield* chat.content, yield* isFile(made), yield* text(later)]).toEqual(["first\n", false, "person\n"])
      yield* chat.redo
      expect([yield* chat.content, yield* text(made), yield* text(later)]).toEqual(["person\n", "chat\n", "person\n"])
    }),
  20_000,
)

it.live(
  "an undone revert brings back the text of the chat, but not over a later edit of a person",
  () =>
    Effect.gen(function* () {
      const chat = yield* notebook
      const undone = yield* chat.write("chat\n")
      expect([yield* chat.undo(undone), yield* chat.content]).toEqual([[["notes.txt", "chat"]], "first\n"])
      yield* chat.redo
      expect(yield* chat.content).toBe("chat\n")
      yield* chat.undo(undone)
      yield* chat.edit("person\n")
      expect(yield* chat.redo).toEqual([stays("notes.txt")])
      expect(yield* chat.content).toBe("person\n")
    }),
  20_000,
)

it.live(
  "a redo without the snapshots says so and changes nothing, and the next one brings back only the messages",
  () =>
    Effect.gen(function* () {
      const chat = yield* notebook
      yield* chat.undo(yield* chat.write("chat\n"))
      yield* Effect.promise(() => rm(join(String(process.env.XDG_DATA_HOME), "ren", "snapshot"), { recursive: true }))
      expect(yield* Effect.flip(chat.redo)).toMatchObject({ _tag: "Harness.Conflict" })
      const kept = yield* chat.staged
      expect([kept?.snapshot, kept?.files?.map((diff) => diff.file)]).toEqual([undefined, ["notes.txt"]])
      yield* chat.redo
      expect([yield* chat.staged, yield* chat.content]).toEqual([undefined, "first\n"])
    }),
)

it.live("a revert that grows from one without a snapshot still names the files that a redo cannot bring back", () =>
  Effect.gen(function* () {
    const chat = yield* notebook
    const first = yield* chat.write("chat\n")
    const last = yield* chat.write("made\n", "made.txt")
    yield* chat.undo(last)
    const staged = yield* chat.staged
    yield* chat.keep({ messageID: last, files: staged?.files ?? [] })
    yield* chat.undo(first)
    const grown = yield* chat.staged
    expect([grown?.messageID, grown?.snapshot, grown?.files?.map((diff) => diff.file).toSorted()]).toEqual([
      first,
      undefined,
      ["made.txt", "notes.txt"],
    ])
  }),
)

it.live("a redo leaves a file that a person made since the undo, also when git ignores it", () =>
  Effect.gen(function* () {
    const chat = yield* notebook
    const ran = yield* chat.write("chat\n", "result.txt")
    const made = join(dirname(chat.file), "result.txt")
    yield* chat.undo(ran)
    expect(yield* isFile(made)).toBe(false)
    yield* Effect.promise(() => Bun.write(join(dirname(chat.file), ".gitignore"), "result.txt\n"))
    yield* Effect.promise(() => Bun.write(made, "person\n"))
    expect([yield* chat.redo, yield* text(made)]).toEqual([[stays("result.txt")], "person\n"])
  }),
)

it.live(
  "undoing also the files that the undo left does not replace a large file that a person made since a command removed the old one",
  () =>
    Effect.gen(function* () {
      const chat = yield* notebook
      const removed = yield* chat.run("rm notes.txt")
      const left = [["notes.txt", undefined]]
      expect(yield* chat.undo(removed)).toEqual(left)
      // oxlint-disable-next-line ren/no-comments -- A snapshot leaves out an untracked file over 2 MB, so nothing in it says that the file is there.
      const large = "person\n".repeat(400_000)
      yield* chat.edit(large)
      expect(yield* chat.undoAll(removed)).toEqual(left)
      expect((yield* chat.content) === large).toBe(true)
    }),
  20_000,
)

// oxlint-disable-next-line ren/no-comments -- A new hand machine starts with no snapshots, but the chat keeps the trees of the old one.
hand.live("a revert on a remote hand that lost its snapshots fails and keeps the file", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened, {
      folderOf: handFolder,
      prepare: async (directory) => {
        await Bun.write(onHand(join(directory, "kept.txt")), "kept\n")
        await git(onHand(directory), "init", "-q", "-b", "main")
      },
    })
    const file = join(handFolder(session.sessionId), "notes.txt")
    const written = stub.script({ tool: { name: "write", input: { path: file, content: "one\n" } } })
    const sent = yield* session.send(written)
    yield* Effect.promise(() => written.called(2))
    yield* opened.host.client.session.wait({ sessionID: SessionID.make(session.sessionId) }).pipe(Effect.orDie)
    yield* Effect.promise(() => rm(join(String(process.env.XDG_DATA_HOME), "ren", "snapshot"), { recursive: true }))
    const staged = yield* opened.host.sessions.revert
      .stage({
        sessionID: SessionID.make(session.sessionId),
        messageID: SessionMessage.ID.make(sent.messageId),
        files: true,
      })
      .pipe(Effect.exit)
    expect([Exit.isFailure(staged), yield* text(onHand(file))]).toEqual([true, "one\n"])
  }),
)

it.live(
  "a client cannot run a command in the brain: the shell refuses a location without a sandbox, and nothing runs",
  () =>
    Effect.gen(function* () {
      const opened = yield* open()
      const client = yield* OpenCode.make({ baseUrl: "http://opencode" }).pipe(
        Effect.provide(Layer.fresh(FetchHttpClient.layer)),
        Effect.provideService(
          FetchHttpClient.Fetch,
          Object.assign(
            (input: string | URL | Request, init?: RequestInit) =>
              opened.host.fetch(new Request(input instanceof Request ? input.url : String(input), init)),
            { preconnect: fetch.preconnect },
          ),
        ),
      )
      const marker = join(workspace, `${crypto.randomUUID()}.ran`)
      expect((yield* client.shell.create({ command: `touch ${marker}` }).pipe(Effect.flip))._tag).toBe(
        "ServiceUnavailableError",
      )
      expect(yield* Effect.promise(() => Bun.file(marker).exists())).toBe(false)
    }),
)

it.live("V1 a note written to the session while a tool call runs reaches the model at the next step of the turn", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened)
    const pidFile = join(workspace, `${crypto.randomUUID()}.pid`)
    const note = `note-${crypto.randomUUID()}`
    const script = stub.script(
      shell(`echo $$ > ${pidFile}; while [ ! -e ${pidFile}.go ]; do sleep 0.01; done; echo done`),
    )
    yield* session.send(script)
    yield* Pid.read(pidFile)
    yield* opened.host.sessions.synthetic({
      sessionID: SessionID.make(session.sessionId),
      text: note,
      resume: false,
    })
    yield* Effect.promise(() => Bun.write(`${pidFile}.go`, ""))
    // oxlint-disable-next-line ren/no-comments -- The note is the newest user message, so the stub cannot match this call to the script by its marker.
    const next = yield* Effect.promise(() => stub.waitFor((call) => JSON.stringify(call.body.messages).includes(note)))
    expect(lastToolResult(next)).toBe(JSON.stringify("done\n"))
  }),
)

it.live("V2 the execute.after hook runs for a subagent's tool call: its failed shell call names the cause", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened)
    yield* opened.memory.remove(session.sessionId)
    const child = stub.script(shell("echo child"))
    yield* session.turn(
      stub.script({
        tool: {
          name: "subagent",
          input: { agent: "general", description: "Run it", prompt: `${child.marker} run it` },
        },
      }),
    )
    expect(lastToolResult(yield* Effect.promise(() => child.called(2)))).toContain("This chat has no device.")
  }),
)

it.live("a helper of a session with no hand has no file or shell tools", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened, { onHand: false })
    const child = stub.script()
    yield* session.turn(
      stub.script({
        tool: { name: "subagent", input: { agent: "general", description: "Look", prompt: `${child.marker} look` } },
      }),
    )
    const call = yield* Effect.promise(() => child.called(1))
    expect(call.tools.filter((tool) => fileTools.includes(tool))).toEqual([])
  }),
)

it.live("a tool call fails clearly while the sandbox is down, and the next one works once it is back", () =>
  Effect.gen(function* () {
    const relay = yield* Relay.make(Relay.portOf(yield* TestHand.url))
    const opened = yield* open()
    const session = yield* begin(opened, { url: relay.url })
    yield* session.turn(stub.script(shell("echo warm")))
    yield* relay.refuse(true)
    yield* relay.cut
    const down = yield* refusedTurn(session)
    yield* relay.refuse(false)
    const back = lastToolResult(yield* session.turn(stub.script(shell("echo back"))))
    expect({
      ran: down.ran,
      unreachable: down.result.includes("The command may have run. Check before you run it again."),
      back,
    }).toEqual({
      ran: false,
      unreachable: true,
      back: JSON.stringify("back\n"),
    })
    expect(yield* opened.opens).toBe(2)
  }),
)

it.live("a shell call whose output cannot be read any more does not say that its command did not run", () =>
  Effect.gen(function* () {
    const target = yield* TestHand.url
    const device = { isOffline: false }
    const relay = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          fetch: async (request) => {
            const body = await request.text()
            if (device.isOffline && !/"process\.(output|heartbeat)"/u.test(body))
              return Response.json(
                { _tag: "RelayRefusal", reason: "deviceOffline", wasSent: false, offlineSince: null },
                { status: RelayFrames.refusalStatus.deviceOffline },
              )
            if (body.includes(">> runs")) device.isOffline = true
            return fetch(new URL(new URL(request.url).pathname, target), {
              method: "POST",
              headers: request.headers,
              body,
            })
          },
        }),
      ),
      (server) => Effect.promise(() => server.stop(true)),
    )
    const opened = yield* open()
    const session = yield* begin(opened, { url: relay.url.origin })
    const result = lastToolResult(yield* session.turn(stub.script(shell("echo ran >> runs; echo done"))))
    expect(yield* text(join(folder(session.sessionId), "runs"))).toBe("ran\n")
    expect(result).toContain("The device is offline. Try again when the device is online.")
    expect(result).not.toContain("did not run")
    const refused = yield* refusedTurn(session)
    expect(refused).toEqual({ ran: false, result: expect.stringContaining("Unable to execute command") })
  }),
)

it.live("closing the host while a tool call waits for access completes, and the tool call ends", () =>
  Effect.gen(function* () {
    const entered = yield* Deferred.make<void>()
    const ended = yield* Deferred.make<void>()
    const scope = yield* Scope.make()
    const opened = yield* open(
      Deferred.succeed(entered, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.onInterrupt(() => Deferred.succeed(ended, undefined)),
      ),
    ).pipe(Scope.provide(scope))
    const session = yield* begin(opened)
    yield* session.send(stub.script(shell("pwd")))
    yield* Deferred.await(entered)
    yield* Scope.close(scope, Exit.void).pipe(Effect.timeout("15 seconds"))
    yield* Deferred.await(ended).pipe(Effect.timeout("5 seconds"))
  }),
)

it.live(
  "a start for a new session on a frozen sandbox succeeds at once, and a turn of another session is not blocked",
  () =>
    Effect.gen(function* () {
      const opened = yield* open()
      const frozen = yield* FrozenMachine.make
      yield* frozen.freeze
      yield* begin(opened, { url: frozen.url }).pipe(Effect.timeout("5 seconds"))
      expect(yield* opened.opens).toBe(0)
      const other = yield* begin(opened)
      const result = lastToolResult(yield* other.turn(stub.script(shell("echo ok"))))
      expect([result, yield* opened.opens]).toEqual([JSON.stringify("ok\n"), 1])
    }),
)

it.live("a command that leaves a child holding stdout returns in the time of the local shell", () =>
  Effect.gen(function* () {
    const command = (pidFile: string) => `sleep 1 & echo $! > ${pidFile}; echo done`
    const localPid = join(workspace, `${crypto.randomUUID()}.pid`)
    const localStart = performance.now()
    yield* Effect.promise(async () => {
      const local = Bun.spawn(["sh", "-c", command(localPid)], { stdout: "pipe" })
      await Promise.all([new Response(local.stdout).text(), local.exited])
    })
    const localMs = performance.now() - localStart
    const opened = yield* open()
    const session = yield* begin(opened)
    const remotePid = join(workspace, `${crypto.randomUUID()}.pid`)
    const remoteStart = performance.now()
    const result = lastToolResult(yield* session.turn(stub.script(shell(command(remotePid)))))
    const remoteMs = performance.now() - remoteStart
    expect(result).toContain("done")
    expect(Math.abs(remoteMs - localMs)).toBeLessThan(3000)
  }),
)

it.live("destroying the ren workspace leaves the sandbox's folder and Ren untouched", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened)
    yield* session.turn(stub.script(shell("echo kept > kept.txt")))
    yield* opened.host.workspaces.destroy(RenWorkspaceDriver.workspaceId(session.sessionId))
    expect(yield* text(join(folder(session.sessionId), "kept.txt"))).toBe("kept\n")
    expect(yield* opened.opens).toBe(1)
  }),
)

const whereServer = (marker: string) =>
  Option.some(
    McpPeer.catalog(marker, [
      {
        slug: "where",
        transport: {
          type: "local",
          command: [process.execPath, join(import.meta.dir, "lib", "mcp-stdio.ts"), "one two"],
          env: { REN_TEST_VALUE: `literal ${marker}` },
        },
      },
    ]),
  )

it.live(
  "an app's local MCP server starts on the session's sandbox when the catalog arrives, with its arguments and env",
  () =>
    Effect.gen(function* () {
      const opened = yield* open()
      const session = yield* begin(opened)
      yield* session.turn(stub.script(), 1)
      yield* opened.host.client.experimental.session
        .wait({ sessionID: SessionID.make(session.sessionId) })
        .pipe(Effect.orDie)
      expect(yield* opened.opens).toBe(0)
      const value = crypto.randomUUID()
      yield* Effect.promise(() => Bun.write(join(folder(session.sessionId), "marker.txt"), value))
      yield* opened.harness.configure({ apps: whereServer(value) })
      yield* Shared.appsSettled(opened.harness)
      expect(yield* opened.opens).toBe(1)
      expect(yield* Effect.promise(() => Bun.file(join(folder(session.sessionId), "started")).exists())).toBe(true)
      const result = toolOutput(
        yield* session.turn(
          stub.script({ tool: { name: "execute", input: { code: "return await tools.where.where()" } } }),
        ),
      )
      expect(yield* opened.opens).toBe(1)
      expect(
        [folder(session.sessionId), "one two", `literal ${value}`, value].filter((part) => !result.includes(part)),
      ).toEqual([])
    }),
)

it.live("an app's local MCP server ends when its chat stops for a move, and starts again with the next turn", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened)
    yield* session.turn(stub.script(), 1)
    yield* opened.harness.configure({ apps: whereServer("local") })
    yield* Shared.appsSettled(opened.harness)
    const pids = text(join(folder(session.sessionId), "started")).pipe(
      Effect.map((lines) => lines.trim().split("\n").map(Number)),
    )
    const [first] = yield* pids
    if (!first) return yield* Effect.die(new Error("The server did not start"))
    yield* opened.harness.transcript.stop(session.sessionId)
    yield* Effect.sync(() => Processes.running(first)).pipe(
      Effect.repeat({ until: (isRunning) => !isRunning, schedule: Schedule.spaced(100) }),
      Effect.timeout("5 seconds"),
    )
    const result = toolOutput(
      yield* session.turn(
        stub.script({ tool: { name: "execute", input: { code: "return await tools.where.where()" } } }),
      ),
    )
    expect(result).toContain(folder(session.sessionId))
    expect(yield* pids).toHaveLength(2)
  }),
)

it.live("a chat with no hand does not start an app's local server, and gets no note about it (HR20)", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened, { onHand: false })
    yield* opened.harness.configure({ apps: whereServer(crypto.randomUUID()) })
    yield* Shared.appsSettled(opened.harness)
    const call = yield* session.turn(stub.script(), 1)
    expect(call.system).not.toContain("needs an execution environment")
    expect(call.system).not.toContain("tools.where.where")
    expect(yield* opened.opens).toBe(0)
    expect(yield* Effect.promise(() => Bun.file(join(local, "started")).exists())).toBe(false)
  }),
)

hand.live("a long tool result shows its first and last lines and keeps its full output on the hand", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened, { folderOf: handFolder })
    const result = lastToolResult(yield* session.turn(stub.script(longLines("line"))))
    expect(result).toContain("[lines 1001-2000 of 3000 cut")
    expect(result).toContain("line 0\\n")
    expect(result).toContain("line 2999")
    const file = savedTo(result)
    expect(yield* text(onHand(file))).toEndWith("line 2999")
    expect(yield* isFile(file)).toBe(false)
  }),
)

const binary = (bytes: Uint8Array) => ({
  type: "resource",
  resource: { uri: "file:///report.zip", mimeType: "application/zip", blob: Buffer.from(bytes).toString("base64") },
})

const withDocs = Effect.fnUntraced(function* (opened: Opened, content: ReadonlyArray<unknown>) {
  const peer = yield* McpPeer.make({ content })
  yield* opened.harness.configure({
    apps: Option.some(McpPeer.catalog(crypto.randomUUID(), [{ slug: "docs", url: peer.url }])),
  })
  yield* Shared.appsSettled(opened.harness)
})

it.live("an app's file larger than one write to the hand is saved whole", () =>
  Effect.gen(function* () {
    const bytes = crypto.getRandomValues(Buffer.alloc(65_536)).toString("hex").repeat(160)
    const opened = yield* open()
    const session = yield* begin(opened)
    yield* withDocs(opened, [binary(Buffer.from(bytes))])
    const result = lastToolResult(yield* session.turn(stub.script(execute("return await tools.docs.marker()"))))
    const saved = yield* text(/ saved to ([^\]\\]+)\]/.exec(result)?.[1] ?? "")
    expect([saved.length, saved === bytes]).toEqual([bytes.length, true])
  }),
)

it.live("saved results older than a week leave the hand when the chat saves another one", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened)
    const first = savedTo(lastToolResult(yield* session.turn(stub.script(longLines("first")))))
    const old = join(first, "..", "tool_000000000000old")
    const kept = join(first, "..", "notes.txt")
    const past = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
    yield* Effect.promise(() =>
      Promise.all([old, kept].map((path) => Bun.write(path, "old").then(() => utimes(path, past, past)))),
    )
    const next = yield* open()
    const other = yield* begin(next)
    yield* other.turn(stub.script(longLines("second")))
    yield* isFile(old).pipe(
      Effect.repeat({ until: (exists) => !exists, schedule: Schedule.spaced(50) }),
      Effect.timeout("10 seconds"),
    )
    expect([yield* isFile(first), yield* isFile(kept)]).toEqual([true, true])
  }),
)

it.live("a chat with no hand keeps the text of an app's result that also has a binary file", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const session = yield* begin(opened, { onHand: false })
    yield* withDocs(opened, [{ type: "text", text: "the report is ready" }, binary(Buffer.from("zipped"))])
    const result = lastToolResult(yield* session.turn(stub.script(execute("return await tools.docs.marker()"))))
    expect(result).toContain("the report is ready")
    expect(result).toContain("Binary resource file:///report.zip")
    expect(yield* opened.opens).toBe(0)
  }),
)
