import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { FinalCheck } from "../lib/final-check.js"
import { Platform } from "../lib/platform.js"
import { PostgresContainer } from "../lib/postgres.js"
import { ProcessStack } from "../lib/process-stack.js"
import { ModelProvider } from "../lib/provider/model.js"
import { Process } from "../lib/process.js"
import { Wait } from "../lib/wait.js"

const lane: { postgres?: PostgresContainer.Instance; stack?: ProcessStack.Instance } = {}

const started = () => {
  if (!lane.postgres || !lane.stack) throw new Error("the lane did not start")
  return { postgres: lane.postgres, stack: lane.stack }
}

describe.skipIf(Platform.docker !== undefined)("Postgres of a real server", () => {
  beforeAll(async () => {
    lane.postgres = await PostgresContainer.start()
    lane.stack = await ProcessStack.start({ databaseUrl: lane.postgres.url })
    await lane.stack.chat()
    await FinalCheck.run(lane.stack)
  }, 300_000)

  afterAll(async () => {
    try {
      await lane.stack?.dispose()
    } finally {
      await lane.postgres?.dispose()
    }
  })

  test("a turn finishes while Postgres is down, and Ren saves it when Postgres is back", async () => {
    const { postgres, stack } = started()
    const [chat] = stack.chats
    if (!chat) throw new Error("the lane has no chat")
    const running = chat.waitingCommand()
    const turn = await chat.turn([running.step, ModelProvider.text("done with no database")])
    await stack.reaches(running.marker)
    await postgres.stop()
    try {
      expect(await stack.ren.reads()).not.toBe(200)
      await running.release()
      await turn.called(2)
    } finally {
      await postgres.start()
    }
    await FinalCheck.run(stack)
  }, 300_000)

  test("a cut ends the connections of Ren, and Ren connects again", async () => {
    const { postgres, stack } = started()
    const { name, testConnection } = stack.database
    expect(await postgres.cutAll(name, testConnection)).toBeGreaterThan(0)
    await FinalCheck.run(stack)
  }, 300_000)

  test("a server that fails to start leaves no test database", async () => {
    const { postgres, stack } = started()
    const databases = () => stack.sql`select datname from pg_database order by datname`
    const before = await databases()
    await expect(
      ProcessStack.start({ databaseUrl: postgres.url, entries: { server: "missing-server.ts" } }),
    ).rejects.toThrow("the Ren server exited")
    expect(await databases()).toEqual(before)
  }, 60_000)

  test("interrupting a frozen Postgres releases the lane and removes only its container", async () => {
    const { postgres, stack } = started()
    await postgres.freeze()
    expect(await stack.ren.reads()).toBe("silent")
    await Wait.deadline("cleanup after a freeze", 30_000, Process.interrupt())
    expect(
      Bun.spawnSync(["docker", "container", "inspect", postgres.id], { stdout: "ignore", stderr: "ignore" }).exitCode,
    ).not.toBe(0)
    await stack.dispose()
    await postgres.dispose()
  }, 40_000)
})
