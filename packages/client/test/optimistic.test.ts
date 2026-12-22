import { expect, test } from "bun:test"
import { QueryClient } from "@tanstack/react-query"
import { Optimistic } from "../src/react/optimistic.js"

const task = { id: "tsk_1", title: "Old", status: "todo", priority: null, labels: [{ name: "bug" }], session: null }
const other = { ...task, id: "tsk_2" }
const page = { items: [task, other], total: 2 }

test("an edit shows on every cached copy and keeps fields the input shapes differently", () => {
  const input = {
    id: "tsk_1",
    status: "done",
    priority: "high",
    labels: ["bug", "ui"],
    start: "none",
    title: undefined,
  }
  const edited = { ...task, status: "done", priority: "high" }
  expect(Optimistic.apply(task, "update", input)).toEqual(edited)
  expect(Optimistic.apply(page, "assign", input)).toEqual({ items: [edited, other], total: 2 })
  expect(Optimistic.apply({ pages: [page] }, "update", input)).toEqual({
    pages: [{ items: [edited, other], total: 2 }],
  })
})

test("an archived row leaves the lists and the count", () => {
  expect(Optimistic.apply(page, "archive", { id: "tsk_1" })).toEqual({ items: [other], total: 1 })
  expect(Optimistic.apply(task, "archive", { id: "tsk_1" })).toBeUndefined()
  const list = {
    pages: [
      { items: [task], total: 2 },
      { items: [other], total: 2 },
    ],
  }
  expect(Optimistic.apply(list, "archive", { id: other.id })).toEqual({
    pages: [
      { items: [task], total: 1 },
      { items: [], total: 1 },
    ],
  })
})

test("a write without a row id changes nothing", () => {
  expect(Optimistic.apply(page, "create", { title: "New" })).toBe(page)
  expect(Optimistic.apply(page, "update", { id: "tsk_9", status: "done" })).toBe(page)
  expect(Optimistic.apply(page, "update", task)).toBe(page)
})

test("a created row joins the full lists whose filter it passes", () => {
  const created = { ...task, id: "tsk_3", spaceId: "spc_1", parentId: null }
  const joined = { items: [created, task, other], total: 3 }
  expect(Optimistic.add(["task", "all", { includeDone: true, spaceId: "spc_1" }], page, created)).toEqual(joined)
  expect(Optimistic.add(["task", "all", { parentId: "none", status: "todo" }], page, created)).toEqual(joined)
  expect(Optimistic.add(["task", "all", { spaceId: "spc_2" }], page, created)).toBe(page)
  expect(Optimistic.add(["task", "all", { search: "old" }], page, created)).toBe(page)
  expect(Optimistic.add(["task", "list", { page: 1 }], page, created)).toBe(page)
  expect(Optimistic.add(["task", "all", {}], joined, created)).toBe(joined)
})

test("pausing an automation updates both a page and the space's full list", () => {
  const schedule = { id: "sch_1", status: "active" }
  const paused = { ...schedule, status: "paused" }
  expect(Optimistic.apply([schedule], "pause", { id: schedule.id })).toEqual([paused])
  expect(Optimistic.apply({ items: [paused] }, "resume", { id: schedule.id })).toStrictEqual({ items: [schedule] })
})

test("a rejected edit keeps a newer poll and a concurrent successful edit", async () => {
  const client = new QueryClient(Optimistic.cache())
  const key = ["task", "all", {}]
  client.setQueryData(key, page)
  const unrelated = ["task", "get", other.id]
  client.setQueryData(unrelated, other, { updatedAt: 1 })
  const gate = Promise.withResolvers<void>()
  const edit = (changes: Partial<typeof task>, finish: Promise<void>) =>
    client
      .getMutationCache()
      .build(client, {
        mutationKey: ["task", "update"],
        mutationFn: () => finish,
      })
      .execute({ id: task.id, ...changes })
  const earlier = edit({ title: "Draft" }, gate.promise)
  await edit({ status: "done" }, Promise.resolve())
  const polled = { ...task, title: "Published" }
  await client.query({ queryKey: key, queryFn: async () => ({ ...page, items: [polled, other] }) })
  expect(client.getQueryData<typeof page>(key)).toEqual({
    ...page,
    items: [{ ...task, title: "Draft", status: "done" }, other],
  })
  gate.reject(new Error("Rejected"))
  await expect(earlier).rejects.toThrow("Rejected")
  expect(client.getQueryData<typeof page>(key)).toEqual({ ...page, items: [{ ...polled, status: "done" }, other] })
  expect(client.getQueryState(unrelated)?.dataUpdatedAt).toBe(1)
  expect(client.getQueryState(key)?.isInvalidated).toBe(true)
  client.clear()
})
