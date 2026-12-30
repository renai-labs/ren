import { expect, test } from "bun:test"
import { Generations } from "../src/durable-object/generations.js"

const open = async (failing: "deleteAll" | "put" | "sync" | "none") => {
  const aborted = Promise.withResolvers<string>()
  const step = (name: typeof failing) => () =>
    name === failing ? Promise.reject(new Error(`the ${name} failed`)) : Promise.resolve()
  const generations = await Generations.make({
    storage: {
      sql: {},
      get: () => Promise.resolve("1"),
      deleteAll: step("deleteAll"),
      put: step("put"),
      sync: step("sync"),
    },
    abort: aborted.resolve,
  })
  return { generations, aborted: aborted.promise }
}

test.each(["deleteAll", "put", "sync", "none"] as const)(
  "a raise ends with a reset of the object, also when the storage fails at %s, so the next call can try again",
  async (failing) => {
    const run = await open(failing)
    void run.generations.raise(2)
    expect(Generations.isChanged(new Error(await run.aborted))).toBe(true)
  },
)
