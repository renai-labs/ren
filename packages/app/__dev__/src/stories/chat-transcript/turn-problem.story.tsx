import { TurnProblems } from "@ren/chat"
import { TurnProblem, TurnRetrying } from "../../../../src/features/session/turn-problem.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"
import { assistant, at, modelNames, recordedAt, tool } from "./chat.js"

const causes = {
  credits: { kind: "provider.billing", text: "insufficient_credits: You are out of Ren credits." },
  "credits-mid": { kind: "provider.billing", text: "insufficient_credits: You are out of Ren credits." },
  usage: { kind: "provider.rate-limit", text: "You've hit your usage limit. Your limit resets at 4:00 PM." },
  plan: { kind: "provider.invalid", text: "This model is not included in your plan." },
  access: { kind: "provider.invalid", text: "Your organization does not have access to the model." },
  missing: { kind: "provider.invalid", text: "model_not_found: The model does not exist." },
  long: { kind: "provider.invalid", text: "prompt is too long: 214882 tokens > 200000 maximum context length" },
  unavailable: { kind: "provider.invalid", text: "The account is temporarily unavailable." },
  subscription: { kind: "provider.auth", text: "Your subscription is inactive: the last payment failed." },
  "rate-limit": { kind: "provider.rate-limit", text: "429 Too Many Requests" },
  auth: { kind: "provider.auth", text: "401 invalid x-api-key" },
  filter: { kind: "provider.content-filter", text: "Output blocked by content filtering policy." },
  timeout: { kind: "provider.timeout", text: "The request timed out after 600 seconds." },
  transport: { kind: "provider.transport", text: "fetch failed: ECONNRESET" },
  quota: { kind: "provider.quota", text: "Quota exceeded for the organization." },
  free: { kind: "provider.free-limit", text: "Free tier limit reached." },
  route: { kind: "provider.no-route", text: "No route to the model." },
  unknown: { kind: "unknown", text: "AI_APICallError: Internal server error" },
} as const

type Cause = keyof typeof causes

const providers = {
  anthropic: "anthropic/claude-sonnet-5-5",
  openai: "openai/gpt-6",
  ren: "anthropic/claude-sonnet-5-5",
}

type Provider = keyof typeof providers

const handlers = (ctx: { on: (key: string) => boolean }): TurnProblems.Handlers =>
  ctx.on("handlers")
    ? {
        onTryAgain: () => undefined,
        onContinue: () => undefined,
        onChangeModel: () => undefined,
        onStop: () => undefined,
      }
    : {}

export default story({
  title: "Turn problem",
  section: "Chat",
  description:
    "The note under a turn that failed or is waiting to retry: what went wrong in Ren's words, what to do, and the buttons for it. The transcript builds it from the turn's error row and its assistant messages (TurnProblems.of and TurnProblems.retrying).",
  source: ["packages/app/src/features/session/turn-problem.tsx"],
  dropped:
    "Data: it renders the problem it is given. Billing, Providers and New chat are links; the other buttons show only when the chat passes a handler (a subagent's chat passes none).",
  width: 720,
  controls: {
    part: control.select(
      "Kind",
      [
        { value: "problem", label: "Failed (TurnProblem)" },
        { value: "retrying", label: "Retrying (TurnRetrying)" },
      ],
      "problem",
    ),
    cause: control.select(
      "Cause",
      [
        { value: "credits", label: "Out of Ren credits" },
        { value: "credits-mid", label: "Out of credits partway through" },
        { value: "usage", label: "Usage limit, with reset time" },
        { value: "plan", label: "Model not in the plan" },
        { value: "access", label: "No access to the model" },
        { value: "missing", label: "Model not found" },
        { value: "long", label: "Chat too long for the model" },
        { value: "unavailable", label: "Account temporarily unavailable" },
        { value: "subscription", label: "Subscription inactive" },
        { value: "rate-limit", label: "Rate limited" },
        { value: "auth", label: "Lost access to the provider account" },
        { value: "filter", label: "Blocked by the content filter" },
        { value: "timeout", label: "Provider timed out" },
        { value: "transport", label: "Network error to the provider" },
        { value: "quota", label: "Provider down on Ren's side" },
        { value: "free", label: "Model not in the free plan" },
        { value: "route", label: "No route to the model" },
        { value: "unknown", label: "Anything else" },
      ],
      "credits",
      { when: { part: ["problem"] } },
    ),
    account: control.account(
      [
        { value: "admin", label: "Admin" },
        { value: "member", label: "Member" },
      ],
      "admin",
    ),
    provider: control.select("Provider", ["anthropic", "openai", "ren"], "anthropic"),
    handlers: control.boolean("Chat passes its handlers", true, {
      help: "Off: a subagent's chat. Try again, Continue, Change model and Stop are hidden.",
    }),
    reason: control.select(
      "Why it waits",
      [
        { value: "busy", label: "Provider busy (rate limit)" },
        { value: "silent", label: "Provider not responding" },
      ],
      "busy",
      { when: { part: ["retrying"] } },
    ),
    wait: control.select(
      "Next try",
      [
        { value: "soon", label: "In 24 seconds" },
        { value: "now", label: "Now" },
      ],
      "soon",
      { when: { part: ["retrying"] } },
    ),
    attempt: control.number("Attempt", 1, { min: 1, max: 9, presets: [1, 3], when: { part: ["retrying"] } }),
    state: control.state([
      { value: "closed", label: "Details closed" },
      { value: "open", label: "Details open" },
    ]),
    details: control.text("Details (the raw error)", "", {
      multiline: true,
      help: "Empty: the error text that picked the cause. Empty after trimming hides Details.",
    }),
  },
  presets: [
    { label: "Member out of credits", values: { cause: "credits", account: "member" } },
    { label: "Retrying, third attempt", values: { part: "retrying", attempt: 3 } },
    { label: "Subagent chat (no handlers)", values: { cause: "usage", handlers: false } },
    {
      label: "Long details, narrow",
      values: { cause: "unknown", details: text.paragraph, state: "open" },
      width: 360,
    },
    { label: "Unbreakable details", values: { details: text.url, state: "open" }, width: 360 },
    { label: "Right-to-left details", values: { details: shape.rtl, state: "open" } },
  ],
  render: (ctx) => {
    const cause = causes[ctx.get<Cause>("cause")]
    const provider = ctx.get<Provider>("provider")
    const retrying = ctx.is("part", "retrying")
    const busy = ctx.is("reason", "busy")
    const raw = retrying ? (busy ? "429 Too Many Requests" : "The request timed out after 600 seconds.") : cause.text
    const details = ctx.text("details") || raw
    const turn = [
      assistant(
        "msg_problem1",
        ctx.is("cause", "credits-mid") && !retrying
          ? [tool("call_1", "shell", { status: "completed", input: { command: "bun test" }, output: "7 pass" })]
          : [],
        recordedAt - 60000,
        {
          model: { id: providers[provider], providerID: provider, variant: "default" },
          ...(retrying
            ? {
                retry: {
                  attempt: ctx.number("attempt"),
                  at: at(ctx.is("wait", "now") ? Date.now() - 1000 : Date.now() + 24000),
                  error: { type: busy ? "provider.rate-limit" : "provider.timeout", message: details },
                },
              }
            : {}),
        },
      ),
    ]
    const waiting = TurnProblems.retrying(turn)
    if (waiting) return <TurnRetrying retrying={waiting} handlers={handlers(ctx)} />
    return (
      <TurnProblem
        problem={TurnProblems.of({
          kind: cause.kind,
          text: cause.text,
          assistants: turn,
          modelNames,
          admin: ctx.is("account", "admin"),
        })}
        text={details}
        handlers={handlers(ctx)}
      />
    )
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "open")) await play.click("text=Details")
  },
})
