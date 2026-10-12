import { readdirSync } from "fs"
import path from "path"
import type { StorybookConfig } from "@storybook/react-vite"
import tailwindcss from "@tailwindcss/vite"
import type { Plugin } from "vite"

const paritySource = process.env.PARITY_SOURCE_PATH === undefined ? undefined : path.resolve(process.env.PARITY_SOURCE_PATH)
const baseUi = readdirSync(path.resolve(import.meta.dirname, "../node_modules/@base-ui/react"), { withFileTypes: true })
  .filter(
    (entry) =>
      entry.isDirectory() && !["docs", "internals", "types", "utils", "floating-ui-react"].includes(entry.name),
  )
  .map((entry) => `@base-ui/react/${entry.name}`)
const previewCss = path.resolve(import.meta.dirname, "preview.css")

const parity = (root: string): Plugin => ({
  name: "ren:parity",
  enforce: "pre",
  transform(code, id) {
    if (id !== previewCss) return
    return `${code}\n@source "${path.join(root, "packages/ui/src")}";\n`
  },
})

const config: StorybookConfig = {
  framework: { name: "@storybook/react-vite", options: {} },
  stories: [
    { directory: "../ui", files: "*.stories.tsx", titlePrefix: "UI" },
    { directory: "../app", files: "**/*.stories.tsx", titlePrefix: "App" },
    ...(paritySource === undefined ? [] : [{ directory: "../parity", files: "*.stories.tsx", titlePrefix: "Parity" }]),
  ],
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
  typescript: { reactDocgen: false },
  viteFinal: (vite) => ({
    ...vite,
    plugins: [...(paritySource === undefined ? [] : [parity(paritySource)]), tailwindcss(), ...(vite.plugins ?? [])],
    resolve: {
      ...vite.resolve,
      dedupe: ["react", "react-dom", "@base-ui/react"],
      alias:
        paritySource === undefined ? [] : [{ find: /^parity-source\/(.*)$/, replacement: path.join(paritySource, "packages/ui/src/$1") }],
    },
    optimizeDeps: { ...vite.optimizeDeps, include: [...(vite.optimizeDeps?.include ?? []), ...baseUi] },
    server: {
      ...vite.server,
      fs: {
        ...vite.server?.fs,
        allow: [path.resolve(import.meta.dirname, "../../.."), ...(paritySource === undefined ? [] : [paritySource])],
      },
    },
  }),
}

export default config
