import { createFileRoute } from "@tanstack/react-router"
import { DeviceSections } from "../../../../../features/devices/device-sections.js"
import { MachinesSettingsPage } from "../../../../../features/machines/machines-page.js"
import { Machines } from "../../../../../lib/machines.js"
import { Loader } from "../../../../../lib/loader.js"
import { pickerPageSize } from "../../../../../lib/pagination.js"

export const Route = createFileRoute("/_authed/_shell/settings/machines/")({
  head: () => ({ meta: [{ title: "Machines · Ren" }] }),
  loader: (options) => {
    const api = options.context.api
    Loader.start(
      options.context.queryClient.query(Machines.options(options.context.client)),
      options.context.queryClient.query(api.machineProvider.list.queryOptions()),
      options.context.queryClient.query(api.device.list.queryOptions({ page: 1, pageSize: pickerPageSize })),
    )
  },
  component: MachinesRoute,
})

function MachinesRoute() {
  return (
    <MachinesSettingsPage>
      <DeviceSections />
    </MachinesSettingsPage>
  )
}
