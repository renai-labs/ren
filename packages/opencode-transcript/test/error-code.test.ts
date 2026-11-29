import { describe, expect, test } from "bun:test"
import { Option } from "effect"
import { Translate } from "../src/translate.js"

const limit =
  "All anthropic subscriptions of the organization that serve claude-haiku-5-5 are at their limit. The first is free again at 2026-11-26T15:24:13.687Z. (subscription_limit_reached)"

const failed = (error: Record<string, unknown>) =>
  Option.map(
    Translate.event({ id: "evt_1", created: 1, type: "session.execution.failed", data: { sessionID: "ses_1", error } }),
    (event) => ("error" in event.data ? event.data.error : undefined),
  )

describe("a model error reaches the chat with Ren's code (providers §9.4)", () => {
  test("the gateway's refusal names the code, whether to retry and the reset, from the body on the chat completions route", () => {
    const body = JSON.stringify({
      error: {
        message: limit,
        code: "429",
        provider_specific_fields: {
          error: { code: "subscription_limit_reached", retry: false, resetsAt: "2026-11-26T15:24:13.687Z" },
        },
      },
    })
    expect(failed({ type: "provider.rate-limit", message: "Rate limited", status: 429, response: { body } })).toEqual(
      Option.some({
        type: "provider.rate-limit",
        message: "Rate limited",
        status: 429,
        response: { body },
        code: "subscription_limit",
        retry: false,
        resetsAt: "2026-11-26T15:24:13.687Z",
      }),
    )
  })

  test("the claude program passes on only the message: its last words name the code and the reset", () => {
    expect(failed({ type: "provider.rate-limit", message: limit })).toEqual(
      Option.some({
        type: "provider.rate-limit",
        message: limit,
        code: "subscription_limit",
        retry: false,
        resetsAt: "2026-11-26T15:24:13.687Z",
      }),
    )
  })

  test("the claude program wraps the gateway's answer in its own words; the code inside still names it", () => {
    const wrapped = `API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"${limit}"}}`
    expect(Option.map(failed({ type: "unknown", message: wrapped }), (error) => error?.code)).toEqual(
      Option.some("subscription_limit"),
    )
  })

  test("a refusal that may pass on another try says so", () => {
    const error = failed({
      type: "provider.internal",
      message: "Inference is temporarily unavailable. (inference_unavailable)",
    })
    expect(Option.map(error, (found) => [found?.code, found?.retry])).toEqual(Option.some(["ren_unreachable", true]))
  })

  test("a vendor's own answer is named by what it says, else by its kind", () => {
    const code = (type: string, message: string) => Option.map(failed({ type, message }), (error) => error?.code)
    expect(code("provider.rate-limit", "You have hit your usage limit. It resets in 3 hours.")).toEqual(
      Option.some("usage_limit"),
    )
    expect(code("provider.invalid", "prompt is too long: 210000 tokens > 200000 maximum")).toEqual(
      Option.some("context_too_long"),
    )
    expect(code("provider.auth", "invalid x-api-key")).toEqual(Option.some("auth_lost"))
    expect(code("provider.transport", "socket hang up")).toEqual(Option.some("ren_unreachable"))
    expect(code("compaction.failed", "the summary did not fit")).toEqual(Option.some("context_too_long"))
    expect(code("unknown", "something else")).toEqual(Option.some(undefined))
  })

  // oxlint-disable-next-line ren/no-comments -- E2E 29 Nov: these named the wrong party. A brain reaches every model through Ren's gateway, so a lost connection is Ren's.
  test("a failure names who must act: the organization's provider, the provider, Ren's models or Ren", () => {
    const code = (type: string, message: string) => Option.map(failed({ type, message }), (error) => error?.code)
    expect(
      code("provider.quota", "You exceeded your current quota, please check your plan and billing details."),
    ).toEqual(Option.some("provider_credits"))
    expect(code("provider.invalid-request", "Your credit balance is too low to access the Anthropic API.")).toEqual(
      Option.some("provider_credits"),
    )
    expect(code("provider.unknown", "APIConnectionError: GroqException - Response payload is not completed")).toEqual(
      Option.some("provider_down"),
    )
    expect(code("provider.auth", "Ren upstream service unavailable. (ren_upstream_unavailable)")).toEqual(
      Option.some("ren_models_down"),
    )
    expect(code("provider.auth", "The provider blocked this account. (provider_blocked)")).toEqual(
      Option.some("provider_blocked"),
    )
    expect(code("unknown", "The Anthropic subscriptions need a new sign-in. (subscription_signed_out)")).toEqual(
      Option.some("subscription_signed_out"),
    )
  })
})
