import { afterAll, expect, test } from "bun:test"
import { Credential } from "@opencode/core/credential"
import { EnvironmentFiles } from "@opencode/core/environment/files"
import { Environment } from "@opencode/core/environment/index"
import { RipgrepBinary } from "@opencode/core/ripgrep/binary"
// ast-grep-ignore: no-import-alias -- Ren's Session is imported too, and both are values
import { Session as OpenCodeSession } from "@opencode/core/session"
import { SessionTransfer } from "@opencode/core/session/transfer"
import { SessionInbox } from "@opencode/core/session/inbox"
import { Workspace } from "@opencode/core/workspace"
import { Global } from "@opencode/util/global"
import type { PullChat } from "@ren/brain-api/ren-api"
import { HandApi } from "@ren/hand-api/hand-api"
import { TestHand, Processes, testEffect } from "@ren/executor/testing"
import { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import type { SessionEvent } from "@ren/schema/session/event"
import { Context, DateTime, Effect, Fiber, Layer, ManagedRuntime, Option, Queue, Ref, Scope, Stream } from "effect"
import { HttpEffect, HttpRouter } from "effect/http"
import { createServer, connect, type Socket } from "node:net"
import { lstat, mkdir, mkdtemp, readdir, realpath, symlink } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { OpenCodeConfinement } from "../src/harness/opencode/confinement.js"
import { OpenCodeHarness } from "../src/harness/opencode/harness.js"
import type { RenPlugin } from "../src/harness/opencode/plugin.js"
import { OpenCodeServer } from "../src/harness/opencode/server.js"
import { RenWorkspaceDriver } from "../src/harness/opencode/workspace-driver.js"
import { Pid } from "./lib/pid.js"
import { Shared } from "./lib/shared.js"
import { RemoteHand } from "./lib/remote-hand.js"
import type { StubModel } from "./lib/stub-model.js"

const stub = Shared.stub()

// oxlint-disable-next-line ren/no-comments -- A host that keeps OpenCode's own file and shell tools: Ren's plugin removes them when there is no hand. Each session works in its own folder under the root.
const localHarness = Effect.gen(function* () {
  const root = yield* Effect.promise(async () => realpath(await mkdtemp(join(tmpdir(), "ren-ref-"))))
  const runtime = yield* Effect.acquireRelease(
    Effect.sync(() =>
      ManagedRuntime.make(
        RemoteHand.embedded([
          RipgrepBinary.node.replace(
            Layer.succeed(
              RipgrepBinary.Service,
              RipgrepBinary.Service.of({ filepath: Effect.succeed("rg"), installed: Effect.succeed("rg") }),
            ),
          ),
        ]),
      ),
    ),
    (opened) => opened.disposeEffect,
  )
  const services = yield* runtime.contextEffect
  const fetch = HttpEffect.toWebHandler(Context.get(services, HttpRouter.HttpRouter).asHttpEffect())
  yield* Effect.promise(() => fetch(new Request("http://opencode/api/agent")))
  const client = yield* OpenCodeServer.client(fetch)
  return {
    root,
    harness: yield* OpenCodeHarness.make(
      {
        fetch,
        client,
        models: client.model.list().pipe(
          Effect.orDie,
          Effect.map((page) => page.data),
        ),
        unfinished: Effect.succeed(new Map()),
        lastEvents: Effect.succeed(new Map()),
        undo: () => Effect.die(new Error("The parity test undoes nothing")),
        redo: () => Effect.die(new Error("The parity test undoes nothing")),
        keepRevert: () => Effect.void,
        interrupt: (input) => client.session.interrupt(input).pipe(Effect.as(true)),
        end: (sessionID) => client.session.interrupt({ sessionID }),
        stoppingAbsent: () => Effect.void,
        isStopped: () => Effect.succeed(false),
        continuing: (_id, _turn, work) => work(true),
        restoring: (_id, _options, work) => work(true),
        leaveMove: () => Effect.void,
        stoppedTurns: Effect.succeed(new Set<string>()),
        changes: Stream.empty,
        needsRecovery: false,
        continueTurns: Effect.void,
        resume: () => Effect.void,
        unload: () => Effect.void,
        shells: () => Effect.die(new Error("The tool parity host has no shells")),
        isLoaded: () => Effect.succeed(false),
        agents: () => Effect.die(new Error("The tool parity host has no agents")),
        skills: () => Effect.die(new Error("The tool parity host has no skills")),
        commands: () => Effect.die(new Error("The tool parity host has no commands")),
        findFiles: () => Effect.die(new Error("The tool parity host has no file search")),
        environment: () => Effect.die(new Error("The tool parity host has no environment")),
        git: () => Effect.die(new Error("The tool parity host has no git")),
        credentials: Context.get(services, Credential.Service),
        sessions: Context.get(services, OpenCodeSession.Service),
        inbox: yield* SessionInbox.make().pipe(Effect.provide(services)),
        transfer: Context.get(services, SessionTransfer.Service),
        workspaces: Context.get(services, Workspace.Service),
        resumeVideo: () => Effect.die(new Error("The tool parity host resumes no videos")),
        hasHandConnections: false,
        directoryOf: (sessionId) => join(root, sessionId),
        makeDirectory: (path) => Effect.promise(() => mkdir(path, { recursive: true })),
        activate: () => Effect.void,
        chats: Option.none(),
        configure: () => Effect.void,
        configuration: Effect.succeed([]),
      },
      RemoteHand.endpoints,
    ),
  }
})

class Remote extends Context.Service<Remote, RemoteHand.Opened>()("@ren/brain/test/ToolParity/Remote") {}

class Reference extends Context.Service<Reference, Effect.Success<typeof localHarness>>()(
  "@ren/brain/test/ToolParity/Reference",
) {}

// oxlint-disable-next-line ren/no-comments -- One sandbox, one remote host and one reference host serve every test of the file; each test starts its own sessions.
const shared = ManagedRuntime.make(
  Layer.mergeAll(Layer.effect(Remote, RemoteHand.open()), Layer.effect(Reference, localHarness)).pipe(
    Layer.provideMerge(RemoteHand.served),
  ),
)

afterAll(() => shared.dispose())

const services = Layer.effectContext(shared.contextEffect)

const it = testEffect(services)

const live = <A, E>(body: Effect.Effect<A, E, Layer.Success<typeof services> | Scope.Scope>) =>
  body.pipe(Effect.scoped, Effect.provide(services), Effect.runPromise)

// oxlint-disable-next-line ren/no-comments -- A proxy to the executor that counts the bytes that come back from it. The shared host outlives it and keeps its connections open, so the release ends them.
const counting = (port: number) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const state = { bytes: 0 }
      const sockets = new Set<Socket>()
      const server = createServer((client) => {
        sockets.add(client)
        const upstream = connect(port, "127.0.0.1")
        upstream.on("data", (chunk) => void (state.bytes += chunk.length))
        client
          .on("error", () => upstream.destroy())
          .on("close", () => upstream.destroy())
          .pipe(upstream)
        upstream.on("error", () => client.destroy()).pipe(client)
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const address = server.address()
      return {
        server,
        sockets,
        state,
        url: `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`,
      }
    }),
    (relay) =>
      Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            for (const socket of relay.sockets) socket.destroy()
            relay.server.close(() => resolve())
          }),
      ),
  )

interface Tool {
  readonly name: string
  readonly input: Record<string, unknown>
}

type Step = { readonly tool: (dir: string) => Tool } | { readonly act: (dir: string) => Promise<unknown> }

const call = (name: string, input: Record<string, unknown>) => (): Tool => ({ name, input })

const tools = (...steps: ReadonlyArray<(dir: string) => Tool>): ReadonlyArray<Step> => steps.map((tool) => ({ tool }))

const sh = (command: string, more: Record<string, unknown> = {}) => call("shell", { command, ...more })

const act = (run: (dir: string) => Promise<unknown>): Step => ({ act: run })

const reference = Effect.fnUntraced(function* (modelId?: string) {
  const local = yield* Reference
  const sessionId = Session.ID.create()
  yield* RemoteHand.restart(local.harness, sessionId, undefined, modelId)
  return {
    directory: join(local.root, sessionId),
    send: (script: StubModel.Script) => RemoteHand.sendTo(local.harness, sessionId, script),
    turn: (script: StubModel.Script) =>
      RemoteHand.sendTo(local.harness, sessionId, script).pipe(Effect.andThen(RemoteHand.answered(script))),
  }
})

const both = Effect.fnUntraced(function* (
  before: Readonly<Record<string, string>>,
  steps: ReadonlyArray<Step>,
  modelId?: string,
) {
  const remote = yield* RemoteHand.begin(yield* Remote, undefined, modelId)
  const reference_ = yield* reference(modelId)
  const realRemote = RemoteHand.folder(remote.sessionId)
  yield* Effect.promise(() =>
    Promise.all(
      Object.entries(before).flatMap((entry) => [
        Bun.write(join(realRemote, entry[0]), entry[1]),
        Bun.write(join(reference_.directory, entry[0]), entry[1]),
      ]),
    ),
  )
  const results = {
    remote: [] as Array<string>,
    local: [] as Array<string>,
    answers: { remote: [] as Array<StubModel.Call>, local: [] as Array<StubModel.Call> },
  }
  const normalize = (text: string, real: string) => text.replaceAll(real, "<dir>")
  for (const step of steps) {
    if ("act" in step) {
      yield* Effect.promise(() => step.act(realRemote))
      yield* Effect.promise(() => step.act(reference_.directory))
      continue
    }
    const remoteCall = yield* remote.turn(stub.script({ tool: step.tool(realRemote) }))
    const localCall = yield* reference_.turn(stub.script({ tool: step.tool(reference_.directory) }))
    results.answers.remote.push(remoteCall)
    results.answers.local.push(localCall)
    results.remote.push(normalize(RemoteHand.lastToolResult(remoteCall), realRemote))
    results.local.push(normalize(RemoteHand.lastToolResult(localCall), reference_.directory))
  }
  return { ...results, realRemote, realLocal: reference_.directory }
})

interface Parity {
  readonly files?: Readonly<Record<string, string>>
  readonly steps: ReadonlyArray<Step>
  readonly modelId?: string
  readonly shows: ReadonlyArray<string>
  readonly hides?: ReadonlyArray<string>
  readonly view?: (result: string) => string
  readonly contents?: Readonly<Record<string, string | undefined>>
}

const text = (path: string) =>
  Bun.file(path)
    .exists()
    .then((exists) => (exists ? Bun.file(path).text() : undefined))

const foundFiles = (result: string) =>
  result
    .replaceAll('"', "")
    .split("\\n")
    .filter((line) => line.startsWith("<dir>") || line.startsWith("Found"))
    .toSorted()
    .join("\n")

const sameShape = (result: string) => result.replaceAll(/f\d+\.dat/g, "fN.dat")

const gitInit = act((dir) => Bun.spawn(["git", "init", "-q", dir]).exited)

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
)

const withBytes = (path: string, content: Uint8Array) => act((dir) => Bun.write(join(dir, path), content))

const lines = `${Array.from({ length: 10 }, (_, index) => `line ${index + 1}`).join("\n")}\n`

const patchOf = (file: string, from: string, to: string) =>
  `*** Begin Patch\n*** Update File: ${file}\n@@\n-${from}\n+${to}\n*** End Patch`

test.each<[string, Parity]>([
  [
    "J19 heredoc, pipes, && and ||, subshells, quotes, command substitution, globs and unicode print what the local shell prints",
    {
      files: { "a.txt": "", "b.txt": "" },
      steps: tools(
        sh(
          [
            "cat <<EOF | tr a-z A-Z",
            "hello $(echo wörld) 'q' \"d\"",
            "EOF",
            "echo a && echo b || echo c",
            "false || echo d",
            "(cd /; pwd)",
            "echo nested $(echo deep)",
            "echo *.txt",
            "echo ünï 日本",
            "echo 'single $HOME' \"double $((1+2))\"",
          ].join("\n"),
        ),
      ),
      shows: ["HELLO WöRLD", "a.txt b.txt", "nested deep", "ünï 日本", "double 3"],
    },
  ],
  [
    "J20 a command that exits with code 3 gives its output and the exit code",
    {
      steps: tools(sh("echo out; echo err >&2; exit 3")),
      shows: ["out", "err", "Exit code: 3"],
    },
  ],
  [
    "J21 no output, only stderr and ANSI colors read the same as on the local shell",
    {
      steps: tools(sh("true"), sh("echo err >&2"), sh("printf '\\033[31mred\\033[0m\\n'")),
      shows: ["(no output, exit code 0)", "err", "\\u001b[31mred"],
    },
  ],
  [
    "J22 a cd in one call does not change the folder of the next call, as on the local shell",
    { steps: tools(sh("cd /tmp"), sh("pwd")), shows: ["(no output, exit code 0)", '"<dir>\\n"'] },
  ],
  [
    "J25 read and cat with nothing on stdin end at once",
    {
      steps: tools(sh("read x; echo got:$x"), sh("cat; echo done")),
      shows: ["got:", "done"],
    },
  ],
  [
    "J31 the shell workdir, relative, absolute, outside the session folder or missing, works as on the local shell",
    {
      files: { "sub/x": "1" },
      steps: tools(
        (dir) => ({ name: "shell", input: { command: "pwd", workdir: `${dir}/sub` } }),
        sh("pwd", { workdir: "sub" }),
        sh("pwd", { workdir: "/tmp" }),
        (dir) => ({ name: "shell", input: { command: "pwd", workdir: `${dir}/nope` } }),
      ),
      shows: ["<dir>/sub", "tmp", "Working directory does not exist: <dir>/nope"],
    },
  ],
  [
    "J32 a negative or decimal shell timeout is refused and a very large one works, as on the local shell",
    {
      steps: tools(
        sh("echo x", { timeout: -1 }),
        sh("echo x", { timeout: 1.5 }),
        sh("echo big", { timeout: 99_999_999_999 }),
      ),
      shows: ["greater than or equal to 0", "Expected an integer", "big"],
    },
  ],
  [
    "J33 an empty command is the same as on the local shell",
    { steps: tools(sh("")), shows: ["(no output, exit code 0)"] },
  ],
  [
    "J35 a read with offset 0, an offset after the end or a limit of 0 gives what the local files give",
    {
      files: { "a.txt": lines },
      steps: tools(
        call("read", { path: "a.txt", offset: 0 }),
        call("read", { path: "a.txt", offset: 1, limit: 0 }),
        call("read", { path: "a.txt", offset: 50 }),
        call("read", { path: "a.txt", offset: 3, limit: 2 }),
      ),
      shows: ["lines 1-10", "is past the end", "Continue reading with offset: 5"],
    },
  ],
  [
    "J36 reading a folder lists its items, and a missing path fails, as on the local files",
    {
      files: { "sub/x.txt": "1", "sub/y/z.txt": "2" },
      steps: tools(call("read", { path: "sub" }), call("read", { path: "missing.txt" })),
      shows: ["Read directory sub", "y/", "File not found: missing.txt"],
    },
  ],
  [
    "J37 an edit with an oldString that is missing or found twice fails, and replaceAll replaces both, as on the local files",
    {
      files: { "a.txt": "dup\nmid\ndup\n" },
      steps: tools(
        call("edit", { path: "a.txt", oldString: "nothing", newString: "x" }),
        call("edit", { path: "a.txt", oldString: "dup", newString: "x" }),
        call("edit", { path: "a.txt", oldString: "dup", newString: "x", replaceAll: true }),
      ),
      shows: ["Could not find oldString", "Found 2 matches", "(2 replacements)"],
      contents: { "a.txt": "x\nmid\nx\n" },
    },
  ],
  [
    "J38 a write with empty content makes an empty file",
    {
      steps: tools(call("write", { path: "e.txt", content: "" })),
      shows: ["Created file successfully: e.txt"],
      contents: { "e.txt": "" },
    },
  ],
  [
    "J39 a patch with a hunk that does not apply fails as on the local files, and the file does not change",
    {
      files: { "a.txt": "alpha\nbeta\n" },
      modelId: RemoteHand.gptModel.id,
      steps: tools(call("patch", { patchText: patchOf("a.txt", "nothere", "x") })),
      shows: ["patch verification failed", "nothere"],
      contents: { "a.txt": "alpha\nbeta\n" },
    },
  ],
  [
    "J40 a grep with a regular expression that is not valid, and a glob with no matches, give what the local files give",
    {
      files: { "a.txt": "x\n" },
      steps: tools(call("grep", { pattern: "(" }), call("glob", { pattern: "**/*.nomatch" })),
      shows: ["Invalid regex pattern", "No files found"],
    },
  ],
  [
    "J42 an image gives an attachment and a PDF gives the model's answer for PDF, as on the local files",
    {
      steps: [
        withBytes("i.png", png),
        withBytes("p.pdf", Buffer.from("%PDF-1.1\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n")),
        ...tools(call("read", { path: "i.png" }), call("read", { path: "p.pdf" })),
      ],
      shows: ["Image read successfully", "PDF read successfully"],
    },
  ],
  [
    "J43 a binary file that is not an image fails with the local files' message",
    {
      steps: [
        withBytes("b.bin", Uint8Array.from([0, 1, 2, 3, 255, 0, 7])),
        withBytes("b.zip", Uint8Array.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0, 255])),
        ...tools(call("read", { path: "b.bin" }), call("read", { path: "b.zip" })),
      ],
      shows: ["Cannot read binary file: b.bin", "Cannot read binary file: b.zip"],
    },
  ],
  [
    "J44 an edit of a file that another writer changed after the read goes through, as on the local files",
    {
      files: { "a.txt": "one\n" },
      steps: [
        ...tools(call("read", { path: "a.txt" })),
        act((dir) => Bun.write(join(dir, "a.txt"), "two\n")),
        ...tools(call("edit", { path: "a.txt", oldString: "two", newString: "three" })),
      ],
      shows: ["Edited a.txt (1 replacement)"],
      contents: { "a.txt": "three\n" },
    },
  ],
  [
    "J45 a write in a new deep folder makes the folders",
    {
      steps: tools(call("write", { path: "deep/er/est/f.txt", content: "x" })),
      shows: ["Created file successfully: deep/er/est/f.txt"],
      contents: { "deep/er/est/f.txt": "x" },
    },
  ],
  [
    "J48 grep respects .gitignore and finds hidden files, glob lists them as the local files do",
    {
      files: {
        "a.txt": "needle\n",
        ".hidden": "needle\n",
        ".gitignore": "ignored.txt\n",
        "ignored.txt": "needle\n",
        "sub/b.txt": "needle\n",
      },
      steps: [gitInit, ...tools(call("grep", { pattern: "needle" }), call("glob", { pattern: "**/*" }))],
      view: foundFiles,
      shows: ["Found 3 matches", "<dir>/.hidden", "<dir>/sub/b.txt"],
      hides: ["<dir>/ignored.txt:"],
    },
  ],
  [
    "J48 glob and grep with 101 results cut at 100 with the local files' notice",
    {
      steps: [
        act((dir) =>
          Promise.all(
            Array.from({ length: 101 }, (_, index) => Bun.write(join(dir, `many/f${index}.dat`), "needle\n")),
          ),
        ),
        ...tools(call("glob", { pattern: "**/*.dat" }), call("grep", { pattern: "needle", include: "*.dat" })),
      ],
      view: sameShape,
      shows: ["Found 100 matches", "(Results are truncated: showing first 100 results."],
    },
  ],
  [
    "J49 an edit keeps CRLF, a missing last new line and a unicode file name",
    {
      steps: [
        withBytes("c.txt", Buffer.from("a\r\nb\r\nc")),
        withBytes("ünï-日本.txt", Buffer.from("x")),
        ...tools(
          call("edit", { path: "c.txt", oldString: "b", newString: "B" }),
          call("edit", { path: "ünï-日本.txt", oldString: "x", newString: "y" }),
        ),
      ],
      shows: ["Edited c.txt", "Edited ünï-日本.txt"],
      contents: { "c.txt": "a\r\nB\r\nc", "ünï-日本.txt": "y" },
    },
  ],
])("%s", (_name, parity) =>
  live(
    Effect.gen(function* () {
      const result = yield* both(parity.files ?? {}, parity.steps, parity.modelId)
      const view = parity.view ?? ((value: string) => value)
      expect(result.remote.map(view)).toEqual(result.local.map(view))
      const shown = result.remote.map(view).join("\n")
      expect(parity.shows.filter((part) => !shown.includes(part))).toEqual([])
      expect(parity.hides?.filter((part) => shown.includes(part)) ?? []).toEqual([])
      yield* Effect.forEach(
        Object.entries(parity.contents ?? {}),
        (entry) =>
          Effect.promise(async () => ({
            remote: await text(join(result.realRemote, entry[0])),
            local: await text(join(result.realLocal, entry[0])),
          })).pipe(
            Effect.tap((found) => Effect.sync(() => expect(found).toEqual({ remote: entry[1], local: entry[1] }))),
          ),
        { discard: true },
      )
      const attached = (calls: ReadonlyArray<StubModel.Call>) =>
        calls.some((answer) => JSON.stringify(answer.body.messages).includes("image_url"))
      if (parity.steps.some((step) => "act" in step && parity.shows.includes("Image read successfully")))
        expect([attached(result.answers.remote), attached(result.answers.local)]).toEqual([true, true])
    }),
  ),
)

it.live("J23 a background command's timeout stops it and its child on the sandbox", () =>
  Effect.gen(function* () {
    const session = yield* RemoteHand.begin(yield* Remote)
    const dir = yield* RemoteHand.scratch()
    const answer = yield* session.turn(
      stub.script(
        RemoteHand.shellWith(`echo $$ > ${dir}/main; sleep 60 & echo $! > ${dir}/child; wait`, {
          timeout: 100,
          background: true,
        }),
      ),
    )
    expect(RemoteHand.lastToolResult(answer)).toContain("background")
    const pids = yield* Effect.forEach(["main", "child"], (name) => Pid.read(join(dir, name)))
    expect(yield* Effect.forEach(pids, (pid) => RemoteHand.stops(pid, 30))).toEqual([true, true])
  }),
)

it.live(
  "J53 a foreground command that outlasts its wait moves to the background and keeps running on the sandbox",
  () =>
    Effect.gen(function* () {
      const session = yield* RemoteHand.begin(yield* Remote)
      const dir = yield* RemoteHand.scratch()
      const answer = yield* session.turn(
        stub.script(RemoteHand.shellWith(`echo $$ > ${dir}/main; sleep 60`, { timeout: 100 })),
      )
      expect(RemoteHand.lastToolResult(answer)).toContain("moved to the background")
      expect(Processes.running(yield* Pid.read(join(dir, "main")))).toBe(true)
    }),
)

it.live("a shell removed on the sandbox while it runs reports one exit, killed, before it is deleted", () =>
  Effect.gen(function* () {
    const opened = yield* Remote
    const session = yield* RemoteHand.begin(opened)
    const events = yield* Queue.unbounded<
      SessionEvent.Event | typeof SessionEvent.Connected.Type | typeof SessionEvent.ModelsChanged.Type
    >()
    yield* opened.harness.chat.events.pipe(
      Stream.runForEach((event) => Queue.offer(events, event)),
      Effect.forkScoped,
    )
    yield* Queue.take(events).pipe(Effect.repeat({ until: (event) => event.type === "server.connected" }))
    const created = yield* opened.harness.chat.createShell(session.sessionId, { command: "sleep 30" })
    yield* opened.harness.chat.removeShell(session.sessionId, created.id)
    const seen: Array<
      SessionEvent.Event | typeof SessionEvent.Connected.Type | typeof SessionEvent.ModelsChanged.Type
    > = []
    yield* Queue.take(events).pipe(
      Effect.tap((event) => Effect.sync(() => seen.push(event))),
      Effect.repeat({ until: (event) => event.type === "shell.deleted" }),
    )
    expect(
      seen.flatMap((event) =>
        event.type === "shell.exited" ? [{ id: event.data.id, status: event.data.status }] : [],
      ),
    ).toEqual([{ id: created.id, status: "killed" }])
  }),
)

test("J29 five shell calls at once each get only their own output", () =>
  live(
    Effect.gen(function* () {
      const opened = yield* Remote
      const dir = yield* RemoteHand.scratch()
      const marks = Array.from({ length: 5 }, () => crypto.randomUUID())
      const sessions = yield* Effect.forEach(marks, () => RemoteHand.begin(opened))
      const running = yield* Effect.forEach(
        sessions.map((session, index) => ({ session, mark: marks[index] ?? "" })),
        (entry) =>
          entry.session.turn(
            stub.script(
              RemoteHand.shell(
                `echo $$ > ${dir}/${entry.mark}; while [ ! -e ${dir}/go ]; do sleep 0.01; done; echo out-${entry.mark}`,
              ),
            ),
          ),
        { concurrency: "unbounded" },
      ).pipe(Effect.forkChild)
      yield* Effect.forEach(marks, (mark) => Pid.read(join(dir, mark)))
      yield* Effect.promise(() => Bun.write(join(dir, "go"), ""))
      const results = (yield* Fiber.join(running)).map(RemoteHand.lastToolResult)
      expect(results).toEqual(marks.map((mark) => JSON.stringify(`out-${mark}\n`)))
    }),
  ))

it.live("J34 a command with a NUL byte fails with a clear error, and the brain goes on", () =>
  Effect.gen(function* () {
    const opened = yield* Remote
    const session = yield* RemoteHand.begin(opened)
    const marker = join(RemoteHand.workspace, `${crypto.randomUUID()}.ran`)
    const refused = RemoteHand.lastToolResult(
      yield* session.turn(stub.script(RemoteHand.shell(`touch ${marker}\u0000; echo a`))),
    )
    expect(refused).toContain("contains a NUL character")
    expect(yield* Effect.promise(() => Bun.file(marker).exists())).toBe(false)
    expect(RemoteHand.lastToolResult(yield* session.turn(stub.script(RemoteHand.shell("echo alive"))))).toBe(
      JSON.stringify("alive\n"),
    )
  }),
)

const longLines = 32_768

const pagesOf2MiB = Effect.fnUntraced(function* (offsets: ReadonlyArray<number>) {
  const proxy = yield* counting(Number(new URL(yield* TestHand.url).port))
  const session = yield* RemoteHand.begin(yield* Remote, proxy.url)
  yield* Effect.promise(() =>
    Bun.write(
      join(RemoteHand.folder(session.sessionId), "big.txt"),
      Array.from(
        { length: longLines },
        (_, index) => `line ${String(index + 1).padStart(6, "0")} ${"x".repeat(51)}\n`,
      ).join(""),
    ),
  )
  yield* session.turn(stub.script(RemoteHand.shell("true")))
  return yield* Effect.forEach(offsets, (offset) =>
    Effect.gen(function* () {
      const before = proxy.state.bytes
      const answer = yield* session.turn(
        stub.script({ tool: { name: "read", input: { path: "big.txt", offset, limit: 2 } } }),
      )
      return { offset, result: RemoteHand.lastToolResult(answer), transferred: proxy.state.bytes - before }
    }),
  )
})

const mebibyte = 1024 * 1024

it.live("J41 reads a 2 MiB file page by page with the right lines, and the first page does not transfer the file", () =>
  Effect.gen(function* () {
    const pages = yield* pagesOf2MiB([1, 16_001, longLines - 1])
    expect(pages.map((page) => page.result)).toEqual(
      pages.map(
        (page) =>
          `"Read file big.txt, lines ${page.offset}-${page.offset + 1}\\n${[page.offset, page.offset + 1]
            .map((line) => `${line}: line ${String(line).padStart(6, "0")} ${"x".repeat(51)}`)
            .join(
              "\\n",
            )}${page.offset + 1 < longLines ? `\\n[Output truncated. Continue reading with offset: ${page.offset + 2}]` : ""}"`,
      ),
    )
    expect(pages[0]?.transferred).toBeLessThan(mebibyte)
  }),
)

test.todo("J41 a page near the end of a 2 MiB file does not transfer the file", () =>
  live(
    Effect.gen(function* () {
      const pages = yield* pagesOf2MiB([longLines - 1])
      expect(pages[0]?.transferred).toBeLessThan(mebibyte)
    }),
  ))

const outsideWrite = Effect.fnUntraced(function* () {
  const session = yield* RemoteHand.begin(yield* Remote)
  const path = join(RemoteHand.workspace, `outside-${crypto.randomUUID()}.txt`)
  const result = RemoteHand.lastToolResult(
    yield* session.turn(stub.script({ tool: { name: "write", input: { path, content: "outside\n" } } })),
  )
  return { result, written: yield* Effect.promise(() => text(path)) }
})

it.live(
  "J46 a write outside the session's folder is not asked about, also when not interactive, and lands on the sandbox",
  () =>
    Effect.gen(function* () {
      const outcome = yield* outsideWrite()
      expect(outcome.result).toContain("Created file successfully")
      expect(outcome.written).toBe("outside\n")
    }),
)

test.todo("J46 a write outside /workspace is refused by external_directory when the start is not interactive", () =>
  live(
    Effect.gen(function* () {
      const outcome = yield* outsideWrite()
      expect(outcome.result).not.toContain("Created file successfully")
      expect(outcome.written).toBeUndefined()
    }),
  ))

it.live(
  "J50 a read of a file over the sandbox's whole-file limit with no range gives a short answer, and the brain goes on",
  () =>
    Effect.gen(function* () {
      const session = yield* RemoteHand.begin(yield* Remote)
      yield* Effect.promise(() =>
        Bun.write(join(RemoteHand.folder(session.sessionId), "huge.bin"), Buffer.alloc(HandApi.maxFileBytes + 1, 97)),
      )
      const answer = RemoteHand.lastToolResult(
        yield* session.turn(stub.script({ tool: { name: "read", input: { path: "huge.bin" } } })),
      )
      expect(answer).toContain("Read file huge.bin")
      expect(answer.length).toBeLessThan(100_000)
      expect(RemoteHand.lastToolResult(yield* session.turn(stub.script(RemoteHand.shell("echo alive"))))).toBe(
        JSON.stringify("alive\n"),
      )
    }),
)

it.live("J51 a session reads a file that another session wrote on the same sandbox, by the sandbox's path", () =>
  Effect.gen(function* () {
    const opened = yield* Remote
    const first = yield* RemoteHand.begin(opened)
    const second = yield* RemoteHand.begin(opened)
    yield* first.turn(stub.script(RemoteHand.shell("echo shared > f.txt")))
    const answer = yield* second.turn(
      stub.script({ tool: { name: "read", input: { path: join(RemoteHand.folder(first.sessionId), "f.txt") } } }),
    )
    expect(RemoteHand.lastToolResult(answer)).toContain("1: shared")
  }),
)

// oxlint-disable-next-line ren/no-comments -- The limits of a brain, without the caches of this machine that hold the test's own folders.
const confinement = (chats: Effect.Effect<ReadonlyArray<PullChat>>): RenPlugin.ConfinementOf => {
  const real = OpenCodeConfinement.make(Option.some({ chats }), { home: homedir() })
  return (chat) =>
    Effect.map(
      real(chat),
      (found) => found && { ...found, allow: found.allow.filter((prefix) => !RemoteHand.workspace.startsWith(prefix)) },
    )
}

const write = (path: string) => stub.script({ tool: { name: "write", input: { path, content: "scratch\n" } } })

it.live(
  "B20 on a cloud hand the file tools work only in the chat's folder and on saved output, not in /tmp, and a shell command works anywhere",
  () =>
    Effect.gen(function* () {
      const opened = yield* RemoteHand.open(confinement(Effect.succeed([])))
      const first = yield* RemoteHand.begin(opened)
      const second = yield* RemoteHand.begin(opened)
      yield* first.turn(stub.script(RemoteHand.shell("echo first-chat-only > f.txt")))
      const resultOf = (script: StubModel.Script) => second.turn(script).pipe(Effect.map(RemoteHand.lastToolResult))
      const read = (path: string) => resultOf(stub.script({ tool: { name: "read", input: { path } } }))
      const scratch = `/tmp/ren-b20-${crypto.randomUUID()}.txt`
      expect(yield* resultOf(write(scratch))).toContain(
        `works only in its own folder, ${RemoteHand.folder(second.sessionId)}`,
      )
      expect(yield* Effect.promise(() => Bun.file(scratch).exists())).toBe(false)
      const other = yield* read(join(RemoteHand.folder(first.sessionId), "f.txt"))
      expect(other).toContain("its own folder")
      expect(other).not.toContain("first-chat-only")
      expect(yield* read(join(dirname(RemoteHand.workspace), ".ren", "brain.env"))).toContain("its own folder")
      expect(yield* resultOf(stub.script(RemoteHand.shell("cd /tmp && echo went")))).toContain("went")
      const long = yield* resultOf(stub.script(RemoteHand.shell("seq 1 30000")))
      expect(yield* read(/full output saved to ([^\]\\]+)\]/.exec(long)?.[1] ?? "")).toContain("1: 1")
    }),
)

it.live("the whole prompt of a chat on a cloud hand names no temporary folder that its file tools refuse", () =>
  Effect.gen(function* () {
    const opened = yield* RemoteHand.open(confinement(Effect.succeed([])))
    const chat = yield* RemoteHand.begin(opened)
    const script = stub.script()
    yield* chat.send(script)
    const prompt = JSON.stringify((yield* Effect.promise(() => script.called(1))).body)
    expect(prompt).not.toContain(Global.Path.tmp)
    expect(prompt).toContain(`Prefer ${RemoteHand.folder(chat.sessionId)} over generic system temporary directories`)
    expect(prompt).toContain("The file tools work only in the chat folder, not in /tmp.")
  }),
)

it.live("on a person's own computer the file tools of a chat work in every folder", () =>
  Effect.gen(function* () {
    const chats = yield* Ref.make<ReadonlyArray<PullChat>>([])
    const opened = yield* RemoteHand.open(confinement(Ref.get(chats)))
    const chat = yield* RemoteHand.begin(opened)
    yield* Ref.set(chats, [
      {
        id: chat.sessionId,
        agent: null,
        archived: false,
        hand: {
          placement: "device",
          name: "Laptop",
          machineId: Machine.ID.create(),
          generation: 1,
          folder: Hand.Directory.make(RemoteHand.folder(chat.sessionId)),
          canGetKeys: false,
          status: "ready",
          changedAt: DateTime.makeUnsafe(0),
        },
      },
    ])
    const outside = join(yield* RemoteHand.scratch(), "notes.txt")
    yield* chat.turn(write(outside))
    expect(yield* Effect.promise(() => text(outside))).toBe("scratch\n")
  }),
)

test.todo("J51 a session reads another session's file by that session's /workspace/<session> path", () =>
  live(
    Effect.gen(function* () {
      const opened = yield* Remote
      const first = yield* RemoteHand.begin(opened)
      const second = yield* RemoteHand.begin(opened)
      yield* first.turn(stub.script(RemoteHand.shell("echo shared > f.txt")))
      const answer = yield* second.turn(
        stub.script({ tool: { name: "read", input: { path: `${RemoteHand.folder(first.sessionId)}/f.txt` } } }),
      )
      expect(RemoteHand.lastToolResult(answer)).toContain("1: shared")
    }),
  ))

it.live("J52 interrupting one session's turn leaves another session's command running", () =>
  Effect.gen(function* () {
    const opened = yield* Remote
    const first = yield* RemoteHand.begin(opened)
    const second = yield* RemoteHand.begin(opened)
    const dir = yield* RemoteHand.scratch()
    const running = stub.script(
      RemoteHand.shell(`echo $$ > ${dir}/first; while [ ! -e ${dir}/go ]; do sleep 0.01; done; echo first-done`),
    )
    yield* first.send(running)
    const firstPid = yield* Pid.read(join(dir, "first"))
    yield* second.send(stub.script(RemoteHand.shell(`echo $$ > ${dir}/second; exec sleep 60`)))
    const secondPid = yield* Pid.read(join(dir, "second"))
    const own = (yield* opened.harness.sessions).find((state) => String(state.id) === second.sessionId)
    expect(own).toBeDefined()
    if (!own) return
    yield* own.interrupt
    expect(yield* Processes.exits(secondPid)).toBe(true)
    expect(Processes.running(firstPid)).toBe(true)
    yield* Effect.promise(() => Bun.write(join(dir, "go"), ""))
    expect(RemoteHand.lastToolResult(yield* Effect.promise(() => running.called(2)))).toBe(
      JSON.stringify("first-done\n"),
    )
  }),
)

type FileFailure = { readonly _tag: string; readonly path?: string; readonly actual?: string }

const bytesOf = (value: {
  readonly bytes: Uint8Array
  readonly info: { readonly type: string; readonly size: number }
}) => ({
  text: new TextDecoder().decode(value.bytes),
  type: value.info.type,
  size: value.info.size,
})

const encode = (value: string) => new TextEncoder().encode(value)

const fileOperations: ReadonlyArray<
  readonly [
    string,
    (files: EnvironmentFiles.FilesImpl, at: (name: string) => string) => Effect.Effect<unknown, FileFailure>,
  ]
> = [
  ["read a file", (files, at) => files.read(at("f.txt")).pipe(Effect.map(bytesOf))],
  ["read an empty file", (files, at) => files.read(at("empty.txt")).pipe(Effect.map(bytesOf))],
  ["read a range", (files, at) => files.read(at("f.txt"), { offset: 6, length: 5 }).pipe(Effect.map(bytesOf))],
  [
    "read a range after the end",
    (files, at) => files.read(at("f.txt"), { offset: 100, length: 5 }).pipe(Effect.map(bytesOf)),
  ],
  ["read a folder", (files, at) => files.read(at("dir"))],
  ["read a missing path", (files, at) => files.read(at("missing"))],
  ["read a path under a file", (files, at) => files.read(at("f.txt/child"))],
  ["read a link to a file", (files, at) => files.read(at("link-file")).pipe(Effect.map(bytesOf))],
  ["read a link to a folder", (files, at) => files.read(at("link-dir"))],
  ["read a dangling link", (files, at) => files.read(at("dangling"))],
  ["stat a file", (files, at) => files.stat(at("f.txt")).pipe(Effect.map((info) => [info.type, info.size]))],
  ["stat a folder", (files, at) => files.stat(at("dir")).pipe(Effect.map((info) => info.type))],
  ["stat a link to a file", (files, at) => files.stat(at("link-file")).pipe(Effect.map((info) => info.type))],
  ["stat a link to a folder", (files, at) => files.stat(at("link-dir")).pipe(Effect.map((info) => info.type))],
  ["stat a dangling link", (files, at) => files.stat(at("dangling")).pipe(Effect.map((info) => info.type))],
  ["stat a missing path", (files, at) => files.stat(at("missing"))],
  [
    "list a folder",
    (files, at) =>
      files.list(at("dir")).pipe(Effect.map((entries) => entries.toSorted((a, b) => a.name.localeCompare(b.name)))),
  ],
  [
    "list a link to a folder",
    (files, at) => files.list(at("link-dir")).pipe(Effect.map((entries) => entries.map((entry) => entry.name))),
  ],
  [
    "list the tree root",
    (files, at) =>
      files.list(at("")).pipe(Effect.map((entries) => entries.toSorted((a, b) => a.name.localeCompare(b.name)))),
  ],
  ["list a file", (files, at) => files.list(at("f.txt"))],
  ["list a missing path", (files, at) => files.list(at("missing"))],
  ["list a dangling link", (files, at) => files.list(at("dangling"))],
  ["write a new file in new folders", (files, at) => files.write(at("new/deep/w.txt"), encode("written"))],
  ["write an empty file", (files, at) => files.write(at("new/empty.txt"), new Uint8Array())],
  ["write over a file", (files, at) => files.write(at("f.txt"), encode("over"))],
  ["write through a link to a file", (files, at) => files.write(at("link-file"), encode("through"))],
  ["write under a file", (files, at) => files.write(at("f.txt/child"), encode("x"))],
  ["write over a folder", (files, at) => files.write(at("dir"), encode("x"))],
  ["append to a file", (files, at) => files.append(at("f.txt"), encode(" and more"))],
  ["append to a new file", (files, at) => files.append(at("new/a.txt"), encode("first"))],
  ["append in a missing folder", (files, at) => files.append(at("nowhere/a.txt"), encode("x"))],
  ["append to a folder", (files, at) => files.append(at("dir"), encode("x"))],
  ["read back after the writes", (files, at) => files.read(at("f.txt")).pipe(Effect.map(bytesOf))],
  ["make a folder in new folders", (files, at) => files.mkdir(at("made/a/b"))],
  ["make a folder that exists", (files, at) => files.mkdir(at("dir"))],
  ["make a folder over a file", (files, at) => files.mkdir(at("empty.txt"))],
  ["make a folder under a file", (files, at) => files.mkdir(at("empty.txt/x"))],
  ["move a file to a new name", (files, at) => files.move(at("empty.txt"), at("renamed.txt"))],
  ["move a file into a folder", (files, at) => files.move(at("renamed.txt"), at("dir"))],
  ["move a missing path", (files, at) => files.move(at("missing"), at("somewhere"))],
  ["move a folder", (files, at) => files.move(at("made"), at("moved-made"))],
  ["move a link", (files, at) => files.move(at("link-dir"), at("link-moved"))],
  ["remove a file", (files, at) => files.remove(at("new/empty.txt"))],
  ["remove a link", (files, at) => files.remove(at("link-file"))],
  ["remove a folder with files", (files, at) => files.remove(at("dir"))],
  ["remove a missing path", (files, at) => files.remove(at("missing"))],
  ["stat the removed folder", (files, at) => files.stat(at("dir"))],
]

const tree = async (dir: string, prefix = ""): Promise<ReadonlyArray<string>> =>
  (
    await Promise.all(
      (await readdir(join(dir, prefix)))
        .toSorted()
        // oxlint-disable-next-line oxc/no-map-spread -- each entry becomes a list of paths, not a modified object
        .map(async (name) => {
          const path = join(prefix, name)
          const info = await lstat(join(dir, path))
          if (info.isDirectory()) return [`${path}/`, ...(await tree(dir, path))]
          return [`${path}${info.isSymbolicLink() ? "@" : ""}:${info.isFile() ? info.size : 0}`]
        }),
    )
  ).flat()

it.live(
  "I8 each file operation of the ren driver gives the results and errors of OpenCode's local files, on the same tree",
  () =>
    Effect.gen(function* () {
      const opened = yield* Remote
      const sessionId = Session.ID.create()
      yield* opened.memory.set(sessionId, yield* RemoteHand.accessTo(yield* TestHand.url, sessionId))
      const driver = RenWorkspaceDriver.session(opened.hands, sessionId)
      const realLocal = yield* Effect.promise(async () => realpath(await mkdtemp(join(tmpdir(), "ren-files-"))))
      const subjects = {
        remote: { files: driver.overrides, root: RemoteHand.folder(sessionId), real: RemoteHand.folder(sessionId) },
        local: { files: Environment.localFiles, root: realLocal, real: realLocal },
      }
      yield* Effect.promise(() => mkdir(subjects.remote.real, { recursive: true }))
      const setup = async (dir: string) => {
        await mkdir(join(dir, "dir/nested"), { recursive: true })
        await Bun.write(join(dir, "f.txt"), "hello world")
        await Bun.write(join(dir, "empty.txt"), "")
        await Bun.write(join(dir, "dir/nested/n.txt"), "nested")
        await symlink("f.txt", join(dir, "link-file"))
        await symlink("dir", join(dir, "link-dir"))
        await symlink("gone", join(dir, "dangling"))
      }
      yield* Effect.promise(() => Promise.all([setup(subjects.remote.real), setup(subjects.local.real)]))
      const results = yield* Effect.forEach(Object.values(subjects), (subject) =>
        Effect.forEach(fileOperations, (operation) =>
          operation[1](subject.files, (name) => join(subject.root, name)).pipe(
            Effect.map((value) => ({ ok: value })),
            Effect.catch((error) =>
              Effect.succeed({
                error: error._tag,
                path: error.path?.replaceAll(subject.root, "<root>"),
                actual: error.actual,
              }),
            ),
            Effect.map((result) => [operation[0], result] as const),
          ),
        ),
      )
      const [remote, local] = results
      expect(Object.fromEntries(remote ?? [])).toEqual(Object.fromEntries(local ?? []))
      expect(yield* Effect.promise(() => tree(subjects.remote.real))).toEqual(
        yield* Effect.promise(() => tree(subjects.local.real)),
      )
    }),
)
