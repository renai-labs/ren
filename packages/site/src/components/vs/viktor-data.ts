import { CLOSING, ONLY_IN_REN, type TeamVsPage } from "./team-vs.js"

const COMPARE_GROUPS = [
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
      { label: "An email address you can send work to", ren: false, them: true },
    ],
  },
  {
    name: "Models and cost",
    rows: [
      { label: "Choose the model, and see which one ran", ren: true, them: true },
      { label: "Run on your Claude or ChatGPT subscription", ren: true, them: false },
      { label: "Bring your own API keys", ren: true, them: true },
      { label: "280+ models at API prices, with 0% markup", ren: true, them: false },
      { label: "See what each member and model costs", ren: true, them: true },
      { label: "A free plan, not only one-time credits", ren: true, them: false },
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
      { label: "Memory you can see and correct", ren: true, them: true },
      { label: "Import memory from another assistant", ren: true, them: false },
      { label: "Preview, share and publish pages", ren: true, them: true },
      { label: "Apps with their own server code and database", ren: true, them: true },
      { label: "Sign-in and your own domain for a published app", ren: false, them: true },
      { label: "Create images", ren: true, them: true },
      { label: "Write code and open pull requests", ren: true, them: true },
    ],
  },
  {
    name: "Agents working together",
    rows: [
      { label: "Several agents, each with its own job, from a template", ren: true, them: false },
      { label: "Chain agents so a task moves from one to the next", ren: true, them: false },
      { label: "Agents take initiative without being asked", ren: false, them: true },
    ],
  },
  {
    name: "Where you work with them",
    rows: [
      { label: "Web app, mobile app and Slack", ren: true, them: true },
      { label: "WhatsApp", ren: true, them: false },
      { label: "iMessage", ren: true, them: true },
      { label: "Desktop app and Microsoft Teams", ren: false, them: true },
      { label: "Phone calls, Discord and Telegram", ren: false, them: true },
    ],
  },
  {
    name: "Approvals and privacy",
    rows: [
      { label: "Ask before an agent sends, spends or deletes, with your own rules", ren: true, them: true },
      { label: "Rules for each channel or space", ren: true, them: true },
      { label: "Different permissions for each agent", ren: true, them: false },
      { label: "Secrets kept out of the chat", ren: true, them: true },
      { label: "A vault for passwords and cards", ren: true, them: true },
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
      { label: "An API for your own tools", ren: true, them: true },
      { label: "Single sign-on and audit logs", ren: false, them: true },
      { label: "A SOC 2 report", ren: false, them: true },
    ],
  },
]

export const VIKTOR: TeamVsPage = {
  slug: "viktor",
  name: "Viktor",
  logo: "/logos/viktor.svg",
  logoTone: "color",
  meta: {
    title: "The open-source Viktor alternative",
    description:
      "AI teammates like Viktor, as many as your team needs. Ren is open source, and runs on your Claude or ChatGPT plan, your own API keys, or Ren’s 280+ models at API prices.",
  },
  hero: {
    before: "The open-source",
    after: "Viktor alternative.",
    lead: "Ren gives your team agents that work in Slack, the app and email, each with its own job. Read the code, run it on your own cloud, and pay only what the models and machines cost.",
    embed: {
      src: "viktor-hero.html",
      query: "embed=.shot",
      label:
        "Ren at work for Quillfeather in Slack, in the Ren app and by email: weekly metrics, onboarding, the month-end close, a checkout fix, ad spend, feature requests and support tickets. Animated preview",
      focusX: 716 / 1200,
      pausable: true,
      views: [
        { label: "On Slack", icon: "slack" },
        { label: "In the app", icon: "ren" },
        { label: "By email", icon: "mail" },
      ],
    },
  },
  stack: {
    first: "An AI teammate like Viktor,",
    second: "on a stack you control.",
    lead: "Viktor runs only on its own cloud, as one agent for the whole workspace, and bills each task in credits. Ren is open source: choose every layer, host it anywhere, and design your own agent factories by chaining multiple agents together.",
  },
  onlyInRen: ONLY_IN_REN,
  compare: { first: "Ren and Viktor,", second: "side by side." },
  compareGroups: COMPARE_GROUPS,
  color: { dark: "#947fff", light: "#6748fd" },
  price: {
    first: "Viktor bills you per task.",
    second: "Ren bills at cost, with 0% markup.",
    lead: "Viktor turns each task into credits and doesn’t say what a credit buys. Ren runs on your AI subscription, your own API keys or Ren credits, and publishes every rate.",
    creditPrice: 0.0025,
    minPlan: 50,
    task: { label: "Complex workflows", credits: 500, minutes: 15 },
    unit: { label: "Tasks a month", plural: "tasks" },
    start: 2000,
    presets: [100, 500, 2000, 10_000].map((count) => ({ count, label: count.toLocaleString("en-US") })),
    themNote: "a month, in credits it doesn’t price",
    note: "Each task is a complex workflow: 500 credits, the low end of Viktor’s own estimate. Ren counts each task’s model use at Viktor’s full price for the task, on $200 of Claude or ChatGPT plans for every $10,000 of it, plus 15 minutes of machine time at $0.13 an hour.",
  },
  migrate: {
    first: "Migrate from Viktor",
    second: "in under 5 minutes.",
    prompt:
      "Migrate my Viktor workspace to Ren. Add the Ren MCP server at https://api.useren.ai/mcp and the Viktor MCP server at https://api.viktor.com/mcp, and have me sign in to both. Then follow the migration skill at https://useren.ai/skills/migrate-from-viktor.md. Show me the plan before you change anything.",
    steps: [
      {
        title: "Paste the prompt into Claude Code.",
        detail: "It adds the Ren and Viktor MCP servers, and links the migration skill.",
      },
      {
        title: "Sign in to Ren and to Viktor when it asks.",
        detail: "Pick your Ren organization and your Viktor workspace.",
      },
      {
        title: "Approve the plan, or ask for changes.",
        detail:
          "It moves your skills, memory, routines and instructions into a Ren space. Then reconnect your apps in Ren.",
      },
    ],
    guide: "/docs/developers/mcp/",
    visuals: "viktor-migrate-steps.html",
  },
  pasteInto: "Claude Code",
  closing: CLOSING,
}
