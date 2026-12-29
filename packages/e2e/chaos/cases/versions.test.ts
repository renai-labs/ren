import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { MachineBundle } from "../lib/machine-bundle.js"
import { ProcessStack } from "../lib/process-stack.js"
import { ModelProvider } from "../lib/provider/model.js"

const old = process.env.CHAOS_OLD_VERSION

const running: Array<ProcessStack.Instance> = []

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  await Promise.all(running.splice(0).map((stack) => stack.dispose()))
  await Promise.all(cleanups.splice(0).map((clean) => clean()))
})

const changed = new Set((process.env.CHAOS_CHANGED_PROGRAMS ?? "").split(","))

const mixes = [
  { name: "a new server with a machine that has the old brain and hand", parts: ["brain", "hand"] },
  { name: "an old server, after a revert, with a machine that has the new brain and hand", parts: ["server"] },
  { name: "a new brain with an old hand", parts: ["hand"] },
  { name: "an old brain with a new hand", parts: ["brain"] },
] as const

const turnWithCommand = async (stack: ProcessStack.Instance) => {
  const chat = await stack.chat()
  const command = chat.command("echo ran-$((40 + 2))")
  const turn = await chat.turn([command.step, ModelProvider.text("done")], 400_000)
  const answered = await turn.called(2, 120_000)
  expect(answered.toolResults).toContain("ran-42")
  expect(await stack.ran(command.marker)).toBe(1)
  await chat.settled()
  const messages = await chat.live()
  expect(messages.at(-1)).toMatchObject({ type: "idle", outcome: "succeeded" })
  expect(messages.filter((message) => message.type === "user").map((message) => message.id)).toEqual(chat.sent)
  expect(await chat.saved()).toEqual(messages)
}

describe.skipIf(!old)("old code with new code", () => {
  const before = old ?? ""

  for (const mix of mixes) {
    const run = mix.parts.some((part) => changed.has(part)) ? test : test.skip
    run(
      `${mix.name} runs a turn with a command, and Ren saves it`,
      async () => {
        const programs = await ProcessStack.entriesOf(before)
        for (const part of mix.parts) expect(programs[part]).toStartWith(path.join(before, "packages"))
        const entries = Object.fromEntries(mix.parts.map((part) => [part, programs[part]]))
        running.push(await ProcessStack.start({ entries }))
        const [stack] = running
        if (!stack) throw new Error("the lane did not start")
        await turnWithCommand(stack)
        expect([await stack.brain.pids(), await stack.hand.pids()].map((pids) => pids.length)).toEqual([1, 1])
      },
      300_000,
    )
  }

  const oldBundles = process.env.CHAOS_OLD_BUNDLES ?? ""
  const newBundles = process.env.CHAOS_NEW_BUNDLES ?? ""
  const bundled = [
    {
      name: "an old start program with the new bundle",
      start: { source: before, bundles: oldBundles },
      bundle: newBundles,
    },
    {
      name: "the new start program with an old bundle",
      start: { source: ProcessStack.root, bundles: newBundles },
      bundle: oldBundles,
    },
  ]

  test.each(bundled.map((mix) => [mix.name, mix] as const))(
    "%s starts the brain and the hand, and they run a turn with a command",
    async (_name, mix) => {
      const bucket = MachineBundle.serve(mix.bundle)
      cleanups.push(bucket.stop)
      const built = await MachineBundle.read(mix.bundle, bucket.url)
      const programs = await mkdtemp(path.join(os.tmpdir(), "ren-chaos-machine-"))
      cleanups.push(() => rm(programs, { recursive: true, force: true }))
      const entries = await MachineBundle.entries(programs, mix.start, built)
      const stack = await ProcessStack.start({ entries, bootWithin: "6 minutes" })
      running.push(stack)
      await turnWithCommand(stack)
      expect(await stack.running(path.join(programs, "start.js"))).toHaveLength(1)
      const brain = built.downloads.find((each) => each.kind === "brain")?.tree
      const executor = built.downloads.find((each) => each.kind === "executor")?.tree
      // oxlint-disable-next-line ren/no-comments -- The path that every start program runs, old or new. Only a bundle has this file.
      expect(await stack.running(`/code/brain/${brain}/packages/cell/src/bun.ts`)).toHaveLength(1)
      expect(await stack.running(`/code/executor/${executor}/packages/executor/src/main.ts`)).toHaveLength(1)
    },
    900_000,
  )
})
