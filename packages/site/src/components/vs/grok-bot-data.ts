import type { VsPage } from "./vs-page.js"

export const PAGE = {
  title: "The open-source Grok Bot alternative",
  description:
    "Everything your Grok Bot does, for your whole team. Ren is open source, runs any model and can use the Claude or ChatGPT subscription you already have.",
}

export const HERO = {
  before: "Your team’s",
  after: "Grok Bot, open source.",
  lead: "Everything your Grok Bot does, for your whole team. Agents pick up tasks from Slack and your board, and come back with a pull request, a report or a reply ready to send.",
}

export const STACK = {
  first: "Everything Grok Bot does,",
  second: "on a stack you control.",
  lead: "Grok Bot runs only on Cursor’s cloud, on a model it picks for you. Ren is open source: choose every layer, host it anywhere, and design your own agent factories by chaining multiple agents together.",
}

export const COMPARE = { first: "Ren and Grok Bot,", second: "side by side." }

export const USAGE = {
  first: "What $200 a month buys,",
  second: "in Ren and in Grok Bot.",
  lead: "The same $200 buys 7× the usage on a Claude or ChatGPT plan in Ren, and each agent runs the frontier model you pick for it, instead of only Grok’s.",
  ren: { plan: "Claude Ultra in Ren", price: "$200 a month", usage: 14_000, markup: "0% markup" },
  grok: {
    plan: "Grok Ultra",
    price: "$200 a month, per seat",
    usage: 2000,
    pool: "from a weekly pool shared with Cursor and the Grok apps",
  },
}

export const MIGRATE = { first: "Migrate from Grok Bot", second: "in under 5 minutes." }

export const CLOSING = {
  first: "Start on the subscription",
  second: "you already have.",
  lead: "Your agents run on the Claude or ChatGPT plan you pay for today, with 0% markup. Team plans start at $50 a month.",
}

export const COMPARE_GROUPS = [
  {
    name: "Message and collaborate",
    rows: [
      { label: "Message an agent, attach files and find prior work", ren: true, them: true },
      { label: "Redirect work in progress", ren: true, them: true },
      { label: "Review a draft before it is sent", ren: true, them: true },
      { label: "Dictate, send a voice memo or start a voice chat", ren: false, them: true },
    ],
  },
  {
    name: "Use the computer and apps",
    rows: [
      { label: "Connect apps, second accounts and your own MCP tools", ren: true, them: true },
      { label: "90+ apps managed by Ren, with no account or API key, paid with Ren credits", ren: true, them: false },
      { label: "A cloud computer with a browser, files and a terminal", ren: true, them: true },
      { label: "Keep working when your laptop is closed", ren: true, them: true },
      { label: "Watch computer work, and take over for a sensitive step", ren: true, them: true },
      { label: "Give your agents an email address", ren: false, them: true },
    ],
  },
  {
    name: "Models and cost",
    rows: [
      { label: "Choose the model, and see which one ran", ren: true, them: false },
      { label: "Run on your Claude or ChatGPT subscription", ren: true, them: false },
      { label: "See what each space, member, agent and model costs", ren: true, them: false },
      { label: "A Free plan with agents", ren: true, them: false },
    ],
  },
  {
    name: "Skills and routines",
    rows: [
      { label: "Routines on a schedule, or from an app event or webhook", ren: true, them: true },
      { label: "Save and share skills", ren: true, them: true },
      { label: "Teach a workflow by demonstration", ren: false, them: true },
    ],
  },
  {
    name: "Memory and results",
    rows: [
      { label: "Memory you can see, correct and import", ren: true, them: true },
      { label: "Preview, share and publish pages", ren: true, them: true },
      { label: "Create images", ren: true, them: true },
    ],
  },
  {
    name: "Agents working together",
    rows: [
      { label: "Agents with their own job, from a template", ren: true, them: true },
      { label: "Share agents, and let them hand work off", ren: true, them: true },
      { label: "A primary agent and group chats with several agents", ren: false, them: true },
      { label: "Agents take initiative without being asked", ren: false, them: true },
    ],
  },
  {
    name: "Where you work with them",
    rows: [
      { label: "Web app", ren: true, them: false },
      { label: "Mobile app and Slack", ren: true, them: true },
      { label: "WhatsApp and iMessage", ren: true, them: false },
      { label: "Desktop app and Microsoft Teams", ren: false, them: true },
      { label: "Meetings, phone calls, shopping and X", ren: false, them: true },
    ],
  },
  {
    name: "Approvals and privacy",
    rows: [
      { label: "Ask before an agent sends, spends or deletes, with your own rules", ren: true, them: true },
      { label: "Rules for each space and each agent", ren: true, them: false },
      { label: "Secrets kept out of the chat", ren: true, them: true },
      { label: "A vault for passwords and cards", ren: true, them: true },
      { label: "Auto review of each action", ren: false, them: true },
    ],
  },
  {
    name: "Team agents",
    rows: [
      { label: "Agents and app accounts shared with a team", ren: true, them: true },
      { label: "A separate machine for each team’s agents", ren: true, them: false },
    ],
  },
  {
    name: "Where it runs",
    rows: [
      { label: "Open source, under the MIT license", ren: true, them: false },
      { label: "Run it on your own machine or cloud, and keep your data there", ren: true, them: false },
      { label: "Your setup as files in Git, reviewed before it applies", ren: true, them: false },
    ],
  },
  {
    name: "Teams and enterprises",
    rows: [
      { label: "Limit which sites a computer can reach, and manage machines", ren: true, them: true },
      { label: "An admin API", ren: true, them: true },
      { label: "Single sign-on, audit logs and inference hooks", ren: false, them: true },
      { label: "Private networks and static egress IPs", ren: false, them: true },
    ],
  },
]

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

const MIGRATE_PROMPT = {
  mcp: "https://api.useren.ai/mcp",
  skill: "https://useren.ai/skills/migrate-from-grok-bot.md",
}

export const MIGRATE_PROMPT_TEXT = `Migrate my Bots to Ren. Add the Ren MCP server at ${MIGRATE_PROMPT.mcp}, then follow the migration skill at ${MIGRATE_PROMPT.skill}. Show me the plan before you change anything.`

export const MIGRATE_STEPS = [
  {
    title: "Copy the prompt and paste it into your main Grok Bot.",
    detail: "It links the Ren MCP server and the migration skill.",
  },
  { title: "Authenticate Ren MCP when your Bot asks.", detail: "Sign in to Ren and pick your organization." },
  {
    title: "Approve the migration, or ask for changes.",
    detail: "Your Bot shows you the plan before it moves anything.",
  },
]

export const GROK_BOT: VsPage = {
  slug: "grok-bot",
  name: "Grok Bot",
  logo: "/logos/grok-bot.svg",
  logoTone: "mono",
  hero: {
    ...HERO,
    embed: {
      src: "grok-bot-hero.html",
      query: "embed=.shot",
      label:
        "A Ren chat shared by Anita, Jon and Ana, where an agent runs a product launch over four days. Animated preview",
      focusX: 716 / 1200,
    },
  },
  stack: STACK,
  onlyInRen: ONLY_IN_REN,
  compare: COMPARE,
  compareGroups: COMPARE_GROUPS,
  migrate: { ...MIGRATE, prompt: MIGRATE_PROMPT_TEXT, steps: MIGRATE_STEPS, visuals: "migrate-steps.html" },
}
