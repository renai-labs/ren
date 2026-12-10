import type { CreditPrice } from "./credit-price.js"
import type { Usage, VsPage } from "./vs-page.js"

export interface TeamVsPage extends VsPage {
  meta: { title: string; description: string }
  usage?: Usage
  price?: CreditPrice
  color?: { dark: string; light: string }
  pasteInto: string
  closing: { first: string; second: string; lead: string }
}

export const CLOSING = {
  first: "Bring your own models,",
  second: "or use ours at cost.",
  lead: "Run your agents on your Claude or ChatGPT plan or your own API keys, or use Ren’s 280+ models at API prices with 0% markup. Team plans start at $50 a month.",
}

export const ONLY_IN_REN = [
  {
    title: "Open source",
    body: "MIT-licensed on GitHub. Choose the inference, the harness and the sandbox, and swap any of them later.",
    tile: "open",
  },
  {
    title: "Agent factories",
    body: "Chain your agents so a task moves from one to the next, with limits on handoffs and a person who approves the result.",
    tile: "factory",
  },
  {
    title: "Self-hosting",
    body: "Use Ren’s cloud, or run it on your own machine with one command or in your own infrastructure. Your data stays where you run it.",
    tile: "run",
  },
] as const

export const REN_USAGE = { plan: "Claude Ultra in Ren", price: "$200 a month", usage: 14_000, markup: "0% markup" }

export const migratePrompt = (what: string, slug: string) =>
  `Migrate my ${what} to Ren. Add the Ren MCP server at https://api.useren.ai/mcp, then follow the migration skill at https://useren.ai/skills/migrate-from-${slug}.md. Show me the plan before you change anything.`
