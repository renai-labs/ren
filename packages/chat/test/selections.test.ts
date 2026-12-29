import { expect, test } from "bun:test"
import { Selection } from "../src/selection.js"
import { Selections } from "../src/selections.js"

const stored = () => {
  const rows = new Map<string, string>()
  return {
    get: (key: string) => rows.get(key),
    set: (key: string, value: string) => void rows.set(key, value),
  }
}

const picked = (agent: string): Selection.Entry => ({
  pick: { agent, choice: { model: { id: "opus", providerID: "p", variant: "high" }, effort: "chosen" } },
  choices: { ren: { model: { id: "sonnet", providerID: "p" }, effort: "inherited" } },
})

test("a chat's pick and what each agent had survive a reload, and a switch on its way does not", () => {
  const storage = stored()
  const selections = Selections.make(storage, "user_1")
  selections.update("ses_a", () => ({
    ...picked("designer"),
    awaiting: { agent: "designer", model: { id: "opus", providerID: "p" } },
    switched: { id: "opus", providerID: "p" },
  }))
  expect(Selections.make(storage, "user_1").get("ses_a")).toEqual(picked("designer"))
  expect(Selections.make(storage, "user_2").get("ses_a")).toBe(Selection.empty)
})

test("another tab's picks for other chats stay, and only the chats changed last are kept", () => {
  const storage = stored()
  const first = Selections.make(storage, "user_1")
  const second = Selections.make(storage, "user_1")
  first.update("ses_a", () => picked("designer"))
  second.update("ses_b", () => picked("scout"))
  expect(Selections.make(storage, "user_1").get("ses_a")).toEqual(picked("designer"))
  first.update("ses_a", () => Selection.empty)
  const after = Selections.make(storage, "user_1")
  expect([after.get("ses_a"), after.get("ses_b")]).toEqual([Selection.empty, picked("scout")])
  for (const index of Array.from({ length: Selections.limit }).keys())
    first.update(`ses_${index}`, () => picked("designer"))
  expect(Selections.make(storage, "user_1").get("ses_b")).toBe(Selection.empty)
})

test("a listener hears a change, and not an update that changes nothing", () => {
  const selections = Selections.make(stored(), "user_1")
  const heard: Array<string> = []
  const stop = selections.subscribe(() => heard.push("changed"))
  selections.update("ses_a", () => picked("designer"))
  selections.update("ses_a", (entry) => entry)
  stop()
  selections.update("ses_a", () => Selection.empty)
  expect(heard).toEqual(["changed"])
})
