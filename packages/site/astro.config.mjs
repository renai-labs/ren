import mdx from "@astrojs/mdx"
import { unified } from "@astrojs/markdown-remark"
import react from "@astrojs/react"
import sitemap from "@astrojs/sitemap"
import tailwind from "@tailwindcss/vite"
import { defineConfig } from "astro/config"
import { rehypeCode, remarkHeading } from "fumadocs-core/mdx-plugins"
import { agentMarkdown } from "./src/lib/agent-markdown.ts"
import { rehypeAutolinkHeadings } from "./src/lib/docs/rehype-autolink.ts"
import { lastModified } from "./src/lib/last-modified.ts"

export default defineConfig({
  site: "https://useren.ai",
  output: "static",
  image: { dangerouslyProcessSVG: true },
  compressHTML: true,
  prefetch: { prefetchAll: true, defaultStrategy: "hover" },
  vite: { plugins: [tailwind()] },
  integrations: [
    react(),
    sitemap({
      filter: (page) => !page.endsWith("/delete-account/"),
      serialize: (item) => ({ ...item, lastmod: lastModified(new URL(item.url).pathname) }),
    }),
    agentMarkdown(),
    mdx({
      syntaxHighlight: false,
      processor: unified({
        remarkPlugins: [remarkHeading],
        rehypePlugins: [
          rehypeAutolinkHeadings,
          [rehypeCode, { themes: { light: "github-light", dark: "github-dark" } }],
        ],
      }),
    }),
  ],
})
