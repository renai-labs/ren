import { afterAll, expect, test } from "bun:test"
import { CaseList } from "../lib/case-list.js"
import { Causes } from "../lib/causes.js"
import { FaultRun } from "../lib/fault-run.js"
import { FinalCheck } from "../lib/final-check.js"
import { Lane } from "../lib/lane.js"
import { ProcessStack } from "../lib/process-stack.js"
import { ModelProvider } from "../lib/provider/model.js"
import { Wait } from "../lib/wait.js"

// oxlint-disable-next-line ren/no-comments -- Losing a replacement during boot consumes a full boot timeout. Leave room for the next boot within the client's two minutes.
const lane = Lane.make(() => ProcessStack.start({ bootWithin: "30 seconds" }))

const wanted = new RegExp(process.env.CHAOS_CHAINS ?? "", "u")

const chains = CaseList.chains.flatMap((chain) => {
  const first = Causes.recoveries[chain.first]
  const second = Causes.recoveries[chain.second]
  return !chain.impossible && !Causes.chainGapOf(chain) && first && second
    ? [
        {
          ...chain,
          one: first,
          two: second,
          needsHandshake: [chain.first, chain.second].includes("hand reconnects"),
          reconnectsDuringReplacement: first.replacesMachine && chain.second === "hand reconnects",
          needsUpload: chain.second === "sync catches up",
          replacesMachine: first.replacesMachine || second.replacesMachine,
        },
      ]
    : []
})

const selected = chains.filter((chain) => wanted.test(chain.name))

process.stderr.write(`chaos: ${selected.length} of ${chains.length} chains selected with CHAOS_CHAINS\n`)

afterAll(lane.stop)

const writtenAway = async (chat: ProcessStack.Chat) => {
  const turn = await chat.turn([ModelProvider.text("written while Ren was away")])
  await turn.called(1, 60_000)
  expect(await chat.committed()).toBe(false)
}

type Chain = (typeof chains)[number]

const options = { callsHand: false }

const startFirst = async (stack: ProcessStack.Instance, chat: ProcessStack.Chat, chain: Chain) => {
  const operation = chain.one.heldAt?.(chat)
  const rule = operation
    ? stack.renProxy.inject({ operation }, { type: "hold" })
    : (await stack.observeMachine()).hand.inject({ operation: "executor.hello" }, { type: "hold-request" })
  const fault = await chain.one.cause({ stack }, chat, options)
  // oxlint-disable-next-line ren/no-comments -- A person looks at the chat, so its brain loads it again.
  const looked = chain.one.replacesMachine ? chat.open() : Promise.resolve()
  looked.catch(() => undefined)
  if (chain.first === "sync catches up") await writtenAway(chat)
  await fault.seen()
  await fault.heal?.()
  if (chain.first === "hand reconnects") {
    const reconnect = chat.shell().then(
      (shell) => ({ shell }),
      (error: unknown) => ({ error }),
    )
    await Wait.deadline("the brain to reconnect to the executor", 15_000, rule.entered)
    expect(rule.expectApplied().boundary).toBe("before-delivery-held")
    return { rule, looked, reconnect, chat }
  }
  await Wait.deadline("the first recovery to reach Ren", 60_000, rule.committed)
  expect(rule.expectApplied().boundary).toBe("after-commit-held")
  return { rule, looked }
}

test.each(selected.map((chain) => [chain.name, chain] as const))(
  "%s",
  (_name, chain) =>
    lane.use(async (stack) => {
      const chat = await stack.chat()
      await FinalCheck.run(stack, { chats: [chat] })
      const upload = chain.needsUpload ? await stack.chat() : chat
      if (upload !== chat) await FinalCheck.run(stack, { chats: [upload] })
      const { generation } = await stack.machine()
      const started = performance.now()
      const first = await startFirst(stack, chat, chain)

      expect(first.rule.pending(), "the first RPC is still pending at injection").toBe(true)
      const second = await chain.two.cause({ stack }, upload, options)
      if (chain.needsUpload) await writtenAway(upload)
      await second.seen()
      if (chain.reconnectsDuringReplacement) {
        const row = await stack.machine()
        if (!row.binding) throw new Error("The replacement has no executor")
        expect(first.rule.pending()).toBe(true)
        expect(
          await Bun.file(`${row.binding.home}/.ren/brains.json`).exists(),
          "readiness must not record a brain before the held recovery resumes",
        ).toBe(false)
      }
      if (chain.needsUpload) expect(first.rule.pending(), "upload failed before release").toBe(true)
      if (first.reconnect) await checkReconnect(chain, first)
      first.rule.release()
      await second.heal?.()
      await first.looked
      if (chain.two.replacesMachine) await chat.open()
      if (chain.needsUpload) await upload.settled()
      const chats = [...new Set([chat, upload])]
      const check = () => FinalCheck.run(stack, { chats, ...(chain.replacesMachine && { replacedAfter: generation }) })
      if (chain.needsHandshake) await verifyHandshake(stack, check, chain)
      else await check()
      FaultRun.report(chain.name, performance.now() - started)
    }),
  300_000,
)

const verifyHandshake = async (stack: ProcessStack.Instance, check: () => Promise<void>, chain: Chain) => {
  const { hand } = await stack.observeMachine()
  const before = hand.seen.length
  await check()
  const connected = chain.first === "hand reconnects" && (chain.needsUpload || chain.second === "hand reconnects")
  const operation = connected ? "process.spawn" : "executor.hello"
  expect(
    hand.seen.slice(before).some((rpc) => rpc.operation === operation && rpc.status === 200),
    `the brain completed ${operation} on the recovered hand`,
  ).toBe(true)
}

const checkReconnect = async (chain: Chain, first: Awaited<ReturnType<typeof startFirst>>) => {
  if (!first.reconnect) throw new Error("There was no pending shell request")
  if (chain.two.replacesMachine || chain.second === "brain restarts") {
    await Wait.until("the interrupted handshake to lose its caller", 5_000, () =>
      first.rule.pending() ? undefined : true,
    )
    const result = await first.reconnect
    if (!("error" in result)) throw new Error("A shell started despite the interrupted handshake")
    expect(String(result.error)).toContain(`/chat/session/${first.chat.id}/shell answered 502`)
    return
  }
  first.rule.release()
  expect(
    (await Wait.deadline("the executor to accept the pending handshake", 5_000, first.rule.committed)).status,
  ).toBe(200)
  const result = await first.reconnect
  if ("error" in result) throw result.error
  expect(await first.chat.shellOutput(result.shell.id)).toBe("connected\n")
}
