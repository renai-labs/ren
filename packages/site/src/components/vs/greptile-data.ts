import { CLOSING, HERO_EMBED, migration, ONLY_IN_REN, type ReviewVsPage } from "./review-vs.js"

export const GREPTILE: ReviewVsPage = {
  slug: "greptile",
  name: "Greptile",
  logo: "/logos/greptile.svg",
  logoTone: "color",
  color: { dark: "#28e99f", light: "#0f7a52" },
  meta: {
    title: "The open-source Greptile alternative",
    description:
      "Ren reviews every pull request on the model you pick and the Claude or ChatGPT plan you already pay for. Open source, with no credits to buy.",
  },
  hero: {
    before: "Catch more bugs than",
    after: "Greptile, and pay less.",
    lead: "Ren reviews every pull request on the Claude or ChatGPT plan you already pay for, with rules your team keeps in Git. It’s open source, so you can read and change how it reviews.",
    embed: HERO_EMBED,
  },
  price: {
    first: "Greptile charges $1 to $10 a review.",
    second: "The gap grows with every review.",
    lead: "Greptile bills each review in prepaid credits at $1 each: 1 for Base, 3 for Plus and 10 for Apex. Ren reviews on the Claude or ChatGPT plan you pay for today. This uses Greptile’s cheapest tier.",
    unit: { label: "Reviews a month", plural: "reviews" },
    start: 270,
    presets: [
      { count: 270, label: "Ren’s repo, 270" },
      { count: 1000, label: "1,000" },
      { count: 5000, label: "5,000" },
      { count: 10_000, label: "10,000" },
    ],
    // oxlint-disable-next-line ren/no-comments -- The source of a published price: greptile.com/pricing on 9 December 2026, a Base review costs 1 credit at $1; Plus costs 3 and Apex 10.
    perUnit: 1,
  },
  stack: {
    first: "Everything Greptile does,",
    second: "on a stack you control.",
    lead: "Greptile Cloud runs on Greptile’s servers, on models it picks for you, and bills every review in credits. Self-hosting needs an Enterprise contract. Ren is open source: choose the model, host it anywhere, and chain review into your SDLC with agent factories.",
  },
  onlyInRen: ONLY_IN_REN,
  compare: { first: "Ren and Greptile,", second: "side by side." },
  compareGroups: [
    {
      name: "Pull request reviews",
      rows: [
        { label: "Review each pull request when it’s opened or marked ready", ren: true, them: true },
        { label: "Review again after each new push", ren: false, them: true },
        { label: "Review when someone mentions it", ren: true, them: true },
        { label: "Answer questions in the pull request", ren: true, them: true },
        { label: "Comments on the exact lines", ren: true, them: true },
        { label: "A summary and walkthrough of the change", ren: true, them: true },
        { label: "A confidence score, and a status check you can require", ren: true, them: true },
        { label: "Approve low-risk pull requests on its own", ren: true, them: true },
        { label: "Choose how deep each review goes", ren: false, them: true },
        { label: "A security review with dependency scanning", ren: false, them: true },
      ],
    },
    {
      name: "Rules and context",
      rows: [
        { label: "Review rules in plain English", ren: true, them: true },
        { label: "Settings as files in Git", ren: true, them: true },
        { label: "Memory of your team’s preferences that you can see and edit", ren: true, them: true },
        { label: "Context from your own MCP servers", ren: true, them: false },
        { label: "Web search during a review", ren: true, them: false },
        { label: "Context from Linear issues", ren: true, them: true },
        { label: "Context from other repositories you link", ren: false, them: true },
        { label: "A graph of your whole codebase used during review", ren: false, them: true },
      ],
    },
    {
      name: "Fix what review finds",
      rows: [
        { label: "Fix review findings and push the change itself", ren: true, them: false },
        { label: "Send a finding to your coding agent in one click", ren: false, them: true },
        { label: "Turn review comments into Linear issues", ren: true, them: false },
      ],
    },
    {
      name: "Agents beyond review",
      rows: [
        { label: "An agent in Slack", ren: true, them: false },
        { label: "Run agents on a schedule or from a webhook", ren: true, them: false },
        { label: "Chain agents into a pipeline, with a person approving the result", ren: true, them: false },
      ],
    },
    {
      name: "Where it works",
      rows: [
        { label: "GitHub", ren: true, them: true },
        { label: "GitLab and Bitbucket", ren: false, them: true },
        { label: "GitHub Enterprise Server, Gitea and Perforce", ren: false, them: true },
        { label: "Reviews in the CLI before you push", ren: false, them: true },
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
        { label: "Roles for admins and members", ren: true, them: true },
        { label: "An API and an MCP server", ren: true, them: true },
        { label: "Single sign-on, SCIM and audit logs", ren: false, them: true },
      ],
    },
  ],
  migrate: migration("Greptile", "greptile", "your .greptile/ rules and your dashboard rules, including learned ones"),
  closing: CLOSING,
}
