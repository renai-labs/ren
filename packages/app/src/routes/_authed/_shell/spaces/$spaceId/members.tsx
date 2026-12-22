import { createFileRoute } from "@tanstack/react-router"
import { organizationOptions } from "../../../../../lib/auth.js"
import { Routing } from "../../../../../lib/routing.js"
import { SpaceMembersTab } from "../../../../../features/spaces/space-members.js"
import { Loader } from "../../../../../lib/loader.js"
import { Pages } from "../../../../../lib/pages.js"

export const Route = createFileRoute("/_authed/_shell/spaces/$spaceId/members")({
  head: () => ({ meta: [{ title: "Members · Space · Ren" }] }),
  validateSearch: Routing.search({ tab: Routing.choice("members", "requests") }),
  loader: (options) => {
    const context = options.context
    const spaceId = options.params.spaceId
    if (context.me.organization)
      Loader.start(context.queryClient.query(organizationOptions(context.auth, context.me.organization.id)))
    Loader.start(
      context.queryClient.infiniteQuery(Pages.spaceMembers(context.client, spaceId)),
      context.queryClient.infiniteQuery(Pages.spaceJoinRequests(context.client, spaceId)),
    )
  },
  wrapInSuspense: false,
  component: SpaceMembersTab,
})
