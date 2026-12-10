import type { VsPage } from "./vs-page.js"

export interface Price {
  first: string
  second: string
  lead: string
  unit: { label: string; plural: string }
  start: number
  presets: readonly { count: number; label: string }[]
  perUnit: number
}

export interface ReviewMetric {
  label: string
  detail: string
  ren: number
  them: number
  better: "more" | "fewer"
}

export interface Quality {
  first: string
  second: string
  lead: { before: string; repo: { name: string; href: string }; after: string }
  metrics: readonly ReviewMetric[]
  href: string
}

export interface ReviewVsPage extends VsPage {
  meta: { title: string; description: string }
  color: { dark: string; light: string }
  price: Price
  quality?: Quality
  closing: { first: string; second: string; lead: string }
}

// oxlint-disable-next-line ren/no-comments -- The source of a published price: $200 of Claude and ChatGPT plans is assumed to cover about $10,000 of API-priced inference, at about $2.99 a review.
export const PLANS = { price: 200, value: 10_000, perReview: 0.299 * 10 }
// oxlint-disable-next-line ren/no-comments -- The source of a published price: E2B at $0.000037 a second for 2 vCPU and 2 GiB, for 9.5 minutes reviewing, 5 running linters and 10 idle before the machine pauses.
const SANDBOX_PER_REVIEW = ((9.5 + 5 + 10) / 60) * 0.1332

export const renCost = (pushes: number) =>
  PLANS.price * Math.max(1, Math.ceil((pushes * PLANS.perReview) / PLANS.value)) + SANDBOX_PER_REVIEW * pushes

export const renLeads = (metric: ReviewMetric) =>
  metric.better === "more" ? metric.ren > metric.them : metric.ren < metric.them

export const dollars = (amount: number) => `$${Math.round(amount).toLocaleString("en-US")}`

export const ONLY_IN_REN = [
  {
    title: "Open source",
    body: "MIT-licensed on GitHub. Read the reviewer’s instructions and change how it reviews, instead of only muting it.",
    tile: "open",
  },
  {
    title: "Agent factories",
    body: "Review is one step. Findings go to a build agent that fixes them, and a person approves the result.",
    tile: "factory",
  },
  {
    title: "Self-hosting on any plan",
    body: "Run the reviewer on your own machine or cloud, on any plan. Your code and repository keys stay where you run it.",
    tile: "run",
  },
] as const

export const CLOSING = {
  first: "Start on the subscription",
  second: "you already have.",
  lead: "Your agents run on the Claude or ChatGPT plan you pay for today, with 0% markup. Team plans start at $50 a month.",
}

export const migration = (name: string, slug: string, moves: string) => ({
  first: `Migrate from ${name}`,
  second: "in under 5 minutes.",
  prompt: `Migrate my ${name} setup to Ren. Add the Ren MCP server at https://api.useren.ai/mcp, then follow the migration skill at https://useren.ai/skills/migrate-from-${slug}.md. Show me the plan before you change anything.`,
  steps: [
    {
      title: "Paste the prompt into your coding agent in your repository.",
      detail: "It links the Ren MCP server and the migration skill.",
    },
    {
      title: "Sign in to Ren when your agent asks.",
      detail: "Pick your organization and the GitHub repository to review.",
    },
    {
      title: "Approve the plan, or ask for changes.",
      detail: `Your agent moves ${moves} into your Ren space. Then remove the ${name} app.`,
    },
  ],
  visuals: `${slug}-migrate-steps.html`,
})

export const HERO_EMBED = {
  src: "coderabbit-hero.html",
  query: "embed=.stage",
  label:
    "A GitHub pull request where renagent reviews the change, pushes a fix when the author asks, then reviews it again. Animated preview",
  focusX: 450 / 1200,
  pausable: true,
}
