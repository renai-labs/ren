import type { BillingSummary, RenInferenceConnection } from "@ren/client"
import { CreditsCard } from "../../../../src/components/credits-card.js"
import { SubscriptionMeters } from "../../../../src/components/subscription-meters.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const usd = 1_000_000

const credits: Readonly<Record<string, Pick<BillingSummary, "availableMicroUsd" | "grantedMicroUsd">>> = {
  some: { availableMicroUsd: 37.42 * usd, grantedMicroUsd: 50 * usd },
  low: { availableMicroUsd: 1.18 * usd, grantedMicroUsd: 50 * usd },
  depleted: { availableMicroUsd: 0, grantedMicroUsd: 50 * usd },
  overdrawn: { availableMicroUsd: -4.65 * usd, grantedMicroUsd: 50 * usd },
  none: { availableMicroUsd: 0, grantedMicroUsd: 0 },
  topUp: { availableMicroUsd: 12.5 * usd, grantedMicroUsd: 0 },
  large: { availableMicroUsd: 1_284_516.09 * usd, grantedMicroUsd: 2_500_000 * usd },
}

export default story({
  title: "Credits card",
  section: "Settings",
  description:
    "The billing page's credits card beside the plan card (CreditsCard): what is left in dollars, what was granted and a bar of what remains, red once it runs out. The amounts come from the billing summary.",
  source: ["packages/app/src/components/credits-card.tsx"],
  dropped:
    "Loading and failed data: the billing page draws its skeleton and its own message (Billing page story). Account: the page decides who sees billing. Content: amounts only.",
  width: 360,
  controls: {
    data: control.data([
      { value: "some", label: "Some credits left ($37.42 of $50)" },
      { value: "low", label: "Almost used up" },
      { value: "depleted", label: "Used up (red, empty bar)" },
      { value: "overdrawn", label: "Overdrawn (shown as $0.00, red)" },
      { value: "none", label: "No credits granted (no bar)" },
      { value: "topUp", label: "Credits without a grant (no bar)" },
      { value: "large", label: "Very large amounts" },
    ]),
  },
  presets: [{ label: "Large amounts, narrow", values: { data: "large" }, width: 220 }],
  render: (ctx) => (
    <CreditsCard
      billing={{
        plan: "free",
        planStatus: null,
        renewsAt: null,
        pendingPlan: null,
        ...(credits[ctx.get("data")] ?? credits["some"]!),
      }}
    />
  ),
})

const meterTitles = ["Current session", "Weekly limit (all models)", "Weekly limit (Opus)", "Monthly code review"]

export const Meters = story({
  title: "Subscription meters",
  section: "Settings",
  description:
    "The usage bars of a connected model subscription on the providers page (SubscriptionMeters): one row per limit with its percentage and a countdown to its reset. The meters come from the Ren Inference Service's connection list.",
  source: ["packages/app/src/components/subscription-meters.tsx"],
  dropped:
    "No meters: the providers card shows its own line instead (Providers page story). Account and loading belong to the page.",
  width: 360,
  controls: {
    percent: control.number("First meter's use (%)", 42, { min: 0, max: 150, presets: [0, 42, 100, 130] }),
    unknown: control.boolean("Others not reported yet (—)", false),
    reset: control.select(
      "Resets",
      [
        { value: "hours", label: "In a few hours" },
        { value: "minutes", label: "In minutes" },
        { value: "days", label: "In days" },
        { value: "past", label: "Already passed (hidden)" },
        { value: "none", label: "No reset time" },
      ],
      "hours",
    ),
    count: control.quantity("Meters", 3, [1, 2, 3, 8]),
    title: control.text("First meter's title", meterTitles[0]!),
  },
  presets: [
    { label: "At the limit", values: { percent: 100, reset: "minutes" } },
    { label: "Long title, narrow", values: { title: text.sentences }, width: 240 },
    { label: "Unbreakable title", values: { title: text.unbreakable } },
    { label: "Right-to-left title", values: { title: shape.rtl } },
  ],
  render: (ctx) => {
    const offsets: Readonly<Record<string, number | null>> = {
      hours: 4.2 * 3_600_000,
      minutes: 23 * 60_000,
      days: 3.4 * 86_400_000,
      past: -3_600_000,
      none: null,
    }
    const offset = offsets[ctx.get("reset")] ?? null
    const meters: RenInferenceConnection["meters"] = Array.from({ length: ctx.number("count") }, (_unused, index) => ({
      key: `meter-${index}`,
      title: index === 0 ? ctx.text("title") : (meterTitles[index % meterTitles.length] ?? "Limit"),
      percent: index === 0 ? ctx.number("percent") : ctx.on("unknown") ? null : (index * 23) % 97,
      ...(offset === null ? {} : { resetsAt: new Date(Date.now() + offset * (index + 1)).toISOString() }),
    }))
    return <SubscriptionMeters meters={meters} />
  },
})
