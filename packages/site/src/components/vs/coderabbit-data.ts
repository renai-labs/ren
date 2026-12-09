import { CLOSING, HERO_EMBED, migration, ONLY_IN_REN, type Quality, type ReviewVsPage } from "./review-vs.js"

const META = {
  title: "The open-source CodeRabbit alternative",
  description:
    "Ren reviews every pull request on the model you pick and the Claude or ChatGPT plan you already pay for. Open source, with no charge for every push.",
}

const HERO = {
  before: "Catch more bugs than",
  after: "CodeRabbit, and pay less.",
  lead: "Ren reviews every pull request on the Claude or ChatGPT plan you already pay for, with rules your team keeps in Git. It’s open source, so you can read and change how it reviews.",
}

const STACK = {
  first: "Everything CodeRabbit does,",
  second: "on a stack you control.",
  lead: "CodeRabbit runs on its own cloud, on models it picks for you, and bills every push it reviews. Ren is open source: choose the model, host it anywhere, and chain review into your SDLC with agent factories.",
}

const COMPARE = { first: "Ren and CodeRabbit,", second: "side by side." }

const PRICE = {
  first: "CodeRabbit charges about $3 a push.",
  second: "Ren costs a fraction of that.",
  lead: "CodeRabbit reviews each push and bills each review. Ren reviews when a pull request opens or when you mention it, on the Claude or ChatGPT plan you pay for today. Set your volume and compare.",
  unit: { label: "Pushes a month", plural: "pushes" },
  start: 700,
  presets: [
    { count: 700, label: "Ren’s repo, 700" },
    { count: 2000, label: "2,000" },
    { count: 10_000, label: "10,000" },
    { count: 20_000, label: "20,000" },
  ],
  // oxlint-disable-next-line ren/no-comments -- The source of a published price: ren's 1,347 pushes from 11 October to 8 December 2026 replayed on CodeRabbit's defaults (files per push after its path filters, pause after 5 reviews), half Essentials and half Advanced.
  perUnit: 4008 / 1347,
}

const QUALITY: Quality = {
  first: "CodeRabbit missed 119 bugs.",
  second: "Ren caught them in one review.",
  lead: {
    before: "On 45 merged pull requests from the open-source ",
    repo: { name: "t3code", href: "https://github.com/pingdotgg/t3code" },
    after:
      " repository, Ren found 157 real bugs to CodeRabbit’s 61. The authors later fixed bugs that only Ren had flagged.",
  },
  metrics: [
    {
      label: "Real bugs found",
      detail: "Reported bugs that turned out to be real",
      ren: 157,
      them: 61,
      better: "more",
    },
    {
      label: "Unique bugs caught",
      detail: "Real bugs the other reviewer missed",
      ren: 119,
      them: 23,
      better: "more",
    },
    {
      label: "False alarms",
      detail: "Reported bugs that weren’t real. Fewer is better",
      ren: 25,
      them: 18,
      better: "fewer",
    },
    {
      label: "PR review quality",
      detail: "Pull requests with the better review. 14 tied",
      ren: 28,
      them: 3,
      better: "more",
    },
  ],
  href: "https://github.com/renai-labs/evals/tree/main/t3-code-review",
}

const COMPARE_GROUPS = [
  {
    name: "Pull request reviews",
    rows: [
      { label: "Review each pull request when it’s opened or marked ready", ren: true, them: true },
      { label: "Review again after each new push", ren: false, them: true },
      { label: "Review when someone mentions it", ren: true, them: true },
      { label: "Answer questions in the pull request", ren: true, them: true },
      { label: "Comments on the exact lines", ren: true, them: true },
      { label: "A summary and walkthrough of the change", ren: true, them: true },
      { label: "A merge risk rating and a required status check", ren: true, them: true },
      { label: "Approve low-risk pull requests on its own", ren: true, them: true },
    ],
  },
  {
    name: "Rules and context",
    rows: [
      { label: "Review rules in plain English", ren: true, them: true },
      { label: "Settings as files in Git", ren: true, them: true },
      { label: "Memory of your team’s preferences that you can see and edit", ren: true, them: true },
      { label: "Context from your own MCP servers", ren: true, them: true },
      { label: "Web search during a review", ren: true, them: true },
      { label: "50+ linters and security scanners built in", ren: false, them: true },
    ],
  },
  {
    name: "Fix what review finds",
    rows: [
      { label: "Fix review findings and push the change", ren: true, them: true },
      { label: "One-click fixes from a review comment", ren: false, them: true },
      { label: "Turn review comments into Linear issues", ren: true, them: true },
      { label: "Scan the whole codebase for vulnerabilities", ren: false, them: true },
    ],
  },
  {
    name: "Agents beyond review",
    rows: [
      { label: "An agent in Slack", ren: true, them: true },
      { label: "An agent in Discord", ren: false, them: true },
      { label: "Run agents on a schedule or from a webhook", ren: true, them: true },
      { label: "Chain agents into a pipeline, with a person approving the result", ren: true, them: false },
    ],
  },
  {
    name: "Where it works",
    rows: [
      { label: "GitHub", ren: true, them: true },
      { label: "GitHub Enterprise Server, GitLab, Azure DevOps and Bitbucket", ren: false, them: true },
      { label: "Reviews in the IDE and CLI before you push", ren: false, them: true },
      { label: "Mobile app", ren: true, them: false },
    ],
  },
  {
    name: "Models and cost",
    rows: [
      { label: "Choose the model, and see which one ran", ren: true, them: false },
      { label: "Run on your Claude or ChatGPT subscription", ren: true, them: false },
      { label: "A Free plan", ren: true, them: true },
    ],
  },
  {
    name: "Where it runs",
    rows: [
      { label: "Open source, under the MIT license", ren: true, them: false },
      { label: "Run it on your own machine or cloud, on any plan", ren: true, them: false },
    ],
  },
  {
    name: "Teams and enterprises",
    rows: [
      { label: "Roles for owners, admins and members", ren: true, them: true },
      { label: "An API and an MCP server", ren: true, them: true },
      { label: "Single sign-on, SCIM and audit logs", ren: false, them: true },
    ],
  },
]

export const CODERABBIT: ReviewVsPage = {
  slug: "coderabbit",
  name: "CodeRabbit",
  meta: META,
  color: { dark: "#ff8a4c", light: "#c2410c" },
  price: PRICE,
  quality: QUALITY,
  closing: CLOSING,
  logo: "/logos/coderabbit.svg",
  logoTone: "color",
  hero: {
    ...HERO,
    embed: HERO_EMBED,
  },
  stack: STACK,
  onlyInRen: ONLY_IN_REN,
  compare: COMPARE,
  compareGroups: COMPARE_GROUPS,
  migrate: migration("CodeRabbit", "coderabbit", "your .coderabbit.yaml rules and exported Learnings"),
}
