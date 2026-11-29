import type { ChatReact } from "@ren/chat/react"
import type { SessionUsageInfo } from "@ren/client"
import { ContextUsage } from "../../../../src/features/session/context-usage.js"
import { fail, offline, pending } from "../../kit/mock/fetch.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { chats, model } from "../chat-transcript/chat.js"

const levels = {
  normal: 34,
  filling: 78,
  full: 96,
  over: 112,
  empty: 0,
} as const

const usageOf = (ctx: Ctx): ChatReact.ContextUsage => {
  const level = ctx.get("level")
  const tokens = ctx.number("tokens")
  const base = {
    tokens,
    input: Math.round(tokens * 0.82),
    output: Math.round(tokens * 0.12),
    reasoning: Math.round(tokens * 0.06),
    cacheRead: Math.round(tokens * 0.6),
    cacheWrite: Math.round(tokens * 0.1),
    model,
  }
  if (level === "unknown") return base
  return { ...base, limit: 200_000, percent: levels[level as keyof typeof levels] }
}

const costs: Readonly<Record<string, SessionUsageInfo>> = {
  loaded: { total: 1_842_300, models: 1_610_000, tools: 232_300, currency: "usd", source: "billed" },
  llm: { total: 412_900, models: 412_900, tools: 0, currency: "usd", source: "provider" },
  tiny: { total: 3_100, models: 3_100, tools: 0, currency: "usd", source: "provider" },
  zero: { total: 0, models: 0, tools: 0, currency: "usd", source: "provider" },
  large: { total: 12_480_550_000, models: 12_301_000_000, tools: 179_550_000, currency: "usd", source: "billed" },
}

export default story({
  title: "Context usage",
  section: "Chat",
  description:
    "The ring and token count at the right of the chat page's header bar: how full the model's context is, from the chat's live state. Hovering or clicking it opens a popover with the context, the chat's cost (GET /sessions/:id/usage, fetched when it opens) and Compact chat.",
  source: ["packages/app/src/features/session/context-usage.tsx"],
  dropped:
    "Account: the popover reads no role; whether Compact chat shows is the chat page's rule (canCompact, not in a subagent), so it is the Compact control here. No usage yet: the component renders nothing until the first reply reports tokens (seen in the Chat page story).",
  controls: {
    level: control.select(
      "Context",
      [
        { value: "normal", label: "34% used" },
        { value: "filling", label: "78%: filling up (amber)" },
        { value: "full", label: "96%: compact soon (red)" },
        { value: "over", label: "112%: past the limit" },
        { value: "empty", label: "0% (no ring arc)" },
        { value: "unknown", label: "Limit unknown (tokens only)" },
      ],
      "normal",
    ),
    tokens: control.number("Tokens", 68_400, { presets: [0, 812, 9_950, 68_400, 999_499, 1_240_000], min: 0 }),
    compact: control.boolean("Compact chat offered", true),
    state: control.state(
      [
        { value: "closed", label: "Closed" },
        { value: "open", label: "Popover open" },
      ],
      "open",
    ),
    data: control.data(
      [
        { value: "loaded", label: "Cost loaded (LLM and tools)" },
        { value: "llm", label: "LLM only" },
        { value: "tiny", label: "Less than a cent" },
        { value: "zero", label: "Nothing spent ($0.00)" },
        { value: "large", label: "A very large bill" },
        { value: "loading", label: "Cost loading (—)" },
        { value: "failed", label: "Cost failed (Retry link)" },
        { value: "offline", label: "Offline (Retry link)" },
      ],
      "loaded",
      { when: { state: ["open"] } },
    ),
  },
  presets: [
    { label: "Filling, closed", values: { level: "filling", state: "closed" } },
    { label: "Full, no compact", values: { level: "full", compact: false } },
    { label: "Huge chat, huge bill", values: { tokens: 1_240_000, level: "over", data: "large" } },
  ],
  api: (ctx) => ({
    "GET /sessions/:id/usage": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? () => fail(500, "Usage is unavailable right now.")
        : ctx.is("data", "offline")
          ? offline
          : costs[ctx.get("data")],
  }),
  render: (ctx) => (
    <ContextUsage
      sessionId={chats.slugify.id}
      usage={usageOf(ctx)}
      onCompact={ctx.on("compact") ? () => undefined : undefined}
    />
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.click("[data-chat-part=context]")
    await play.find("[data-chat-part=context-popover]")
  },
})
