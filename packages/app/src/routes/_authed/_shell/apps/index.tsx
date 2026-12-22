import { createFileRoute, redirect } from "@tanstack/react-router"
import { AppRegistryPages } from "@ren/client/react"
import { Routing } from "../../../../lib/routing.js"
import { AppCategories } from "../../../../features/apps/app-categories.js"
import { AppsPage } from "../../../../features/apps/apps-page.js"
import { AppRegistryLists } from "../../../../lib/app-registry.js"
import { Loader } from "../../../../lib/loader.js"

export const Route = createFileRoute("/_authed/_shell/apps/")({
  head: () => ({ meta: [{ title: "Apps · Ren" }] }),
  validateSearch: Routing.search({
    app: Routing.text,
    category: Routing.text,
    tab: Routing.choice("managed", "organization", "installed"),
  }),
  beforeLoad: (options) => {
    if (options.search.app) throw redirect({ to: "/apps/$appId", params: { appId: options.search.app }, replace: true })
  },
  loaderDeps: (options) => ({ category: options.search.category, tab: options.search.tab }),
  loader: (options) => {
    const context = options.context
    const category = options.deps.category
    const featured = category ? AppCategories.find(category).apps : AppCategories.featured
    if (category)
      Loader.start(context.queryClient.infiniteQuery(AppRegistryPages.options(context.client, "", category)))
    if (options.deps.tab === "managed" && !category)
      Loader.start(context.queryClient.query(AppRegistryLists.all(context.api)))
    if (featured.length > 0 && (category || !options.deps.tab))
      Loader.start(context.queryClient.query(AppRegistryLists.bySlugs(context.api, featured)))
  },
  component: AppsPage,
})
