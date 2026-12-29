import { afterAll, expect, test } from "bun:test"
import { Brain } from "@ren/schema/brain"
import { TestHand } from "@ren/executor/testing"
import { HandToken } from "@ren/hand-api/hand-token"
import { Effect, Option } from "effect"
import { Machine } from "@ren/schema/machine"
import { ExecutorAdapter } from "../lib/adapters/executor.js"
import { Clock } from "../lib/clock/clock.js"
import { ExecutorDriver } from "../lib/drivers/executor.js"

const clock = await Clock.make()
const machineId = Machine.ID.create()

const jumping = await ExecutorAdapter.localProcess({
  label: "clock-jumping",
  machineId,
  entry: await clock.entry(ExecutorAdapter.mainPath),
})
const steady = await ExecutorAdapter.localProcess({ label: "clock-steady", machineId })

afterAll(async () => {
  await Promise.all([jumping.dispose(), steady.dispose()])
  await clock.dispose()
})

const call = async (url: string, token: string) => {
  const driver = await ExecutorDriver.connect(url, token)
  const exit = await driver.run(driver.client["files.stat"]({ path: "." }))
  await driver.dispose()
  return ExecutorDriver.errorTag(exit)
}

test("a clock that jumps expires a token in that process only, and a jump back makes the token valid again", async () => {
  const brain = Brain.ID.create()
  const token = await ExecutorAdapter.token(machineId, brain, 600_000)
  const claims = Option.getOrThrow(await Effect.runPromise(HandToken.verify([TestHand.keys.publicKey], token)))
  expect(claims).toMatchObject({
    typ: "hand",
    machine: machineId,
    generation: 1,
    brain,
    brainGeneration: 1,
    iat: expect.any(Number),
  })
  expect(await call(jumping.url(), token)).toBe("success")
  clock.jump(3_600_000)
  expect(await call(jumping.url(), token)).toBe("UnauthorizedError")
  expect(await call(steady.url(), token)).toBe("success")
  clock.jump(-3_600_000)
  expect(await call(jumping.url(), token)).toBe("success")
})

test("a process that is frozen during the jump wakes at the later time", async () => {
  const token = await ExecutorAdapter.token(machineId, Brain.ID.create(), 600_000)
  await jumping.freeze()
  clock.jump(3_600_000)
  await jumping.thaw()
  expect(await call(jumping.url(), token)).toBe("UnauthorizedError")
})
