import { afterAll, beforeAll, expect, test } from "bun:test"
import { Clock } from "../lib/clock/clock.js"
import { FaultRun } from "../lib/fault-run.js"
import { FinalCheck } from "../lib/final-check.js"
import { ProcessStack } from "../lib/process-stack.js"
import { ModelProvider } from "../lib/provider/model.js"
import { Wait } from "../lib/wait.js"

const clock = await Clock.make()

const lanes: Array<ProcessStack.Instance> = []
const interrupted = { marker: "", error: FaultRun.aborted }

const laneAt = (index: number) => {
  const lane = lanes[index]
  if (!lane) throw new Error(`lane ${index} did not start`)
  return lane
}

beforeAll(async () => {
  const brain = await clock.entry(ProcessStack.entries.brain)
  lanes.push(await ProcessStack.start())
  lanes.push(await ProcessStack.start({ entries: { brain } }))
}, 300_000)

afterAll(async () => {
  await Promise.all(lanes.map((lane) => lane.dispose()))
  await clock.dispose()
})

test("two lanes run at one time, and a stopped server in one does not reach the other", async () => {
  const first = laneAt(0)
  const second = laneAt(1)
  await Promise.all([first.chat(), second.chat()])
  await Promise.all([FinalCheck.run(first), FinalCheck.run(second)])
  await first.ren.crash()
  await expect(fetch(`${first.url}/health`)).rejects.toThrow()
  await FinalCheck.run(second)
  await first.ren.start()
  await FinalCheck.run(first)
}, 300_000)

test("a process brain that is killed during a command starts again and finishes the turn", async () => {
  const stack = laneAt(0)
  const chat = await stack.chat()
  const running = chat.waitingCommand()
  const turn = await chat.turn([running.step, ModelProvider.text("after the crash")])
  await stack.reaches(running.marker)
  await stack.brain.comesBack(await stack.brain.crash())
  await running.release()
  await turn.called(2, 60_000)
  expect((await stack.machine()).generation).toBe(1)
  interrupted.marker = running.marker
  await FinalCheck.run(stack, { interrupted })
}, 300_000)

test("a machine that is lost comes back as the next generation, and Ren refuses the old one", async () => {
  const stack = laneAt(0)
  await stack.loseMachine()
  await Promise.all(stack.chats.map((chat) => chat.open()))
  await FinalCheck.run(stack, { replacedAfter: 1, interrupted })
}, 300_000)

test("two brains of one space are alive at one time, and only the new one can write to Ren", async () => {
  const stack = laneAt(0)
  const chat = await stack.chat()
  await FinalCheck.run(stack, { chats: [chat] })
  const { generation } = await stack.machine()
  const old = await stack.splitBrain()
  expect(await old.state()).toBe(200)
  await stack.loseMachine()
  await Promise.all(stack.chats.map((each) => each.open()))
  await FinalCheck.run(stack, { replacedAfter: generation, interrupted })
  expect(await old.retired()).toBe(503)
  expect(old.isRunning()).toBe(true)
}, 300_000)

test("the checkpoint observer sees no recovery while a commit is held and sends nothing to the brain", async () => {
  const stack = laneAt(0)
  const chat = await stack.chat()
  await FinalCheck.run(stack, { chats: [chat] })
  const proxies = await stack.observeMachine()
  const hold = stack.renProxy.inject(
    { operation: new RegExp(`${chat.id}/uploads/\\d+/commit$`, "u") },
    { type: "hold-request" },
  )
  await chat.turn([ModelProvider.text("saved only after commit")])
  await Wait.deadline("the save to reach the commit", 30_000, hold.entered)
  expect(await chat.committed()).toBe(false)
  const before = proxies.brain.seen.length
  hold.release()
  await chat.settled()
  expect(proxies.brain.seen.length).toBe(before)
  expect(await chat.committed()).toBe(true)
}, 120_000)

test("a brain whose clock is three hours ahead refuses Ren's tokens, and works when the clock is right again", async () => {
  const stack = laneAt(1)
  expect(await stack.brainAnswers()).toBe(200)
  clock.jump(3 * 3_600_000)
  expect(await stack.brainAnswers()).toBe(401)
  clock.jump(-3 * 3_600_000)
  await FinalCheck.run(stack)
}, 300_000)
