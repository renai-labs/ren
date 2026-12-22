import { createFileRoute } from "@tanstack/react-router"
import { organizationOptions } from "../../../../../lib/auth.js"
import { Loader } from "../../../../../lib/loader.js"
import { Routing } from "../../../../../lib/routing.js"
import { MembersSettingsPage } from "../../../../../features/members/members-page.js"

export const Route = createFileRoute("/_authed/_shell/settings/_admin/members")({
  head: () => ({ meta: [{ title: "Members · Ren" }] }),
  validateSearch: Routing.search({ tab: Routing.choice("members", "invitations", "links") }),
  loader: ({ context }) => {
    if (context.me.organization)
      Loader.start(context.queryClient.query(organizationOptions(context.auth, context.me.organization.id)))
  },
  component: MembersSettingsPage,
})
