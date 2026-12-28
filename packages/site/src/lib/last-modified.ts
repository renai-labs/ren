import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../..", import.meta.url))

const git = (...args: Array<string>) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim()

const shallow = git("rev-parse", "--is-shallow-repository") === "true"

function files(pathname: string) {
  const page = pathname.replaceAll(/^\/|\/$/g, "")
  const slug = page.split("/").slice(1).join("/")
  if (page === "") return ["src/pages/index.astro", "src/components/landing"]
  if (page === "docs") return ["src/content/docs/index.mdx"]
  if (page.startsWith("docs/")) return [`src/content/docs/${slug}.mdx`, `src/content/docs/${slug}/index.mdx`]
  if (page === "blog") return ["src/pages/blog/index.astro", "src/content/blog"]
  if (page.startsWith("blog/")) return [`src/content/blog/${slug}`]
  if (page.startsWith("use-cases/")) return [`src/content/use-cases/${slug}.md`]
  if (page.startsWith("vs/")) return [`src/components/vs/${slug}-data.ts`]
  if (page === "templates") return ["src/pages/templates", "src/components/templates"]
  return [`src/pages/${page}`, `src/pages/${page}.md`]
}

export function lastModified(pathname: string) {
  return shallow ? undefined : git("log", "-1", "--format=%cI", "--", ...files(pathname)) || undefined
}
