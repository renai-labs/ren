import { ChatQueries } from "../../lib/chat-queries.js"
import { SidebarPreferences } from "../../lib/sidebar-preferences.js"
import { createFileRoute } from "@tanstack/react-router"
import { AppBoot } from "../../components/app-boot.js"
import { AppShell } from "../../components/app-shell.js"
import { pickerPageSize } from "../../lib/pagination.js"
import { canAdministerOptions } from "../../lib/auth.js"
import { Loader } from "../../lib/loader.js"

export const Route = createFileRoute("/_authed/_shell")({
  head: () => ({ meta: [{ title: "Ren" }] }),
  loader: (options) => {
    Loader.start(
      options.context.queryClient.infiniteQuery(
        ChatQueries.sidebar(
          options.context.client,
          options.context.me.user.id,
          SidebarPreferences.chatFilters.read(options.context.platform.storage),
        ),
      ),
      options.context.queryClient.query(
        options.context.api.space.list.queryOptions({ page: 1, pageSize: pickerPageSize }),
      ),
      options.context.queryClient.query(canAdministerOptions(options.context.auth)),
      options.context.queryClient.query(options.context.api.onboarding.get.queryOptions()),
    )
  },
  pendingComponent: AppBoot,
  component: AppShell,
})
