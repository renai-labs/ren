import { access, readFile, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import type { AstroIntegration } from "astro"
import { fromHtml } from "hast-util-from-html"
import { toMdast } from "hast-util-to-mdast"
import { gfmToMarkdown } from "mdast-util-gfm"
import { toMarkdown } from "mdast-util-to-markdown"

type Root = ReturnType<typeof fromHtml>
type Nodes = Root["children"][number] | Element["children"][number]
type Element = Extract<Root["children"][number], { type: "element" }>

const SKIP = new Set(["script", "style", "svg", "iframe", "template", "noscript", "button", "nav"])

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  )

const visible = (node: Nodes) =>
  node.type === "text" ||
  (node.type === "element" &&
    !SKIP.has(node.tagName) &&
    !node.properties.hidden &&
    node.properties.ariaHidden !== "true")

function prune<T extends Root | Element>(node: T): T {
  return {
    ...node,
    children: node.children.filter(visible).map((child) => (child.type === "element" ? prune(child) : child)),
  }
}

function find(node: Root | Element, tagName: string): Element | undefined {
  for (const child of node.children) {
    if (child.type !== "element") continue
    if (child.tagName === tagName) return child
    const found = find(child, tagName)
    if (found) return found
  }
  return undefined
}

const isNode = (value: unknown): value is { url?: unknown; children?: unknown } =>
  typeof value === "object" && Boolean(value)

function absolutize(node: unknown, base: string) {
  if (!isNode(node)) return
  if (typeof node.url === "string" && node.url.startsWith("/")) node.url = new URL(node.url, base).href
  if (Array.isArray(node.children)) for (const child of node.children) absolutize(child, base)
}

function convert(html: string, url: string) {
  const page = fromHtml(html)
  const title = find(page, "title")
  const main = find(page, "main") ?? find(page, "body")
  if (!main) return
  const tree = toMdast({ type: "root", children: prune(main).children })
  absolutize(tree, url)
  const body = toMarkdown(tree, { extensions: [gfmToMarkdown()] }).trim()
  const heading = find(main, "h1")
    ? ""
    : `# ${title?.children.find((child) => child.type === "text")?.value ?? url}\n\n`
  return `${heading}${body}\n\nHTML version: ${url}\n`
}

export function agentMarkdown(): AstroIntegration {
  let site = ""
  return {
    name: "agent-markdown",
    hooks: {
      "astro:config:done": ({ config }) => {
        site = config.site ?? ""
      },
      "astro:build:done": async ({ dir, pages, logger }) => {
        const root = fileURLToPath(dir)
        const written = await Promise.all(
          pages
            .map((page) => page.pathname)
            .filter((path) => !path.startsWith("raw/"))
            .map(async (path) => {
              const html = `${root}${path}index.html`
              if (!(await exists(html))) return false
              const bare = path.replace(/\/$/, "")
              const sources = [`${root}${bare}.md`, `${root}raw/${bare}.md`]
              const source = (await Promise.all(sources.map(exists))).findIndex(Boolean)
              const markdown =
                source === -1
                  ? convert(await readFile(html, "utf8"), new URL(path, site).href)
                  : await readFile(sources[source] ?? "", "utf8")
              if (!markdown) return false
              await writeFile(`${root}${path}index.md`, markdown)
              return true
            }),
        )
        logger.info(`wrote ${written.filter(Boolean).length} Markdown pages`)
      },
    },
  }
}
