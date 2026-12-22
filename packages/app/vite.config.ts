import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import babel from "@rolldown/plugin-babel"
import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import react, { reactCompilerPreset } from "@vitejs/plugin-react"
import { defineConfig, loadEnv } from "vite"
import type { Plugin } from "vite"

const buildBase = "/app/"

const highlightsOnly = (): Plugin => ({
  name: "ren:pierre-highlights",
  apply: "build",
  enforce: "pre",
  resolveId(id, importer) {
    if (importer?.includes("/@pierre/diffs/") && (id === "shiki/langs" || id === "@pierre/theming/themes"))
      return new URL("src/lib/pierre-catalog.ts", import.meta.url).pathname
    return null
  },
})

const firstPaintFont = "inter-latin-wght-normal.woff2"

const preloadFonts: Plugin = {
  name: "ren:preload-fonts",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler: (_html, context) =>
      Object.values(context.bundle ?? {})
        .filter((output) => output.type === "asset" && output.names.includes(firstPaintFont))
        .map((output) => ({
          tag: "link",
          attrs: {
            rel: "preload",
            href: `${buildBase}${output.fileName}`,
            as: "font",
            type: "font/woff2",
            crossorigin: true,
          },
          injectTo: "head",
        })),
  },
}

const rootHas = /(^|[\s,>~+(])(html|body|:root)(\[[^\]]*\]|[.#:][\w-]+)*:has\(/u

const nestedHas = (selector: string) => {
  if (rootHas.test(selector)) return true
  const open: string[] = []
  for (const paren of selector.matchAll(/[()]/gu)) {
    if (paren[0] === ")") {
      open.pop()
      continue
    }
    const name = /:([a-z-]+)$/u.exec(selector.slice(0, paren.index))?.[1] ?? ""
    if (name === "has" && open.some((outer) => outer === "is" || outer === "not" || outer === "where")) return true
    open.push(name)
  }
  return false
}

const rareTag = /^(?:input|textarea|select|img)(?![\w-])/u

// oxlint-disable-next-line ren/no-comments -- With :has() on an ancestor or sibling of the element a rule styles (`a:has(b) > c`), Chrome restyles every element that could be `c` on each DOM change anywhere: all of them when `c` is `*` or :first-child, all with the attribute when it is [data-slot=…]. A class, an id or a rare tag on `c` keeps that to the elements meant. :has() on `c` itself costs nothing.
const looseHas = (selector: string) =>
  selector.split(/,(?![^(]*\))/u).some((complex) => {
    let flat = complex.replaceAll(/\[[^\]]*\]/gu, "¤")
    while (/\([^()]*\)/u.test(flat))
      flat = flat.replaceAll(/(:has)?\([^()]*\)/gu, (_group, has) => (has ? ":has§" : ""))
    const tail = flat.slice(flat.lastIndexOf(":has§") + 5).trimEnd()
    if (!flat.includes(":has§") || !/[\s>+~]/u.test(tail)) return false
    const subject = tail.split(/[\s>+~]+/u).at(-1) ?? ""
    return !/[.#]/u.test(subject) && !rareTag.test(subject)
  })

const slowHas = (css: string) =>
  css
    .split("{")
    .map((part) => part.slice(Math.max(part.lastIndexOf("}"), part.lastIndexOf(";")) + 1).trim())
    .filter((selector) => !selector.startsWith("@") && (nestedHas(selector) || looseHas(selector)))

const slowHasError = (found: ReadonlyArray<string>) =>
  `CSS puts :has() inside :is()/:not()/:where(), on html/body, or before an element it selects without a class or an id (write a:has(b) > .c, or c:has(~ b)), which makes Chrome restyle the page on every DOM change:\n${found.join("\n")}`

// oxlint-disable-next-line ren/no-comments -- Chrome restyles the whole page on every DOM change while a rule nests :has() inside :is(), :not() or :where() (what Tailwind's group-has-* and not-has-* emit) or anchors it on html or body, so the build fails on one; @ren/ui/styles has custom variants with the plain forms.
const noSlowHas: Plugin = {
  name: "ren:no-slow-has",
  apply: "build",
  transformIndexHtml(html) {
    const found = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gu)].flatMap((match) => slowHas(match[1] ?? ""))
    if (found.length > 0) throw new Error(slowHasError(found))
  },
  generateBundle(_options, bundle) {
    const found = Object.values(bundle).flatMap((output) =>
      output.type === "asset" && output.fileName.endsWith(".css") ? slowHas(String(output.source)) : [],
    )
    if (found.length > 0) this.error(slowHasError(found))
  },
}

const pdfjsAssets: Plugin = (() => {
  const root = new URL("node_modules/pdfjs-dist/", import.meta.url).pathname
  const folders = ["cmaps", "standard_fonts", "wasm"]
  return {
    name: "ren:pdfjs-assets",
    configureServer: (server) => {
      server.middlewares.use("/pdfjs", (request, response, next) => {
        const target = path.join(root, path.normalize(request.url ?? "/"))
        if (!folders.some((folder) => target.startsWith(path.join(root, folder))) || !existsSync(target)) return next()
        response.end(readFileSync(target))
      })
    },
    generateBundle() {
      for (const folder of folders)
        for (const name of readdirSync(path.join(root, folder)))
          this.emitFile({
            type: "asset",
            fileName: `pdfjs/${folder}/${name}`,
            source: readFileSync(path.join(root, folder, name)),
          })
    },
  }
})()

const appVersion = (version: string | undefined): Plugin => ({
  name: "ren:app-version",
  apply: "build",
  generateBundle() {
    if (version) this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ version }) })
  },
})

export default defineConfig((env) => ({
  base: env.command === "build" ? buildBase : "/",
  resolve: {
    alias: [
      {
        find: /^@betteroffice\/fonts-cjk$/u,
        replacement: new URL("src/components/file-preview/office/fonts-cjk.ts", import.meta.url).pathname,
      },
      { find: /^@tabler\/icons-react$/u, replacement: new URL(import.meta.resolve("@ren/ui/heroicons")).pathname },
    ],
  },
  plugins: [
    highlightsOnly(),
    pdfjsAssets,
    tanstackRouter(),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
    preloadFonts,
    noSlowHas,
    appVersion(loadEnv(env.mode, process.cwd(), "VITE_").VITE_REN_VERSION),
  ],
  worker: { plugins: () => [highlightsOnly()] },
  css: {
    postcss: {
      plugins: [
        {
          postcssPlugin: "ren:pdfjs-text-layer",
          Once(sheet) {
            if (!sheet.source?.input.file?.endsWith("/pdfjs-dist/web/pdf_viewer.css")) return
            const text = sheet.nodes.find((node) => node.type === "rule" && node.selector === ".textLayer")
            const rotations = sheet.nodes.filter(
              (node) => node.type === "rule" && node.selector.startsWith("[data-main-rotation="),
            )
            if (!text || rotations.length !== 3) throw new Error("PDF.js text layer styles changed")
            const license = sheet.first
            sheet.removeAll()
            if (license?.type === "comment") sheet.append(license)
            sheet.append(text, ...rotations)
          },
        },
      ],
    },
  },
  build: {
    sourcemap: "hidden",
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: true,
          groups: [
            { name: "app", test: /\/app\/src\/main\.tsx$/u },
            { name: "shell", test: /\/app\/src\/components\/app-shell\.tsx$/u },
          ],
        },
      },
    },
    cssTarget: ["chrome111", "edge111", "firefox121", "safari16.4", "ios16.4"],
  },
  define:
    env.command === "serve"
      ? {
          "import.meta.env.VITE_REN_API_URL": JSON.stringify(
            loadEnv(env.mode, process.cwd(), "VITE_").VITE_REN_API_URL ?? "http://localhost:4000",
          ),
        }
      : {},
}))
