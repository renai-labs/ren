import { CLOSING, HERO_EMBED, migration, ONLY_IN_REN, type ReviewVsPage } from "./review-vs.js"

export const MACROSCOPE: ReviewVsPage = {
  slug: "macroscope",
  name: "Macroscope",
  logo: "/logos/macroscope.svg",
  logoTone: "color",
  color: { dark: "#8c82ff", light: "#5b4dff" },
  meta: {
    title: "The open-source Macroscope alternative",
    description:
      "Ren reviews every pull request on the model you pick and the Claude or ChatGPT plan you already pay for. Open source, with no charge for every push.",
  },
  hero: {
    before: "Catch more bugs than",
    after: "Macroscope, and pay less.",
    lead: "Ren reviews every pull request on the Claude or ChatGPT plan you already pay for, with rules your team keeps in Git. It’s open source, so you can read and change how it reviews.",
    embed: HERO_EMBED,
  },
  price: {
    first: "Macroscope charges about 76¢ a push.",
    second: "Ren costs a fraction of that.",
    lead: "With its default settings, Macroscope reviews every push and bills each review by the size of its diff: 5¢ per KB, at least 50¢, and 76¢ on average. Ren reviews when a pull request opens or when you mention it, on the plan you pay for today.",
    unit: { label: "Pushes a month", plural: "pushes" },
    start: 700,
    presets: [
      { count: 700, label: "Ren’s repo, 700" },
      { count: 2000, label: "2,000" },
      { count: 10_000, label: "10,000" },
      { count: 20_000, label: "20,000" },
    ],
    // oxlint-disable-next-line ren/no-comments -- The source of a published price: macroscope.com/#pricing on 9 December 2026, "Avg. 76¢ per review" on the default Balanced mode, and every push is billed as its own review.
    perUnit: 0.76,
  },
  stack: {
    first: "Everything Macroscope does,",
    second: "on a stack you control.",
    lead: "Macroscope runs only on its own cloud, its main review runs on models it picks for you, and it bills each review by the size of its diff. Ren is open source: choose the model, host it anywhere, and chain review into your SDLC with agent factories.",
  },
  onlyInRen: ONLY_IN_REN,
  quality: {
    first: "Macroscope missed 133 bugs.",
    second: "Ren caught them in one review.",
    lead: {
      before: "On 45 merged pull requests from the open-source ",
      repo: { name: "t3code", href: "https://github.com/pingdotgg/t3code" },
      after:
        " repository, Ren found 157 real bugs to Macroscope’s 43. The authors later fixed bugs that only Ren had flagged.",
    },
    metrics: [
      {
        label: "Real bugs found",
        detail: "Reported bugs that turned out to be real",
        ren: 157,
        them: 43,
        better: "more",
      },
      {
        label: "Unique bugs caught",
        detail: "Real bugs the other reviewer missed",
        ren: 133,
        them: 19,
        better: "more",
      },
      {
        label: "False alarms",
        detail: "Reported bugs that weren’t real. Fewer is better",
        ren: 25,
        them: 7,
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
  },
  compare: { first: "Ren and Macroscope,", second: "side by side." },
  compareGroups: [
    {
      name: "Pull request reviews",
      rows: [
        { label: "Review each pull request when it’s opened or marked ready", ren: true, them: true },
        { label: "Review again after each new push", ren: false, them: true },
        { label: "Review when someone mentions it", ren: true, them: true },
        { label: "Answer questions in the pull request", ren: true, them: true },
        { label: "Comments on the exact lines", ren: true, them: true },
        { label: "A summary of the change", ren: true, them: true },
        { label: "A required status check", ren: true, them: true },
        { label: "Approve low-risk pull requests on its own", ren: true, them: true },
        { label: "Choose how deep each review goes", ren: false, them: true },
        { label: "Wait for CI before reviewing", ren: false, them: true },
      ],
    },
    {
      name: "Rules and context",
      rows: [
        { label: "Review rules in plain English", ren: true, them: true },
        { label: "Review rules and checks as files in Git", ren: true, them: true },
        { label: "Memory of your team’s preferences that you can see and edit", ren: true, them: false },
        { label: "Context from your own MCP servers", ren: true, them: true },
        { label: "Web search during a review", ren: true, them: true },
        { label: "Custom checks you write in Markdown, each with its own pass or fail", ren: false, them: true },
        { label: "One set of rules shared across repositories", ren: true, them: true },
      ],
    },
    {
      name: "Fix what review finds",
      rows: [
        { label: "Fix review findings and push the change", ren: true, them: true },
        { label: "One-click fixes from a review comment", ren: false, them: true },
        { label: "Turn review comments into Linear issues", ren: true, them: true },
      ],
    },
    {
      name: "Agents beyond review",
      rows: [
        { label: "An agent in Slack", ren: true, them: true },
        { label: "Run agents on a schedule or from a webhook", ren: true, them: true },
        { label: "Hand findings to a fixing agent, with a person approving the result", ren: true, them: false },
      ],
    },
    {
      name: "Where it works",
      rows: [
        { label: "GitHub", ren: true, them: true },
        { label: "Reviews in the CLI before you push", ren: false, them: true },
        { label: "Mobile app", ren: true, them: false },
      ],
    },
    {
      name: "Models and cost",
      rows: [
        { label: "Choose the model for every review, and see which one ran", ren: true, them: false },
        { label: "Run on your Claude or ChatGPT subscription", ren: true, them: false },
        { label: "A Free plan", ren: true, them: false },
        { label: "Cap spend per review and per pull request", ren: false, them: true },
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
        { label: "Roles for admins and members", ren: true, them: true },
        { label: "An API and an MCP server", ren: true, them: true },
        { label: "Audit logs", ren: false, them: true },
      ],
    },
  ],
  migrate: migration("Macroscope", "macroscope", "your .macroscope/ rules and custom checks"),
  closing: CLOSING,
}
