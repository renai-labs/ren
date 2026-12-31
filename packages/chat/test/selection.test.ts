import { describe, expect, test } from "bun:test"
import type { SessionModel } from "@ren/schema/session/model"
import { Selection } from "../src/selection.js"

const choice = (id: string): SessionModel.Choice => ({
  id,
  providerID: "p",
  name: id,
  variants: [{ id: "low" }, { id: "medium" }, { id: "high" }],
})

const ref = (id: string, variant?: string): SessionModel.Ref => ({ id, providerID: "p", ...(variant && { variant }) })

const catalog: Selection.Catalog = {
  models: ["sonnet", "opus", "haiku"].map(choice),
  agents: [{ name: "ren" }, { name: "designer", model: ref("opus", "high") }, { name: "scout" }],
  fallback: ref("sonnet"),
  efforts: {},
}

const running: Selection.Running = { agent: "ren", model: ref("sonnet", "medium") }
const shown = (entry: Selection.Entry, on: Selection.Running | undefined = running, from = catalog) => {
  const found = Selection.shown(from, entry, on)
  return [found.agent, found.model?.id, found.model?.variant]
}
const agent = (entry: Selection.Entry, name: string, on: Selection.Running | undefined = running) =>
  Selection.pickAgent(catalog, entry, on, name)
const model = (entry: Selection.Entry, id: string, effort?: string, on: Selection.Running | undefined = running) =>
  Selection.pickModel(catalog, entry, on, ref(id), effort)
const sent = (entry: Selection.Entry, on: Selection.Running | undefined = running) =>
  Selection.submission(catalog, entry, on, { reverted: false })
const track = (entry: Selection.Entry, on: Selection.Running = running) => Selection.track(entry, sent(entry, on))
const agentSelected = (name: string, id = "sonnet", variant = "medium") =>
  ({ kind: "agent", running: { agent: name, model: ref(id, variant) } }) as const
const modelSelected = (name: string, id: string, variant = "medium") =>
  ({ kind: "model", running: { agent: name, model: ref(id, variant) } }) as const

describe("Selection in an open chat", () => {
  test("without a pick the composer follows the server and sends no switch", () => {
    expect(shown(Selection.empty)).toEqual(["ren", "sonnet", "medium"])
    expect(sent(Selection.empty)).toEqual({})
    expect(sent(Selection.empty, { agent: "ren" })).toEqual({})
  })

  test("an agent new to the chat brings its own model and effort, else the space's default", () => {
    expect(shown(agent(Selection.empty, "designer"))).toEqual(["designer", "opus", "high"])
    expect(shown(agent(model(Selection.empty, "haiku"), "scout"))).toEqual(["scout", "sonnet", "medium"])
  })

  test("an agent whose model is not available runs the space's default", () => {
    const without = { ...catalog, models: catalog.models.filter((each) => each.id !== "opus") }
    expect(shown(Selection.pickAgent(without, Selection.empty, running, "designer"), running, without)).toEqual([
      "designer",
      "sonnet",
      "medium",
    ])
  })

  test("switching back to an agent brings back the model and effort it was left on", () => {
    const left = agent(model(Selection.empty, "haiku", "low"), "designer")
    expect(shown(left)).toEqual(["designer", "opus", "high"])
    const back = agent(model(left, "sonnet", "high"), "ren")
    expect(shown(back)).toEqual(["ren", "haiku", "low"])
    expect(shown(agent(back, "designer"))).toEqual(["designer", "sonnet", "high"])
  })

  test("a model keeps the agent, and its effort is the one last used with it, else the agent's, else its default", () => {
    const efforts = { ...catalog, efforts: { "p/haiku": "high" } }
    expect(shown(Selection.pickModel(efforts, Selection.empty, running, ref("haiku")))).toEqual([
      "ren",
      "haiku",
      "high",
    ])
    expect(shown(model(Selection.empty, "opus"))).toEqual(["ren", "opus", "medium"])
    const designer = { agent: "designer", model: ref("sonnet", "low") }
    expect(shown(model(Selection.empty, "opus", undefined, designer), designer)).toEqual(["designer", "opus", "high"])
  })

  test("a picked effort stays in this chat when the effort saved for the model changes elsewhere", () => {
    const picked = model(Selection.empty, "haiku", "low")
    expect(shown(picked, running, { ...catalog, efforts: { "p/haiku": "high" } })).toEqual(["ren", "haiku", "low"])
    expect(shown(Selection.pickEffort(catalog, picked, running, "medium"))).toEqual(["ren", "haiku", "medium"])
  })

  test("picking what the server runs drops the pick, also when the server names no effort", () => {
    const back = agent(agent(Selection.empty, "designer"), "ren")
    expect(back.pick).toBeUndefined()
    expect(Object.keys(back.choices)).toEqual(["ren", "designer"])
    const plain = { agent: "ren", model: ref("sonnet") }
    expect(agent(agent(Selection.empty, "designer", plain), "ren", plain).pick).toBeUndefined()
    expect(agent(Selection.empty, "ren")).toBe(Selection.empty)
  })

  test("a pick of an agent that left the space no longer shows", () => {
    const picked = agent(Selection.empty, "scout")
    const gone = { ...catalog, agents: catalog.agents.filter((each) => each.name !== "scout") }
    expect(shown(picked, running, gone)).toEqual(["ren", "sonnet", "medium"])
    expect(Selection.submission(gone, picked, running, { reverted: false })).toEqual({})
    expect(shown(picked, running, { ...catalog, agents: [] })).toEqual(["scout", "sonnet", "medium"])
  })
})

describe("Selection in a new chat", () => {
  const draft = undefined
  const at = (entry: Selection.Entry) => {
    const found = Selection.shown(catalog, entry, draft)
    return [found.agent, found.model?.id, found.model?.variant]
  }
  const pickAgent = (entry: Selection.Entry, name: string) => Selection.pickAgent(catalog, entry, draft, name)
  const pickModel = (entry: Selection.Entry, id: string, effort?: string) =>
    Selection.pickModel(catalog, entry, draft, ref(id), effort)

  test("it starts with the first agent, and names its agent and model when it is sent", () => {
    expect(at(Selection.empty)).toEqual(["ren", "sonnet", "medium"])
    expect(Selection.submission(catalog, pickAgent(Selection.empty, "designer"), draft, { reverted: false })).toEqual({
      agent: "designer",
      model: ref("opus", "high"),
    })
  })

  test("it remembers only a model that was picked for an agent, without its effort", () => {
    const untouched = pickAgent(pickAgent(Selection.empty, "designer"), "ren")
    expect(untouched.choices).toEqual({})
    const back = pickAgent(pickAgent(pickModel(Selection.empty, "haiku", "high"), "designer"), "ren")
    expect(at(back)).toEqual(["ren", "haiku", "medium"])
  })

  test("the chat it starts shows its selection and keeps what each agent had", () => {
    const started = Selection.promote(catalog, pickAgent(pickModel(Selection.empty, "haiku"), "designer"))
    expect(shown(started, {})).toEqual(["designer", "opus", "high"])
    const known = Selection.hydrated(started, { agent: "designer", model: ref("opus", "high") })
    expect(known.pick).toBeUndefined()
    expect(shown(agent(known, "ren", { agent: "designer", model: ref("opus", "high") }))).toEqual([
      "ren",
      "haiku",
      "medium",
    ])
  })
})

describe("Selection when a message is sent", () => {
  test("it switches the agent only when it differs, and always names the model with a new agent", () => {
    expect(sent(agent(Selection.empty, "scout"))).toEqual({ agent: "scout", model: ref("sonnet", "medium") })
    expect(sent(model(Selection.empty, "haiku"))).toEqual({ model: ref("haiku", "medium") })
  })

  test("a staged undo sends the model again, since undoing can move it", () => {
    expect(Selection.submission(catalog, Selection.empty, running, { reverted: true })).toEqual({
      model: ref("sonnet", "medium"),
    })
  })

  test("picking back before the server confirmed the last switch switches again", () => {
    const first = track(model(Selection.empty, "haiku"))
    expect(sent(model(first, "sonnet", "medium"))).toEqual({ model: ref("sonnet", "medium") })
  })

  test("the pick goes once the server confirms both halves, and what each agent had stays", () => {
    const waiting = track(agent(model(Selection.empty, "haiku", "low"), "designer"))
    const half = Selection.reconcile(waiting, agentSelected("designer"))
    expect(half.pick).toBe(waiting.pick)
    const done = Selection.reconcile(half, modelSelected("designer", "opus", "high"))
    expect(done.pick).toBeUndefined()
    expect(done.choices["ren"]).toEqual({ model: ref("haiku", "low"), effort: "chosen" })
  })

  test("a late confirmation of an older switch keeps a newer pick", () => {
    const waiting = track(model(Selection.empty, "haiku"))
    const newer = model(waiting, "opus", "high")
    expect(Selection.reconcile(newer, modelSelected("ren", "haiku")).pick).toBe(newer.pick)
    const again = track(newer)
    expect(Selection.reconcile(again, modelSelected("ren", "haiku")).pick).toBe(newer.pick)
  })

  test("someone else's switch drops the pick, and the composer follows it", () => {
    const picked = agent(model(Selection.empty, "haiku", "low"), "designer")
    const followed = Selection.reconcile(picked, agentSelected("scout"))
    expect(followed.pick).toBeUndefined()
    expect(followed.choices).toBe(picked.choices)
    expect(shown(followed, { agent: "scout", model: ref("sonnet", "medium") })).toEqual(["scout", "sonnet", "medium"])
    const waiting = track(model(Selection.empty, "haiku"))
    expect(Selection.reconcile(waiting, modelSelected("ren", "opus")).pick).toBeUndefined()
  })

  test("an accepted message releases only the pick it carried, once the server runs it", () => {
    const waiting = track(model(Selection.empty, "haiku"))
    const held = waiting.pick
    expect(Selection.accepted(waiting, held, running).pick).toBe(held)
    expect(Selection.accepted(waiting, held, { agent: "ren", model: ref("haiku", "medium") }).pick).toBeUndefined()
    const newer = model(waiting, "opus")
    expect(Selection.accepted(newer, held, { agent: "ren", model: ref("haiku", "medium") }).pick).toBe(newer.pick)
  })

  test("a refused message keeps its pick, and a late confirmation of it changes nothing", () => {
    const waiting = track(model(Selection.empty, "haiku"))
    const refused = Selection.cancelled(waiting, waiting.pick)
    expect(refused.awaiting).toBeUndefined()
    expect(Selection.reconcile(refused, modelSelected("ren", "haiku")).pick).toBe(waiting.pick)
  })
})
