import { describe, expect, test } from "bun:test"
import { SessionError } from "@ren/schema/session/error"
import { SessionMessage } from "@ren/schema/session/message"
import { DateTime } from "effect"
import { TurnProblems } from "../src/turn-problems.js"

const at = (millis: number) => DateTime.makeUnsafe(millis)

const toolCall: SessionMessage.Tool = {
  type: "tool",
  id: "call_1",
  name: "read",
  state: { status: "completed", input: {}, content: [{ type: "text", text: "a" }] },
  time: { created: at(1) },
}

const assistant = (
  providerID: string,
  id: string,
  options: { readonly tool?: boolean; readonly retry?: SessionMessage.Assistant["retry"] } = {},
): SessionMessage.Assistant => ({
  id: SessionMessage.ID.make("msg_assistant"),
  type: "assistant",
  agent: "build",
  model: { id, providerID },
  content: options.tool ? [toolCall] : [],
  time: { created: at(2), completed: at(3) },
  ...(options.retry && { retry: options.retry }),
})

const card = (input: {
  readonly code?: SessionError.Code
  readonly admin?: boolean
  readonly providerID?: string
  readonly model?: string
  readonly resetsAt?: string
  readonly midTurn?: boolean
  readonly renCredit?: number | null
  readonly renModel?: string
}) => {
  const problem = TurnProblems.of({
    kind: "provider.unknown",
    text: "details",
    code: input.code,
    resetsAt: input.resetsAt,
    assistants: [
      assistant(input.providerID ?? "anthropic", input.model ?? "claude-opus-5-5", { tool: input.midTurn === true }),
    ],
    modelNames: new Map([["claude-opus-5-5", "Opus 5.5"]]),
    providerNames: new Map([
      ["anthropic", "Anthropic"],
      ["groq", "Groq"],
      ["ren", "Ren"],
    ]),
    admin: input.admin ?? true,
    timeZone: "Asia/Kolkata",
    renCredit: input.renCredit,
    renModel: input.renModel,
  })
  return { title: problem.title, fix: problem.fix, actions: problem.actions }
}

describe("TurnProblems.of", () => {
  test("1. the organization's Ren credits: Billing for an admin, an admin for a member", () => {
    expect(card({ code: "out_of_credits", providerID: "ren" })).toEqual({
      title: "Your Ren credits have run out.",
      fix: "Please add credits to keep using Ren models.",
      actions: ["billing", "model"],
    })
    expect(card({ code: "out_of_credits", providerID: "ren", admin: false })).toEqual({
      title: "Your Ren credits have run out.",
      fix: "Please ask an admin to add Ren credits.",
      actions: ["model"],
    })
    expect(card({ code: "out_of_credits", providerID: "ren", midTurn: true })).toEqual({
      title: "Your Ren credits ran out partway through.",
      fix: "Please add credits, then hit Continue.",
      actions: ["continue", "billing", "model"],
    })
    expect(card({ code: "free_limit", providerID: "ren" })).toEqual({
      title: "Today’s 100 free requests are used. They reset at 05:30.",
      fix: "Please add Ren credits to use paid Ren models now.",
      actions: ["billing", "model"],
    })
  })

  test("2. the provider's limit or credits: Providers, and Ren's same model while Ren credit is left", () => {
    expect(
      card({
        code: "subscription_limit",
        resetsAt: "2026-11-27T12:20:00.000Z",
        renCredit: 12_400_000,
        renModel: "Opus 5.5",
      }),
    ).toEqual({
      title: "Your Anthropic subscriptions that serve Opus 5.5 are at their limit.",
      fix: "The next resets Fri 17:50. Please check them in Providers. You have $12.40 of Ren credit. Please use Ren / Opus 5.5 to keep going.",
      actions: ["providers", "ren", "model"],
    })
    expect(card({ code: "provider_credits", providerID: "groq", model: "llama", renCredit: 0 })).toEqual({
      title: "Your Groq account has run out of credits.",
      fix: "Please check it in Providers. Please add Ren credits to use Ren models instead.",
      actions: ["providers", "billing", "model"],
    })
    expect(card({ code: "provider_credits", providerID: "groq", model: "llama", admin: false, renCredit: 0 })).toEqual({
      title: "Your Groq account has run out of credits.",
      fix: "Please ask an admin to check it in Providers.",
      actions: ["model"],
    })
    expect(card({ code: "provider_credits", admin: false, renCredit: 3_000_000 }).fix).toBe(
      "Please ask an admin to check it in Providers. You have $3.00 of Ren credit. Please pick a Ren model to keep going.",
    )
  })

  test("3. the provider connection: Providers for an admin", () => {
    expect(card({ code: "subscription_signed_out" })).toEqual({
      title: "Your Anthropic subscription needs a new sign-in.",
      fix: "Please sign in again in Providers, or pick another model.",
      actions: ["providers", "model"],
    })
    expect(card({ code: "provider_not_connected", providerID: "groq", model: "llama", admin: false })).toEqual({
      title: "Groq isn’t connected or is switched off.",
      fix: "Please ask an admin to check it in Providers, or pick another model.",
      actions: ["model"],
    })
    expect(card({ code: "model_unavailable" }).title).toBe("Opus 5.5 isn’t available anymore.")
    expect(card({ code: "auth_lost", providerID: "groq", model: "llama" }).title).toBe("Your Groq key was rejected.")
    expect(card({ code: "provider_blocked" }).title).toBe("Anthropic blocked this organization’s account.")
  })

  test("4. the provider down or busy: try again, with Ren's model offered; Ren's own model has no offer", () => {
    expect(card({ code: "provider_down", renCredit: 1_000_000, renModel: "Opus 5.5" })).toEqual({
      title: "Anthropic is having problems right now.",
      fix: "Please try again in a moment. You have $1.00 of Ren credit. Please use Ren / Opus 5.5 to keep going.",
      actions: ["try", "ren", "model"],
    })
    expect(card({ code: "rate_limited", providerID: "ren", renCredit: 1_000_000 })).toEqual({
      title: "Ren is getting too many requests.",
      fix: "Please try again in a moment.",
      actions: ["try", "model"],
    })
  })

  test("5, 6. only Ren's own failures say Ren", () => {
    expect(card({ code: "ren_models_down", providerID: "ren" })).toEqual({
      title: "Ren models aren’t working right now.",
      fix: "We’re on it. Please pick a model from your own providers meanwhile.",
      actions: ["model"],
    })
    expect(card({ code: "ren_unreachable" })).toEqual({
      title: "Ren can’t reach models right now.",
      fix: "We’re on it. Please try again in a moment.",
      actions: ["try"],
    })
  })

  test("7. the request, and an error Ren cannot name", () => {
    expect(card({ code: "context_too_long" })).toEqual({
      title: "This chat is too long for Opus 5.5.",
      fix: "Please start a new chat, or pick a model that can handle more.",
      actions: ["new", "model"],
    })
    expect(card({})).toEqual({ title: "Ren couldn’t finish that reply.", fix: "Please try again.", actions: ["try"] })
  })

  test("a turn that Ren stopped says why and offers Continue, not a new try of the same message", () => {
    const text = "The device was lost twice. Ren stopped to avoid a loop."
    expect(
      TurnProblems.of({ kind: TurnProblems.stopped, text, assistants: [], modelNames: new Map(), admin: true }),
    ).toEqual({ title: text, fix: "Continue when you are ready.", actions: ["continue"] })
  })

  test("a turn that failed before any answer names the chat's model and provider", () => {
    expect(
      TurnProblems.of({
        kind: "provider.unknown",
        text: "details",
        code: "model_unavailable",
        assistants: [],
        model: { providerID: "groq", id: "llama" },
        modelNames: new Map(),
        providerNames: new Map([["groq", "Groq"]]),
        admin: true,
      }).title,
    ).toBe("llama isn’t available anymore.")
  })
})

describe("TurnProblems.retrying", () => {
  test("Ren's gateway out of reach names Ren, not the model's provider", () => {
    const waiting = (code: SessionError.Code) =>
      TurnProblems.retrying([
        assistant("anthropic", "claude-opus-5-5", {
          retry: { attempt: 2, at: at(10), error: { type: "provider.transport", message: "socket hang up", code } },
        }),
      ])?.title
    expect(waiting("ren_unreachable")).toBe("Ren isn’t responding.")
    expect(waiting("rate_limited")).toBe("Anthropic is busy right now.")
  })
})
