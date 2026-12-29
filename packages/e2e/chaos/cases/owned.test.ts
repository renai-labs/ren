import { expect, test } from "bun:test"
import { Owned } from "../lib/owned.js"
import { Process } from "../lib/process.js"
import { PostgresContainer } from "../lib/postgres.js"

test("an empty response, a name or a partial id cannot identify a container for cleanup", () => {
  for (const response of ["", "ren-chaos-postgres-test", "abc123456789", "f".repeat(63)])
    expect(() => PostgresContainer.createdId(response)).toThrow()
  expect(PostgresContainer.createdId(`${"a".repeat(64)}\n`)).toBe("a".repeat(64))
})

test("a start that fails half way takes back what it started, last first", async () => {
  const gone: Array<string> = []
  const start = Owned.start(async (owned) => {
    owned.defer(() => void gone.push("first"))
    owned.defer(() => void gone.push("second"))
    throw new Error("half way")
  })
  await expect(start).rejects.toThrow("half way")
  expect(gone).toEqual(["second", "first"])
})

test("an interrupt takes back what still runs, and nothing twice", async () => {
  const gone: Array<string> = []
  const running = await Owned.start((owned) => {
    owned.defer(() => void gone.push("running"))
    return Promise.resolve({})
  })
  await Process.interrupt()
  await running.dispose()
  expect(gone).toEqual(["running"])
})

test("interrupting a nested lane drains its database before its container", async () => {
  const closed: string[] = []
  const parent = await Owned.start(async (owned) => {
    const container = await Owned.start(async (resources) => {
      resources.defer(() => void closed.push("container"))
      return {}
    })
    owned.defer(container.dispose)
    const database = await Owned.start(async (resources) => {
      resources.defer(async () => {
        await Promise.resolve()
        closed.push("database")
      })
      return {}
    })
    owned.defer(database.dispose)
    return {}
  })
  await Process.interrupt()
  await parent.dispose()
  expect(closed).toEqual(["database", "container"])
})
