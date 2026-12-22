import { createFileRoute } from "@tanstack/react-router"
import { Loader } from "../../../../../lib/loader.js"
import { GeneralSettingsPage } from "../../../../../features/organization/general-page.js"

export const Route = createFileRoute("/_authed/_shell/settings/_admin/general")({
  head: () => ({ meta: [{ title: "General · Ren" }] }),
  loader: ({ context }) => {
    const idOrSlug = context.me.organization?.id
    if (idOrSlug)
      Loader.start(context.queryClient.query(context.api["organization-settings"].get.queryOptions({ idOrSlug })))
  },
  component: GeneralSettingsPage,
})
