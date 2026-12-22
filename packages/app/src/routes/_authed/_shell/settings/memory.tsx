import { createFileRoute } from "@tanstack/react-router"
import { MemorySettingsPage } from "../../../../features/organization/memory-page.js"
import { loadMemory, memory } from "../-scoped.js"

export const Route = createFileRoute("/_authed/_shell/settings/memory")({
  head: () => ({ meta: [{ title: "Memory · Ren" }] }),
  ...memory,
  loader: (options) => loadMemory(options.context, options.deps.folder),
  component: MemorySettingsPage,
})
