import { createFileRoute } from "@tanstack/react-router"
import { DevicePage } from "../../../../../../features/devices/device-page.js"
import { Loader } from "../../../../../../lib/loader.js"

export const Route = createFileRoute("/_authed/_shell/settings/machines/$deviceId/")({
  head: () => ({ meta: [{ title: "Device · Ren" }] }),
  loader: (options) => {
    Loader.start(
      options.context.queryClient.query(
        options.context.api.device.get.queryOptions({ idOrSlug: options.params.deviceId }),
      ),
    )
  },
  component: DevicePage,
})
