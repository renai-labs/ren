import { createFileRoute, redirect } from "@tanstack/react-router"
import { Routing } from "../../../../../../../../lib/routing.js"

export const Route = createFileRoute("/_authed/_shell/spaces/$spaceId/automations/webhooks/$webhookId/")({
  validateSearch: Routing.search({
    tab: Routing.choice("setup", "requests"),
    request: Routing.text,
    outcome: Routing.text,
    session: Routing.text,
  }),
  head: () => ({ meta: [{ title: "Webhook · Ren" }] }),
  beforeLoad: (options) => {
    const search = options.search
    throw redirect({
      to: "/spaces/$spaceId/automations/$slug",
      params: { spaceId: options.params.spaceId, slug: options.params.webhookId },
      search: { ...search, tab: search.tab === "requests" || search.request ? "runs" : undefined },
      replace: true,
    })
  },
})
