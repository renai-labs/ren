import { createFileRoute } from "@tanstack/react-router"
import { Routing } from "../../../../lib/routing.js"
import { SpacesPage } from "../../../../features/spaces/spaces-page.js"
import { Loader } from "../../../../lib/loader.js"
import { Pages } from "../../../../lib/pages.js"

export const Route = createFileRoute("/_authed/_shell/spaces/")({
  head: () => ({ meta: [{ title: "Spaces · Ren" }] }),
  validateSearch: Routing.search({ tab: Routing.choice("your", "all") }),
  loader: (options) => {
    Loader.start(options.context.queryClient.infiniteQuery(Pages.spaces(options.context.client)))
  },
  component: SpacesPage,
})
