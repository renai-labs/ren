import { demoHref, signupHref } from "../../lib/links.js"
import { dollars, renCost, type ReviewVsPage } from "./review-vs.js"

const absolute = (path: string) => new URL(path, import.meta.env.SITE).href
const heading = (head: { first: string; second: string }) => `## ${head.first} ${head.second.replace(/\.$/, "")}`

export const reviewVsMarkdown = (page: ReviewVsPage) =>
  [
    `# ${page.meta.title}`,
    "",
    `> ${page.meta.description}`,
    "",
    `HTML version: ${absolute(`/vs/${page.slug}/`)}`,
    "",
    `${page.hero.before} ${page.hero.after ?? ""} ${page.hero.lead}`,
    "",
    heading(page.price),
    "",
    page.price.lead,
    "",
    `| ${page.price.unit.label} | ${page.name} | Ren | ${page.name} costs |`,
    "| --- | --- | --- | --- |",
    page.price.presets
      .map((preset) => {
        const them = page.price.perUnit * preset.count
        const ren = renCost(preset.count)
        return `| ${preset.count.toLocaleString("en-US")} | ${dollars(them)} | ${dollars(ren)} | ${(them / ren).toFixed(1)}× as much |`
      })
      .join("\n"),
    "",
    heading(page.stack),
    "",
    page.stack.lead,
    "",
    page.onlyInRen.map((item) => `- **${item.title}.** ${item.body}`).join("\n"),
    "",
    ...(page.quality
      ? [
          heading(page.quality),
          "",
          `${page.quality.lead.before}[${page.quality.lead.repo.name}](${page.quality.lead.repo.href})${page.quality.lead.after} [Read the full report](${page.quality.href}).`,
          "",
          `| | What it counts | Ren | ${page.name} |`,
          "| --- | --- | --- | --- |",
          page.quality.metrics
            .map((metric) => `| ${metric.label} | ${metric.detail} | ${metric.ren} | ${metric.them} |`)
            .join("\n"),
          "",
        ]
      : []),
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
    heading(page.migrate),
    "",
    page.migrate.steps.map((step, index) => `${index + 1}. ${step.title} ${step.detail}`).join("\n"),
    "",
    "The prompt to paste into your coding agent:",
    "",
    "```text",
    page.migrate.prompt,
    "```",
    "",
    `Migration guide: ${absolute("/docs/ren-mcp/")}`,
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
