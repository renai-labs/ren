import { afterAll, describe, test } from "bun:test"
import { CaseList } from "../lib/case-list.js"
import { Causes } from "../lib/causes.js"
import { Clock } from "../lib/clock/clock.js"
import { FaultRun } from "../lib/fault-run.js"
import { FinalCheck } from "../lib/final-check.js"
import { Lane } from "../lib/lane.js"
import { Owned } from "../lib/owned.js"
import { Platform } from "../lib/platform.js"
import { PostgresContainer } from "../lib/postgres.js"
import { ProcessStack } from "../lib/process-stack.js"
import { ModelProvider } from "../lib/provider/model.js"

const lane = Lane.make(() =>
  Owned.start(async (owned) => {
    const clock = async () => owned.adopt(await Clock.make(), (each) => each.dispose())
    const clocks = { brain: await clock(), hand: await clock(), ren: await clock() }
    const postgres = owned.adopt(await PostgresContainer.start(), (each) => each.dispose())
    const options = {
      databaseUrl: postgres.url,
      entries: {
        server: await clocks.ren.entry(ProcessStack.entries.server),
        brain: await clocks.brain.entry(ProcessStack.entries.brain),
        hand: await clocks.hand.entry(ProcessStack.entries.hand),
      },
    }
    const stack = owned.adopt(await ProcessStack.start(options), (each) => each.dispose())
    return { clocks, postgres, stack }
  }),
)

const wanted = new RegExp(process.env.CHAOS_FAULTS ?? "command running$", "u")

const cases = CaseList.singles.filter(FaultRun.isBuilt).flatMap((each) => {
  const cause = Causes.own[each.cause]
  return each.machines === "process with its own hand" && cause ? [{ each, cause }] : []
})

const selected = cases.filter((found) => wanted.test(found.each.name))

process.stderr.write(`chaos: ${selected.length} of ${cases.length} single faults selected; CHAOS_FAULTS=. runs all\n`)

describe.skipIf(Platform.docker !== undefined)("one fault on a process brain with its own hand", () => {
  afterAll(lane.stop)

  test.todo(
    "while a save of one chat waits for Ren, the other chats of the brain take messages: today they wait for the same lock",
    () =>
      lane.use(async (at) => {
        const other = await at.stack.chat()
        await FinalCheck.run(at.stack, { chats: [other] })
        const saving = await FaultRun.moments.syncing(at.stack)
        await other.turn([ModelProvider.text("taken")], 20_000)
        await saving.leave()
      }),
    300_000,
  )

  for (const { each, cause } of selected) {
    const bug = Causes.bugs[`${each.cause}, ${each.moment}`]
    const run = bug ? test.todo : test
    run(bug ? `${each.name}: ${bug}` : each.name, () => lane.use((at) => FaultRun.run(at, each, cause)), 300_000)
  }
})
