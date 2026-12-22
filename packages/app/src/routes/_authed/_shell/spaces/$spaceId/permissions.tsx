import { createFileRoute } from "@tanstack/react-router"
import { SpacePermissionsTab } from "../../../../../features/spaces/space-settings.js"
import { spaceSettings } from "../../-scoped.js"

export const Route = createFileRoute("/_authed/_shell/spaces/$spaceId/permissions")({
  head: () => ({ meta: [{ title: "Permissions · Space · Ren" }] }),
  ...spaceSettings,
  component: SpacePermissionsTab,
})
