import { expect, test } from "bun:test"
import { QueryClient } from "@tanstack/react-query"
import { Seed } from "../src/react/seed.js"

test("detail data and its freshness come from the same cached page even if a poll completes", () => {
  const client = new QueryClient()
  const key = ["session", "infinite", { pageSize: 1 }]
  const chat = { id: "ses_2", title: "Draft" }
  client.setQueryData(key, { pages: [{ items: [{ id: "ses_1" }] }, { items: [chat] }] }, { updatedAt: 10 })
  const seed = Seed.fromList(client, [["session", "infinite"]], chat.id)
  expect(seed.initialData()).toBe(chat)
  client.setQueryData(key, { pages: [{ items: [{ ...chat, title: "Done" }] }] }, { updatedAt: 20 })
  expect(seed.initialDataUpdatedAt()).toBe(10)
  client.clear()
})
