import { createFileRoute } from "@tanstack/react-router"
import { SpaceRepositoriesTab } from "../../../../../features/spaces/space-directories.js"
import { spaceSettings } from "../../-scoped.js"

export const Route = createFileRoute("/_authed/_shell/spaces/$spaceId/repositories")({
  head: () => ({ meta: [{ title: "Repositories · Space · Ren" }] }),
  ...spaceSettings,
  component: SpaceRepositoriesTab,
})
