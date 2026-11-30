import { describe, expect, test } from "bun:test"
import type { SessionModel } from "@ren/schema/session/model"
import { ModelChoice } from "../src/model-choice.js"

const choice = (providerID: string, id: string, providerName?: string): SessionModel.Choice => ({
  id,
  providerID,
  name: id,
  variants: [],
  ...(providerName && { providerName }),
})

describe("ModelChoice", () => {
  test("a provider's name is the one the list gives, else its id capitalized", () => {
    const models = [choice("groq", "llama", "Groq Cloud"), choice("acme", "m1")]
    expect(ModelChoice.providerName("groq", models)).toBe("Groq Cloud")
    expect(ModelChoice.providerName("acme", models)).toBe("Acme")
  })

  test("a Ren model's vendor is the provider its id starts with", () => {
    expect(ModelChoice.vendorOf(choice("ren", "anthropic/claude-opus-5-5"))).toBe("anthropic")
    expect(ModelChoice.vendorOf(choice("openai", "gpt-6-luna"))).toBe("openai")
  })
})

describe("ModelChoice.choose", () => {
  const opus: SessionModel.Choice = {
    id: "claude-opus-4-7",
    providerID: "anthropic",
    name: "Opus 4.7",
    variants: [{ id: "medium" }, { id: "xhigh" }],
    defaultEffort: "xhigh",
  }
  test("a model starts at the vendor's default effort, unless an effort it has is asked for", () => {
    expect(ModelChoice.choose(opus, undefined).variant).toBe("xhigh")
    expect(ModelChoice.choose(opus, "medium").variant).toBe("medium")
    expect(ModelChoice.choose(opus, "low").variant).toBe("xhigh")
  })
})

describe("ModelChoice.forChat", () => {
  const llama = { id: "llama", providerID: "groq" }
  const qwen = { id: "qwen", providerID: "groq" }
  const models = [choice("groq", "llama"), choice("groq", "qwen")]
  test("an open chat shows its own model, not the person's last pick elsewhere", () => {
    expect(ModelChoice.forChat(models, { picked: undefined, chat: qwen, fallback: llama })).toEqual(qwen)
  })

  test("a chat whose model left the list keeps it until the person picks another", () => {
    const gone = { id: "old", providerID: "groq" }
    expect(ModelChoice.forChat(models, { picked: undefined, chat: gone, fallback: llama })).toEqual(gone)
    expect(ModelChoice.chip(models, gone)?.listed).toBe(false)
    expect(ModelChoice.forChat(models, { picked: llama, chat: gone, fallback: undefined })).toEqual(llama)
  })
})

describe("ModelChoice.renCounterpart", () => {
  const models = [
    choice("ren", "anthropic/claude-opus-5.5"),
    choice("ren", "openai/gpt-oss-20b"),
    choice("anthropic", "claude-opus-5-5"),
  ]
  test("Ren's listing is the vendor's id under Ren, dots and dashes alike", () => {
    expect(ModelChoice.renCounterpart(models, { providerID: "anthropic", id: "claude-opus-5-5" })?.id).toBe(
      "anthropic/claude-opus-5.5",
    )
    expect(ModelChoice.renCounterpart(models, { providerID: "groq", id: "openai/gpt-oss-20b" })?.id).toBe(
      "openai/gpt-oss-20b",
    )
    expect(ModelChoice.renCounterpart(models, { providerID: "ren", id: "openai/gpt-oss-20b" })).toBeUndefined()
    expect(ModelChoice.renCounterpart(models, { providerID: "groq", id: "llama" })).toBeUndefined()
  })
})
