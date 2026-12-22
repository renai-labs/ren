import { createFileRoute } from "@tanstack/react-router"
import { Routing } from "../../../../../lib/routing.js"
import { AppPage } from "../../../../../features/apps/app-page.js"

export const Route = createFileRoute("/_authed/_shell/apps/$appId/")({
  head: () => ({ meta: [{ title: "Apps · Ren" }] }),
  validateSearch: Routing.search({ account: Routing.text, space: Routing.text, connect: Routing.text }),
  component: AppPage,
})
