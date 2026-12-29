import { afterAll, expect, test } from "bun:test"
import { CaseList } from "../lib/case-list.js"
import { Causes } from "../lib/causes.js"
import { EgressLane } from "../lib/egress-lane.js"
import { FaultRun } from "../lib/fault-run.js"
import { FinalCheck } from "../lib/final-check.js"
import { Lane } from "../lib/lane.js"
import { Owned } from "../lib/owned.js"
import { ProcessStack } from "../lib/process-stack.js"
import { ModelProvider } from "../lib/provider/model.js"

const lane = Lane.make(() =>
  Owned.start(async (owned) => {
    const egress = owned.adopt(await EgressLane.start(), (each) => each.dispose())
    const stack = owned.adopt(await ProcessStack.start({ egress }), (each) => each.dispose())
    return { egress, stack }
  }),
)

afterAll(lane.stop)

test(
  "the brain holds a placeholder, and the model gets the key that the egress puts in",
  () =>
    lane.use(async ({ stack }) => {
      const chat = await stack.chat()
      const command = chat.command(`env | grep -c 'stub-key'`)
      const turn = await chat.turn([command.step, ModelProvider.text("done")])
      const answered = await turn.called(2, 120_000)
      expect(answered.key).toBe("stub-key")
      expect(answered.toolResults).toStartWith("0")
      await FinalCheck.run(stack, { chats: [chat] })
    }),
  600_000,
)

test(
  "with a crashed egress the brain's next call reaches neither the model nor Ren",
  () =>
    lane.use(async ({ egress, stack }) => {
      const chat = await stack.chat()
      const running = chat.waitingCommand()
      const turn = await chat.turn([running.step, ModelProvider.text("after the egress")])
      await stack.reaches(running.marker)
      const unreached = egress.tunnel.watch("unreached")
      await egress.crash()
      const through = stack.renProxy.seen.length
      await running.release()
      await unreached()
      expect(turn.calls).toHaveLength(1)
      expect(stack.renProxy.seen).toHaveLength(through)
      await egress.start()
      await FinalCheck.run(stack, { chats: [chat] })
    }),
  300_000,
)

const wanted = new RegExp(process.env.CHAOS_FAULTS ?? "command running$", "u")

const cases = CaseList.singles.filter(FaultRun.isBuilt).flatMap((each) => {
  const cause = Causes.ofEgress[each.cause]
  return each.machines === "process with its own hand" && cause ? [{ each, cause }] : []
})

const selected = cases.filter((found) => wanted.test(found.each.name))

process.stderr.write(`chaos: ${selected.length} of ${cases.length} faults of the egress selected\n`)

test.each(selected.map((found) => [found.each.name, found] as const))(
  "%s",
  (_name, { each, cause }) => lane.use((at) => FaultRun.run(at, each, cause)),
  300_000,
)
