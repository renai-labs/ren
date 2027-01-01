import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { TestHand } from "@ren/executor/testing"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import type { Models } from "@ren/schema/models"
import { Session } from "@ren/schema/session"
import { Effect, ManagedRuntime } from "effect"
import { mkdtemp, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { FakeRen } from "./lib/ren.js"
import { Shared } from "./lib/shared.js"
import type { StubModel } from "./lib/stub-model.js"
import { TestBrain } from "./lib/test-brain.js"

setDefaultTimeout(180_000)

const stub = Shared.stub()

const claude: Models.Access = {
  endpoints: [
    {
      id: "anthropic",
      protocol: "anthropic-messages",
      baseUrl: stub.url,
      apiKey: Shared.apiKey("sk-of-the-brain"),
      models: [
        {
          id: "stub-claude",
          type: "chat",
          protocol: "anthropic-messages",
          runtime: "claude",
          limit: { context: 100_000, output: 4000 },
        },
      ],
    },
  ],
}

const device = async () => {
  const machineId = Machine.ID.create()
  const workspace = await realpath(await mkdtemp(join(tmpdir(), "ren-device-")))
  const runtime = ManagedRuntime.make(TestHand.layer({ machineId, workspace }))
  return { machineId, workspace, url: await runtime.runPromise(TestHand.url), stop: () => runtime.dispose() }
}

type Device = Awaited<ReturnType<typeof device>>

// oxlint-disable-next-line ren/no-comments -- The worker in Wrangler, `claude` in the image of the deploy, and the tools on an executor. Needs Docker.
describe.skipIf(process.env.BRAIN_RUNTIME !== "wrangler")("a brain on Cloudflare with a Claude model", () => {
  let shared: Shared.Runtime
  beforeAll(async () => {
    shared = await Shared.make({ worker: "src/durable-object/worker.ts", containers: true })
  }, 400_000)
  afterAll(() => shared.dispose())

  const chatOn = async (target: Device) => {
    const chat = await TestBrain.make(shared)
    const sessionId = Session.ID.make(chat.id)
    const directory = join(target.workspace, sessionId)
    shared.ren.answer(sessionId, async () => ({
      type: "access",
      access: await Effect.runPromise(
        TestHand.access({
          url: target.url,
          machineId: target.machineId,
          brain: Brain.ofSession(sessionId),
          directory,
          lifetimeMs: 3_600_000,
          generation: 1,
        }),
      ),
    }))
    expect((await chat.models(claude, await FakeRen.brainToken(chat.brainId))).status).toBe(204)
    const started = await chat.brain("/ren/sessions", {
      sessionId,
      harness: "opencode",
      interactive: false,
      directory,
      model: { endpointId: "anthropic", modelId: "stub-claude" },
    })
    expect(started.status).toBe(200)
    const turn = async (script: StubModel.Script, calls: number) => {
      const sent = await chat.brain(`/ren/sessions/${sessionId}/messages`, {
        messageId: Session.MessageID.create(),
        prompt: { text: `${script.marker} go` },
        sender: { userId: "user_1" },
      })
      expect(sent.status).toBe(200)
      const last = await script.called(calls)
      await chat.opencode.experimental.session.wait({ sessionID: chat.id })
      return last
    }
    return { chat, directory, turn }
  }

  const write = (text: string) => ({
    tool: { name: "shell", input: { command: `echo ${text} > made.txt && cat made.txt` } },
  })

  const ended = { isPassed: false }

  afterEach(async () => {
    if (!ended.isPassed) process.stderr.write(await shared.logs())
    ended.isPassed = false
  })

  test("runs its tools on a cloud machine, with the key of the brain", async () => {
    const machine = await device()
    const opened = await chatOn(machine)
    const last = await opened.turn(stub.script(write("on-the-cloud-machine")), 2)
    expect(JSON.stringify(last.body.messages.at(-1))).toContain("on-the-cloud-machine")
    expect(last.authorization).toBe("Bearer sk-of-the-brain")
    expect(last.headers.get("user-agent")).toContain("claude-cli")
    expect(await Bun.file(join(opened.directory, "made.txt")).text()).toBe("on-the-cloud-machine\n")
    await machine.stop()
    ended.isPassed = true
  })

  test("runs its tools on a laptop, and still answers when the laptop sleeps", async () => {
    const laptop = await device()
    const opened = await chatOn(laptop)
    await opened.turn(stub.script(write("on-the-laptop")), 2)
    expect(await Bun.file(join(opened.directory, "made.txt")).text()).toBe("on-the-laptop\n")
    await laptop.stop()
    const asleep = await opened.turn(stub.script(write("never")), 2)
    expect(JSON.stringify(asleep.body.messages.at(-1))).toContain("does not answer")
    await opened.turn(stub.script({ reply: "still here" }), 1)
    expect(JSON.stringify(await opened.chat.messages())).toContain("still here")
    ended.isPassed = true
  })
})
