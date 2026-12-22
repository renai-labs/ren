import { createFileRoute } from "@tanstack/react-router"
import { OrganizationUsagePage } from "../../../../../features/usage/usage-pages.js"
import { loadUsage, usage } from "../../-scoped.js"

export const Route = createFileRoute("/_authed/_shell/settings/_admin/usage")({
  head: () => ({ meta: [{ title: "Usage · Ren" }] }),
  ...usage,
  loader: (options) => loadUsage(options.context, options.deps.search),
  component: OrganizationUsagePage,
})
