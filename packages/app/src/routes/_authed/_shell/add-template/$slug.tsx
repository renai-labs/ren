import { createFileRoute } from "@tanstack/react-router"
import { TemplateInstallerPage } from "../../../../features/templates/installer-page.js"
import { Loader } from "../../../../lib/loader.js"
import { pickerPageSize } from "../../../../lib/pagination.js"

export const Route = createFileRoute("/_authed/_shell/add-template/$slug")({
  head: () => ({ meta: [{ title: "Install template · Ren" }] }),
  loader: (options) => {
    const context = options.context
    Loader.start(
      context.queryClient.query(context.api["template-catalog"].get.queryOptions({ slug: options.params.slug })),
      context.queryClient.query(context.api.space.list.queryOptions({ page: 1, pageSize: pickerPageSize })),
    )
  },
  component: TemplateInstallerPage,
})
