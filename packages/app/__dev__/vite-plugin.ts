import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { Plugin } from "vite"

/**
 * The dev-server half of the component workbench (packages/app/__dev__). It only runs under `vite` (never in a build):
 *
 *   /__dev__                 redirects to the workbench page
 *   /__dev__/stories.json    the story files on disk, so the stage needs no import glob
 *   /__dev__/coverage.json   the product's .tsx files with what they export, and every story's text
 *   POST /__dev__/record     saves a response the stage fetched from the local API as a fixture
 *
 * It also keeps a story edit from reloading every open stage: the change is announced as a `ren:story` event and
 * only the stages showing that story folder reload.
 */

const here = path.dirname(new URL(import.meta.url).pathname)
const repo = path.resolve(here, "../../..")
const stories = path.join(here, "src/stories")
const fixtures = path.join(here, "src/fixtures/recorded")
const suffix = ".story.tsx"

const sourceRoots: ReadonlyArray<{ readonly folder: string; readonly deep: boolean }> = [
  { folder: "packages/ui/src/components", deep: false },
  { folder: "packages/app/src/components", deep: true },
  { folder: "packages/app/src/features", deep: true },
  { folder: "packages/app/src/routes", deep: true },
  { folder: "packages/app/src/icons", deep: false },
]

function filesIn(folder: string, deep: boolean): string[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(folder, entry.name)
    if (entry.isDirectory()) return deep ? filesIn(full, deep) : []
    return [full]
  })
}

const posix = (file: string) => file.split(path.sep).join("/")

const storyFiles = () =>
  filesIn(stories, true)
    .filter((file) => file.endsWith(suffix))
    .map((file) => posix(path.relative(stories, file)).slice(0, -suffix.length))
    .toSorted()

function exportsOf(text: string) {
  const declared = [
    ...text.matchAll(/export\s+(?:default\s+)?(?:async\s+)?(?:function|const|class)\s+([A-Z][A-Za-z0-9]*)/gu),
  ].map((match) => match[1] ?? "")
  const listed = [...text.matchAll(/export\s*\{([^}]*)\}/gu)].flatMap((match) =>
    (match[1] ?? "")
      .split(",")
      .map((name) => (name.split(/\s+as\s+/u).at(-1) ?? "").trim())
      .filter((name) => /^[A-Z][A-Za-z0-9]*$/u.test(name)),
  )
  return [...new Set([...declared, ...listed])].filter((name) => name !== "Route")
}

function coverage() {
  const sources = [
    path.join(repo, "packages/app/src/app.tsx"),
    ...sourceRoots.flatMap((root) => filesIn(path.join(repo, root.folder), root.deep)),
  ]
    .filter((file) => file.endsWith(".tsx"))
    .map((file) => ({ path: posix(path.relative(repo, file)), exports: exportsOf(readFileSync(file, "utf8")) }))
    .toSorted((left, right) => left.path.localeCompare(right.path))
  return {
    sources,
    stories: storyFiles().map((file) => ({ file, text: readFileSync(path.join(stories, `${file}${suffix}`), "utf8") })),
  }
}

const secret = /^(?:token|sessionToken|accessToken|refreshToken|secret|password|ipAddress|userAgent)$/u
const tunnel = /https:\/\/[a-z0-9-]+\.trycloudflare\.com(\/webhooks\/whk_\w+\/)?[\w-]*/gu

function scrub(value: unknown, key = ""): unknown {
  if (Array.isArray(value)) return value.map((item) => scrub(item))
  if (value !== null && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map((entry) => [entry[0], scrub(entry[1], entry[0])]))
  if (typeof value !== "string") return value
  if (secret.test(key)) return "workbench"
  return value.replaceAll(tunnel, (_all, hook?: string) =>
    hook ? `https://hooks.example.com${hook}workbench` : "https://tunnel.example.com",
  )
}

function record(recorded: { readonly key: string; readonly status: number; readonly body: unknown }) {
  const name = (recorded.key.split(" ")[1] ?? "/").split("/")[1]?.split("?")[0] ?? ""
  if (!/^[a-z0-9-]+$/u.test(name)) return false
  mkdirSync(fixtures, { recursive: true })
  const file = path.join(fixtures, `${name}.json`)
  const entries: Record<string, unknown> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}
  entries[recorded.key] = { status: recorded.status, body: scrub(recorded.body) }
  const lines = Object.keys(entries)
    .toSorted()
    .map((key) => `  ${JSON.stringify(key)}: ${JSON.stringify(entries[key])}`)
  writeFileSync(file, `{\n${lines.join(",\n")}\n}\n`)
  return true
}

export function workbench(): Plugin {
  return {
    name: "ren:workbench",
    apply: "serve",
    configureServer: (server) => {
      const announce = (file: string) => {
        const relative = path.relative(stories, file)
        if (relative.startsWith("..")) return
        server.ws.send({ type: "custom", event: "ren:story", data: { file: posix(relative) } })
      }
      server.watcher.on("add", announce)
      server.watcher.on("unlink", announce)
      server.watcher.on("change", announce)
      server.middlewares.use((request, response, next) => {
        const url = request.url ?? ""
        const pathname = url.split("?")[0]
        const json = (body: unknown) => {
          response.setHeader("content-type", "application/json")
          response.setHeader("cache-control", "no-store")
          response.end(JSON.stringify(body))
        }
        if (pathname === "/__dev__") {
          response.statusCode = 302
          response.setHeader("location", `/__dev__/${url.slice("/__dev__".length)}`)
          return response.end()
        }
        if (pathname === "/__dev__/stories.json") return json(storyFiles())
        if (pathname === "/__dev__/coverage.json") return json(coverage())
        if (pathname !== "/__dev__/record" || request.method !== "POST") return next()
        const chunks: Buffer[] = []
        request.on("data", (chunk: Buffer) => chunks.push(chunk))
        request.on("end", () => {
          const saved = record(JSON.parse(Buffer.concat(chunks).toString()))
          response.statusCode = saved ? 204 : 400
          response.end()
        })
      })
    },
    hotUpdate: (options) => {
      if (path.relative(stories, options.file).startsWith("..")) return
      return options.modules.filter((module) => module.file !== options.file)
    },
  }
}
