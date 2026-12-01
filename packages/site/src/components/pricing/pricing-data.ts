export const TEAM_TIER_MIN = 50
export const TEAM_TIER_MAX = 10000

export const TEAM_TIERS = [
  TEAM_TIER_MIN,
  75,
  100,
  150,
  200,
  300,
  400,
  500,
  750,
  1000,
  1500,
  2000,
  3000,
  4000,
  5000,
  7500,
  TEAM_TIER_MAX,
]

export const COMPUTE_HOURS_PER_USD = 7
export const BROWSER_HOURS_PER_USD = 16

export const FREE_INCLUDES = [
  "Spaces, agents, tasks and automations",
  "Slack, GitHub and 350+ apps on your own accounts",
  "Work from the app, Slack, GitHub, CLI and MCP",
  "Your own Claude or ChatGPT subscription",
  "Follow each agent’s work step by step",
]

export const ENTERPRISE_INCLUDES = [
  "On-premises deployment in your own infrastructure",
  "A forward deployed engineer working with your team",
  "Help with security and compliance reviews",
  "Priority support from the Ren team",
]

export const USAGE_SUMMARY = [
  { value: "$0 per seat", label: "One plan for the whole organization" },
  { value: "0% markup", label: "Models at API prices" },
  { value: "$0", label: "On your own Claude or ChatGPT subscription" },
]

export const INFERENCE_RATES = [
  { label: "Chat models", detail: "Claude, GPT, Gemini and 280+ more", value: "per token" },
  { label: "Image generation", detail: "GPT Image and Gemini", value: "per image" },
  { label: "Video generation", detail: "Sora 2 and Veo 3", value: "per second" },
]

export const BROWSER_RATES = [
  { label: "Headless", value: "$0.06" },
  { label: "Headful", value: "$0.48" },
  { label: "Headful with GPU", value: "$2.88" },
]

export const COMPUTE_RATES = [
  { cpu: 1, value: "$0.07" },
  { cpu: 2, value: "$0.13", note: "Standard" },
  { cpu: 4, value: "$0.27" },
  { cpu: 6, value: "$0.40" },
  { cpu: 8, value: "$0.53" },
]

export const MANAGED_APP_RATES = [
  { label: "Web search", detail: "Exa, Tavily, Perplexity", value: "$1" },
  { label: "Scraping", detail: "Firecrawl, Spider, Apify", value: "$1" },
  { label: "People and companies", detail: "Apollo.io, Hunter, Lusha", value: "$2.45" },
  { label: "SEO", detail: "DataForSEO, Moz, Majestic", value: "$0.15" },
  { label: "Market data", detail: "Tiingo, Twelve Data", value: "$1" },
  { label: "Social", detail: "X, YouTube, Meta Ad Library", value: "$0" },
]

interface CompareRow {
  label: string
  help?: string | undefined
  free: boolean
}

const row = (label: string, help?: string): CompareRow => ({ label, help, free: true })

const onTeam = (label: string, help: string): CompareRow => ({ label, help, free: false })

export const COMPARE_GROUPS: { name: string; rows: CompareRow[] }[] = [
  {
    name: "Usage",
    rows: [row("Your own Claude or ChatGPT subscription")],
  },
  {
    name: "Ren credits pay for",
    rows: [
      onTeam("Ren inference", "Use any of Ren’s 280+ models with no subscription of your own."),
      onTeam(
        "Apps managed by Ren",
        "90+ apps, such as Firecrawl and Apollo.io, run on Ren’s accounts. No API keys needed.",
      ),
      onTeam("Browser use", "Agents work on websites in a cloud browser. You can watch the page and take control."),
      onTeam("Compute", "The machines your agents work on."),
      onTeam(
        "Image and video generation",
        "Generate images with GPT Image and Gemini, and video with Sora 2 and Veo 3, at each model’s API price.",
      ),
      onTeam("Subscription fallback", "When your subscription reaches its limit, calls move to Ren’s models."),
    ],
  },
  {
    name: "Run and control work",
    rows: [
      row("Chats from anywhere", "Start a chat from the web or mobile app, Slack, GitHub or Ren MCP."),
      row("Schedules"),
      row("Webhooks"),
      row("Subagents", "Agents call other agents as helpers for parts of a task."),
      row("Permissions and approvals"),
      row("Agent questions", "Ren pauses and asks when it needs a decision. Pick an answer or type your own."),
    ],
  },
  {
    name: "Organize and reuse",
    rows: [
      row(
        "Spaces",
        "A space keeps one team’s or client’s chats, tasks, files, apps and agents together. Only its members can see it.",
      ),
      row("Tasks"),
      row("Agents"),
      row(
        "Skills",
        "Teach agents your team’s repeatable work. A skill is a folder of instructions, and can come from a GitHub repository.",
      ),
      row("Factories", "Chain agents, such as plan, build, review and QA, so work moves from one to the next."),
      row(
        "Import your setup",
        "Bring repositories, instructions, agents, skills and MCP servers from Claude Code, Codex or OpenCode.",
      ),
    ],
  },
  {
    name: "Context and storage",
    rows: [
      row("Repositories"),
      row("Drive", "Files that people and agents share, for the organization and for each space. Up to 100 MB a file."),
      row("Memory", "Ren keeps what it learns between chats, for the organization and for each space."),
      row("Instructions"),
      row("Databases for artifacts"),
      row(
        "Secrets and app accounts",
        "Keep a secret or an app account personal, or share it with a space or the whole organization.",
      ),
    ],
  },
  {
    name: "Create and share",
    rows: [
      row("Documents, spreadsheets and PDFs"),
      row("Slides"),
      row("Dashboards, reports and small apps"),
      row("Shareable chat record"),
    ],
  },
  {
    name: "Models and machines",
    rows: [
      row("280+ models from 20+ providers"),
      row("Your own API keys"),
      row("Machine sizes", "From 1 to 8 vCPUs and 1 to 8 GB of memory."),
      row("Custom machines", "Add your packages and build commands, and limit which hosts a machine can reach."),
    ],
  },
  {
    name: "Team and developer tools",
    rows: [
      row("Members and roles"),
      row("Shared spaces", "Everyone in a space sees its chats and results, and can use its secrets and app accounts."),
      row("Usage", "See cost by space, member, agent and model, for the last 7, 30 or 90 days."),
      row("Activity", "Every step of a chat, with its inputs and outputs."),
      row("CLI, API and MCP server"),
      row(
        "Infrastructure as code",
        "Keep your whole setup as files in Git. Review each change as a plan before it applies.",
      ),
    ],
  },
  {
    name: "Apps and channels",
    rows: [
      row("Slack"),
      row("GitHub"),
      row("Linear"),
      row("Telegram"),
      row("Email", "Give a space its own address that receives work and replies in the same thread."),
      row("350+ apps on your own accounts"),
      row("Your own MCP servers"),
    ],
  },
]

export const FAQ_ITEMS = [
  {
    question: "What are credits?",
    answer:
      "Ren credits pay for model calls, the time machines run and paid tools. Model calls on your own Claude or ChatGPT subscription are paid to that provider.",
  },
  {
    question: "Do unused credits roll over?",
    answer: "No. Unused credits expire after 31 days and do not roll over.",
  },
  {
    question: "What happens when I run out of credits?",
    answer:
      "Ren stops and tells you it is out of credits. An admin adds credits in Settings → Billing & plans, then you continue the chat. A schedule stops after 5 failed runs, until you turn it on again.",
  },
  {
    question: "Can I connect my Claude or ChatGPT subscription?",
    answer:
      "Yes. An admin connects it in Settings → Providers. Calls to that provider’s models then run on your subscription, and the provider bills you for them.",
  },
  {
    question: "How does Team pricing work?",
    answer:
      "Choose a monthly plan from $50 to $10,000. The plan price is what your organization can spend that month on AI inference, compute, browser use and apps managed by Ren. Every plan includes the full platform.",
  },
  {
    question: "How do I upgrade, downgrade or cancel?",
    answer:
      "Open Settings → Billing & plans. An upgrade starts once the payment clears, usually in under a minute. A downgrade starts on your next billing date. If you cancel, you keep your plan until your next billing date, then move to Free.",
  },
  {
    question: "What persists between chats?",
    answer:
      "A space keeps its Drive, memory, instructions, secrets and repositories across chats. Files outside Drive can be lost when Ren replaces a machine, so save what must last in Drive or a repository.",
  },
]
