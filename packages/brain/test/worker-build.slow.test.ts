import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { Schema } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, relative } from "node:path"
import { WorkerBuild } from "../cloudflare/build.js"
import { Shared } from "./lib/shared.js"
import { TestBrain } from "./lib/test-brain.js"

setDefaultTimeout(180_000)

const state = { out: "", built: { main: "", config: "", bytes: 0 } }
beforeAll(async () => {
  state.out = await mkdtemp(join(tmpdir(), "ren-worker-"))
  state.built = await WorkerBuild.build(state.out)
}, 180_000)
afterAll(() => rm(state.out, { recursive: true, force: true }))

const Profile = Schema.fromJsonString(
  Schema.Struct({
    nodes: Schema.Array(Schema.Struct({ id: Schema.Int, callFrame: Schema.Struct({ functionName: Schema.String }) })),
    samples: Schema.Array(Schema.Int),
    timeDeltas: Schema.Array(Schema.Int),
  }),
)

test("the worker for Cloudflare stays below 13 MB, with one byte for each character", async () => {
  const source = await Bun.file(state.built.main).text()
  expect(state.built.bytes).toBe(source.length)
  expect(state.built.bytes).toBeLessThan(13_000_000)
})

test("the worker's modules load in a fraction of the 1 second that Cloudflare allows", async () => {
  const file = join(state.out, "startup.cpuprofile")
  await Bun.$`${WorkerBuild.wrangler} check startup --args=--no-bundle --outfile ${file}`
    .cwd(dirname(state.built.config))
    .quiet()
  const profile = Schema.decodeUnknownSync(Profile)(await Bun.file(file).text())
  const waiting = new Set(
    profile.nodes
      .filter((node) => ["(idle)", "(program)"].includes(node.callFrame.functionName))
      .map((node) => node.id),
  )
  const busyMs =
    profile.samples.reduce((sum, id, index) => (waiting.has(id) ? sum : sum + (profile.timeDeltas[index] ?? 0)), 0) /
    1000
  expect(busyMs).toBeLessThan(300)
})

test("the built worker runs a chat with a subagent", async () => {
  const shared = await Shared.make({ worker: relative(WorkerBuild.root, state.built.main) })
  const stub = Shared.stub()
  const opened = await TestBrain.make(shared, Shared.access())
  await opened.start()
  const child = stub.script({ reply: "from the subagent" })
  const parent = stub.script({
    tool: { name: "subagent", input: { agent: "general", description: "look", prompt: `${child.marker} look` } },
  })
  await opened.prompt(`${parent.marker} go`)
  await child.called()
  await opened.opencode.experimental.session.wait({ sessionID: opened.id })
  expect(TestBrain.kinds(await opened.messages())).toContain("idle:succeeded")
  await shared.dispose()
})
