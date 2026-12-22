import { createFileRoute } from "@tanstack/react-router"
import { Routing } from "../../../../../lib/routing.js"
import { SpaceAppsTab } from "../../../../../features/spaces/space-apps.js"

export const Route = createFileRoute("/_authed/_shell/spaces/$spaceId/apps")({
  head: () => ({ meta: [{ title: "Apps · Space · Ren" }] }),
  validateSearch: Routing.search({ app: Routing.text, show: Routing.choice("custom") }),
  wrapInSuspense: false,
  component: SpaceAppsTab,
})
