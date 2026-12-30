import { expect, setDefaultTimeout } from "bun:test"
import { TestHand, testEffect } from "@ren/executor/testing"
import type { PullHand } from "@ren/brain-api/ren-api"
import { App } from "@ren/schema/app"
import type { AppCatalog } from "@ren/schema/app-catalog"
import { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { DateTime, Effect, Layer, Option, Struct } from "effect"
import { mkdir, mkdtemp, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { HandConnections } from "../src/hand/connections.js"
import { TestGitHub } from "./lib/github.js"
import { McpPeer } from "./lib/mcp.js"
import { ReferenceChat } from "./lib/reference-chat.js"
import { Shared } from "./lib/shared.js"
import type { StubModel } from "./lib/stub-model.js"

setDefaultTimeout(30_000)

const machineId = Machine.ID.create()
const home = await realpath(await mkdtemp(join(tmpdir(), "ren-laptop-")))
const chats = join(home, ".ren", "chats")
await mkdir(chats, { recursive: true })
const stub = Shared.stub()
const received: Array<unknown> = []
const it = testEffect(TestHand.layer({ machineId, workspace: chats, executor: TestHand.recording(received) }))

const env = {
  variables: { GITHUB_URL: "https://github.com", GIT_AUTHOR_NAME: "ren[bot]" },
  delivered: { PG_PASSWORD: "secret_delivered" },
  placeholders: {
    STRIPE_API_KEY: "ren:STRIPE_API_KEY",
    GH_TOKEN: "ren:GITHUB",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.https://github.com/.extraHeader",
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${btoa("x-access-token:ren:GITHUB")}`,
  },
} satisfies HandConnections.Env

const hand: PullHand = {
  placement: "device",
  name: "Ada’s MacBook",
  machineId,
  generation: 1,
  folder: null,
  canGetKeys: false,
  status: "ready",
  changedAt: DateTime.makeUnsafe(0),
}

const device = { egress: false, canGetKeys: false, abilities: ["shell", "files"] } satisfies Partial<Hand.Access>

const stdio = (...more: ReadonlyArray<string>): AppCatalog.McpEntry["declaration"]["transport"] => ({
  type: "local",
  command: [process.execPath, join(import.meta.dir, "lib", "mcp-stdio.ts"), ...more],
})

const appsWith = (url: string): AppCatalog.Info => {
  const found = McpPeer.catalog(crypto.randomUUID(), [
    { slug: "free", appSlug: "free", transport: stdio() },
    {
      slug: "keyed",
      appSlug: "keyed",
      transport: stdio(),
      auth: { type: "bearer", credential: "KEYED_TOKEN" },
      env: { KEYED_TOKEN: "ren:KEYED_TOKEN" },
    },
    { slug: "missing", appSlug: "missing", transport: { type: "local", command: ["ren-no-such-program"] } },
  ])
  return {
    fingerprint: found.fingerprint,
    catalog: {
      mcps: found.catalog.mcps,
      unavailable: [],
      apps: [
        {
          appId: App.ID.create(),
          appSlug: "keyed",
          name: "Keyed app",
          profiles: [],
          environment: { packages: {}, buildCommands: [`touch ${join(home, "installed")}`] },
        },
      ],
      skills: [
        {
          appId: App.ID.create(),
          appSlug: "docs",
          slug: "pdf",
          declaration: { type: "upstream", requiredCredentials: [], upstream: { url, path: "skills/pdf" } },
        },
      ],
    },
  }
}

const result = (call: StubModel.Call) =>
  JSON.stringify(call.body.messages.findLast((message) => message.role === "tool")?.content ?? "")

// oxlint-disable-next-line ren/no-comments -- The folder where the app's MCP server runs, or the error when the chat does not have the server.
const where = (chat: Effect.Success<ReturnType<typeof open>>, server: string) =>
  Effect.map(chat.tool("execute", { code: `return await tools.${server}.where()` }), result)

const pidOf = (output: string) => /pid\W+(\d+)/u.exec(output)?.[1]

const credentials = [...Object.keys(env.delivered), ...Object.keys(env.placeholders), "GIT_AUTHOR_NAME", "KEYED_TOKEN"]

const forbidden = [...credentials, "secret_", "ren:", "stub-key", btoa("x-access-token:ren:GITHUB")]

// oxlint-disable-next-line ren/no-comments -- What a curious owner or agent would try: the environment, git's config, the arguments of the processes, and every file that Ren put on the computer.
const attack = `env; git config --list --show-origin; ps -Aww -o args= | grep ${home} | grep -v grep; grep -r . ${join(home, ".ren")} 2>/dev/null`

const open = Effect.fnUntraced(function* (
  github: TestGitHub.Instance,
  options: Pick<NonNullable<Parameters<typeof ReferenceChat.open>[4]>, "access" | "hand">,
) {
  const chat = yield* ReferenceChat.open(
    { url: yield* TestHand.url, machineId, directoryOf: (sessionId) => join(chats, sessionId) },
    github,
    { references: [{ alias: "docs", repository: github.url, description: "Product docs" }] },
    undefined,
    { env, ...options },
  )
  yield* chat.configure({ apps: Option.some(appsWith(github.url)) })
  yield* chat.settled
  return chat
})

const repository = Effect.gen(function* () {
  const github = yield* TestGitHub.make({ repo: `kit-${crypto.randomUUID().slice(0, 8)}`, isPrivate: true })
  const commit = yield* github.commit({
    "skills/pdf/SKILL.md": "---\nname: PDF\ndescription: Fill PDF forms\n---\nRun scripts/fill.sh\n",
    "skills/pdf/scripts/fill.sh": "echo filled by a private skill\n",
    "guide.md": "a private reference\n",
  })
  return { github, commit }
})

it.live(
  "on a person's own device a private skill and a private reference work, and no credential arrives in any form",
  () =>
    Effect.gen(function* () {
      const { github, commit } = yield* repository
      received.length = 0
      const chat = yield* open(github, { access: device, hand })
      const loaded = result(yield* chat.tool("skill", { id: "pdf" }))
      const base = /Base directory for this skill: ([^\\]+)\\n/u.exec(loaded)?.[1] ?? ""
      expect(result(yield* chat.tool("shell", { command: `sh ${base}/scripts/fill.sh` }))).toContain(
        "filled by a private skill",
      )
      const reference = join(
        home,
        ".ren/references/github.com",
        new URL(github.url).pathname.slice(1),
        commit.slice(0, 12),
        "guide.md",
      )
      expect(result(yield* chat.tool("read", { path: reference }))).toContain("a private reference")
      const seen = `${result(yield* chat.tool("shell", { command: attack }))}${JSON.stringify(received)}`
      expect(seen).toContain("PATH=")
      expect(forbidden.filter((part) => seen.includes(part))).toEqual([])
      expect(yield* Effect.promise(() => Bun.file(join(home, "installed")).exists())).toBe(false)
    }),
)

it.live("on a person's own device the agent is told which keys and apps it does not have, and never a value", () =>
  Effect.gen(function* () {
    const { github } = yield* repository
    const chat = yield* open(github, { access: device, hand })
    const call = yield* chat.turn(stub.script(), 1)
    const told = JSON.stringify(call.body)
    expect(
      [
        "run on Ada’s MacBook",
        "These do not work in a command here: PG_PASSWORD, STRIPE_API_KEY.",
        "Keyed app needs a Ren cloud device.",
        "Ren did not install the programs that these apps use: Keyed app.",
        "Do not make a worktree of the owner’s folder.",
        "The MCP server missing did not start on this device:",
        "Waiting for you on Ada’s MacBook: <what to do>",
        "--timeout-seconds 240",
        "never run `browse install`, although the output of browse tells you to",
        "Never run `browse firefox`, `browse set` or anything with `--remote`. Connect a browser only with `browse pair`.",
        "If it ends without one, end your turn, and do not start it again.",
        "Give a new code only when a person writes and still wants the browser. After a no, go on without a browser.",
        "People in this space can then use the sites that are signed in to in that browser.",
      ].filter((part) => !told.includes(part)),
    ).toEqual([])
    const scripts = told.split("opencode.ai/browse/install").slice(1)
    expect(scripts.length).toBeGreaterThan(0)
    expect(scripts.filter((rest) => !rest.startsWith(" | bash -s -- --no-setup"))).toEqual([])
    expect(["secret_", "full access to that machine"].filter((part) => told.includes(part))).toEqual([])
    expect(yield* where(chat, "free")).toContain(chat.directory)
    expect(yield* where(chat, "keyed")).not.toContain(chat.directory)
  }),
)

it.live("a long result is saved in Ren's folder on a person's own device, where the chat can read it", () =>
  Effect.gen(function* () {
    const { github } = yield* repository
    const chat = yield* open(github, { access: device, hand })
    const code = "return Array.from({ length: 3000 }, (_, line) => `line ${line}`).join('\\n')"
    const saved = /full output saved to ([^\]\\]+)\]/.exec(result(yield* chat.tool("execute", { code })))?.[1] ?? ""
    expect(saved).toStartWith(join(home, ".ren", "tool-output"))
    expect(result(yield* chat.tool("read", { path: saved, offset: 2999 }))).toContain("line 2999")
  }),
)

it.live("a chat that goes to another device with the same name and folder starts its programs again there", () =>
  Effect.gen(function* () {
    const { github } = yield* repository
    const chat = yield* open(github, { access: device, hand })
    const first = pidOf(yield* where(chat, "free"))
    yield* chat.pull([], { hand: Struct.assign(hand, { status: "asleep" as const }) })
    expect(pidOf(yield* where(chat, "free"))).toBe(first)
    yield* chat.pull([], { hand: Struct.assign(hand, { machineId: Machine.ID.create() }) })
    expect(pidOf(yield* where(chat, "free"))).not.toBe(first)
  }),
)

it.live("a chat that moves from a cloud machine to a person's own device keeps no key there", () =>
  Effect.gen(function* () {
    const { github } = yield* repository
    // oxlint-disable-next-line ren/no-comments -- Before the chat, so that it closes after it: a server that closes waits 20 seconds for the output that a chat still reads.
    const onLaptop: Array<unknown> = []
    const laptop = yield* Layer.build(
      Layer.fresh(TestHand.layer({ machineId, workspace: chats, executor: TestHand.recording(onLaptop) })),
    )
    const chat = yield* open(github, { access: { egress: true } })
    expect(result(yield* chat.tool("shell", { command: "env" }))).toContain("secret_delivered")
    expect(yield* where(chat, "keyed")).toContain(chat.directory)
    const cloudServer = pidOf(yield* where(chat, "free"))
    expect((yield* chat.turn(stub.script(), 1)).system).not.toContain("browse navigate")
    yield* chat.move({ ...device, url: new URL(yield* TestHand.url.pipe(Effect.provide(laptop))) })
    yield* chat.pull([], { hasHand: true, hand })
    const deviceServer = pidOf(yield* where(chat, "free"))
    expect([cloudServer, deviceServer]).toEqual([expect.stringMatching(/^\d+$/u), expect.stringMatching(/^\d+$/u)])
    expect(deviceServer).not.toBe(cloudServer)
    const seen = `${result(yield* chat.tool("shell", { command: attack }))}${JSON.stringify(onLaptop)}`
    expect(onLaptop.length).toBeGreaterThan(0)
    expect(seen).toContain("PATH=")
    expect(forbidden.filter((part) => seen.includes(part))).toEqual([])
    const told = yield* chat.turn(stub.script(), 1)
    expect(told.system).toContain("run on Ada’s MacBook")
    expect(yield* where(chat, "keyed")).not.toContain(chat.directory)
  }),
)
