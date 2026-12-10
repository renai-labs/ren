import { demoHref, signupHref } from "../../lib/links.js"
import { renCost, themCost } from "./credit-price.js"
import type { TeamVsPage } from "./team-vs.js"

const absolute = (path: string) => new URL(path, import.meta.env.SITE).href
const dollars = (amount: number) => `$${amount.toLocaleString("en-US")}`
const heading = (head: { first: string; second: string }) => `## ${head.first} ${head.second.replace(/\.$/, "")}`

export const teamVsMarkdown = (page: TeamVsPage) => {
  const price = page.price
  return [
    `# ${page.meta.title}`,
    "",
    `> ${page.meta.description}`,
    "",
    `HTML version: ${absolute(`/vs/${page.slug}/`)}`,
    "",
    `${page.hero.before} ${page.hero.after ?? ""} ${page.hero.lead}`,
    "",
    ...(price
      ? [
          heading(price),
          "",
          price.lead,
          "",
          `| Tasks a month | Ren | ${page.name} | ${page.name} costs |`,
          "| --- | --- | --- | --- |",
          price.presets
            .map((preset) => {
              const tasks = preset.count
              const them = themCost(tasks, price.task, price)
              const ren = renCost(tasks, price.task, price)
              return `| ${tasks.toLocaleString("en-US")} | ${dollars(ren)} | ${dollars(them)} | ${them > ren ? `${(them / ren).toFixed(1)}× as much` : `${dollars(ren - them)} less`} |`
            })
            .join("\n"),
          "",
          price.note,
          "",
        ]
      : []),
    heading(page.stack),
    "",
    page.stack.lead,
    "",
    page.onlyInRen.map((item) => `- **${item.title}.** ${item.body}`).join("\n"),
    "",
    heading(page.compare),
    "",
    ...page.compareGroups.flatMap((group) => [
      `### ${group.name}`,
      "",
      `| Feature | Ren | ${page.name} |`,
      "| --- | --- | --- |",
      group.rows.map((row) => `| ${row.label} | ${row.ren ? "Yes" : "No"} | ${row.them ? "Yes" : "No"} |`).join("\n"),
      "",
    ]),
    ...(page.usage
      ? [
          heading(page.usage),
          "",
          page.usage.lead,
          "",
          "| Plan | Price | What it buys |",
          "| --- | --- | --- |",
          `| ${page.usage.ren.plan} | ${page.usage.ren.price} | ${dollars(page.usage.ren.usage)}+ of usage at API prices, with ${page.usage.ren.markup} from Ren |`,
          `| ${page.usage.them.plan} | ${page.usage.them.price} | ${dollars(page.usage.them.usage)} ${page.usage.them.note.replace(/\.$/, "")} |`,
          "",
        ]
      : []),
    heading(page.migrate),
    "",
    page.migrate.steps.map((step, index) => `${index + 1}. ${step.title} ${step.detail}`).join("\n"),
    "",
    `The prompt to paste into ${page.pasteInto}:`,
    "",
    "```text",
    page.migrate.prompt,
    "```",
    "",
    `Migration guide: ${absolute(page.migrate.guide ?? "/docs/ren-mcp/")}`,
    "",
    heading(page.closing),
    "",
    page.closing.lead,
    "",
    `- [Get started](${signupHref(`${page.slug}-md`)})`,
    `- [Book a demo](${demoHref(`${page.slug}-md`)})`,
    `- [Pricing](${absolute("/pricing/")})`,
    `- [Documentation](${absolute("/llms.txt")})`,
    "",
  ].join("\n")
}
