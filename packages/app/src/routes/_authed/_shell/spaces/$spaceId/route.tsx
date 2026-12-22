import { createFileRoute } from "@tanstack/react-router"
import { SpaceLayout } from "../../../../../features/spaces/space-page.js"
import { Loader } from "../../../../../lib/loader.js"

export const Route = createFileRoute("/_authed/_shell/spaces/$spaceId")({
  head: () => ({ meta: [{ title: "Space · Ren" }] }),
  loader: Loader.byParam("spaceId", (api, idOrSlug) => api.space.get.queryOptions({ idOrSlug })),
  component: SpaceLayout,
})
