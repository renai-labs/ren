import { createFileRoute } from "@tanstack/react-router"
import { SpaceMemory } from "../../../../../features/spaces/space-settings.js"
import { loadMemory, memory } from "../../-scoped.js"

export const Route = createFileRoute("/_authed/_shell/spaces/$spaceId/memory")({
  head: () => ({ meta: [{ title: "Memory · Space · Ren" }] }),
  ...memory,
  loader: (options) => loadMemory(options.context, options.deps.folder, options.params.spaceId),
  component: SpaceMemory,
})
