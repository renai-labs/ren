import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { Platform } from "../lib/platform.js"
import { PostgresContainer } from "../lib/postgres.js"
import { ModelProvider } from "../lib/provider/model.js"
import { RealStack } from "../lib/real-stack.js"

const lane: { postgres?: PostgresContainer.Instance; stack?: RealStack.Instance } = {}

const started = () => {
  if (!lane.postgres || !lane.stack) throw new Error("the lane did not start")
  return { postgres: lane.postgres, stack: lane.stack }
}

describe.skipIf(Platform.wrangler !== undefined || Platform.docker !== undefined)(
  "the lines of a Durable Object brain with a cloud hand",
  () => {
    beforeAll(async () => {
      lane.postgres = await PostgresContainer.start()
      lane.stack = await RealStack.start({ hands: [{ label: "links" }], databaseUrl: lane.postgres.url })
    }, 300_000)

    afterAll(async () => {
      try {
        await lane.stack?.dispose()
      } finally {
        await lane.postgres?.dispose()
      }
    })

    test("a slow line to the hand delivers the whole output of a command", async () => {
      const { stack } = started()
      const link = stack.sandbox("links").link()
      const session = await stack.session()
      const delayed = link.watch("delayed")
      link.shape({ latencyMs: 100, jitterMs: 100, bytesPerSecond: 50_000 })
      const output = await session.tool("shell", { command: "seq 1 2000" })
      await delayed(1_000)
      link.shape({})
      expect(output.trim().split("\n")).toEqual(Array.from({ length: 2000 }, (_, index) => String(index + 1)))
    }, 600_000)

    test("a chat that is written while the line to Ren is cut is saved when the line is back", async () => {
      const { stack } = started()
      const session = await stack.session()
      await session.ask("hello")
      const refused = stack.renLink.watch("refused")
      const turn = await session.turn([ModelProvider.text("one two", { hold: true })])
      await turn.called(1)
      stack.renLink.refuse(true)
      stack.renLink.cut()
      turn.release()
      await session.idle(60_000)
      await refused()
      stack.renLink.refuse(false)
      await session.synced()
    }, 600_000)

    test("a chat goes on after Postgres stopped and started", async () => {
      const { postgres, stack } = started()
      const session = await stack.session()
      await postgres.stop()
      try {
        await expect(stack.sql`select 1`).rejects.toThrow()
      } finally {
        await postgres.start()
      }
      expect(await session.tool("shell", { command: "echo back" })).toBe("back\n")
      await session.synced()
    }, 600_000)
  },
)
