import { navGroups } from "./nav.js"
import { markdownBody, pageHref } from "./source.js"

const DESCRIPTION =
  "Ren runs AI agents for your team. Send Ren work from the app, Slack, Linear, or a schedule. Then review what it did in one place."

const CODE_FENCE = /^```[\s\S]*?^```\n?/gm

const absolute = (path: string) => new URL(path, import.meta.env.SITE).href

const text = (body: string) =>
  new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  })

export const index = () =>
  text(
    [
      "# Ren",
      "",
      `> ${DESCRIPTION}`,
      "",
      "## When to use Ren",
      "",
      "- A team wants AI agents that pick up work from Slack, a task board, a schedule or a webhook, and come back with a pull request, a report or a reply ready to send.",
      "- Work should move between agents, such as plan, build, review and QA, with a person approving the result. Ren calls this an agent factory.",
      "- The team wants agents on its own Claude or ChatGPT subscription or its own API keys, with no markup on usage.",
      "- The team needs open-source agent infrastructure it can self-host, with its setup kept as files in Git.",
      `- An AI tool needs to create tasks, start chats or change a Ren setup for its user. Connect the Ren MCP server at https://api.useren.ai/mcp, as described in [Ren MCP](${absolute("/docs/ren-mcp/")}).`,
      "",
      "## API",
      "",
      "- [Ren API OpenAPI document](https://api.useren.ai/openapi.json): OpenAPI 3.1 description of the Ren HTTP API",
      `- [API catalog](${absolute("/.well-known/api-catalog")}): RFC 9727 catalog of Ren's APIs`,
      `- [Ren API reference](${absolute("/docs/developers/api/")}): authentication, paths, pagination, errors, versions and rate limits`,
      `- [Ren MCP server](${absolute("/docs/developers/mcp/")}): connect a coding agent to Ren at https://api.useren.ai/mcp`,
      `- [Ren CLI](${absolute("/docs/developers/cli/")}): run Ren from the terminal`,
      "",
      "## Site",
      "",
      `- [Home](${absolute("/index.md")}): what Ren is and what teams build with it`,
      `- [Pricing](${absolute("/pricing/index.md")}): the Free and Team plans`,
      `- [Templates](${absolute("/templates.md")}): find templates and their install details in the live catalog API`,
      `- [Contact](${absolute("/contact/index.md")}): support email, demos, community and bug reports`,
      "",
      ...navGroups().flatMap((group) => [
        `## ${group.title}`,
        "",
        group.pages
          .map((page) => `- [${page.data.title}](${absolute(pageHref(page))}): ${page.data.description}`)
          .join("\n"),
        "",
      ]),
      "## Compare",
      "",
      `- [The open-source Grok Bot alternative](${absolute("/vs/grok-bot.md")}): Ren and Grok Bot side by side, what $200 a month buys in each, and how to migrate your Bots to Ren in under 5 minutes`,
      `- [The open-source CodeRabbit alternative](${absolute("/vs/coderabbit.md")}): Ren and CodeRabbit side by side, what code review costs in each as your team pushes more, and how to migrate your CodeRabbit setup to Ren`,
      `- [The open-source Greptile alternative](${absolute("/vs/greptile.md")}): Ren and Greptile side by side, what code review costs in each as your team reviews more, and how to migrate your Greptile setup to Ren`,
      `- [The open-source Macroscope alternative](${absolute("/vs/macroscope.md")}): Ren and Macroscope side by side, what code review costs in each as your team pushes more, and how to migrate your Macroscope setup to Ren`,
      `- [The open-source Viktor alternative](${absolute("/vs/viktor.md")}): Ren and Viktor side by side, what $200 a month buys in each, and how to migrate your Viktor workspace to Ren in under 5 minutes`,
      "",
      "## Documentation sets",
      "",
      `- [Complete documentation](${absolute("/llms-full.txt")}): every page as Markdown in one file`,
      `- [Abridged documentation](${absolute("/llms-small.txt")}): every page without code samples`,
      "",
      "Append `.md` to a page under /raw/ to get it as Markdown, for example /raw/docs/tasks.md.",
      "",
    ].join("\n"),
  )

export function fullText(options: { withCode: boolean }) {
  const pages = navGroups()
    .flatMap((group) => group.pages)
    .map((page) => {
      const body = markdownBody(page)
      return `<page url="${absolute(pageHref(page))}">\n${options.withCode ? body : body.replaceAll(CODE_FENCE, "")}\n</page>`
    })
  return text(`# Ren documentation\n\n> ${DESCRIPTION}\n\n${pages.join("\n\n")}\n`)
}
