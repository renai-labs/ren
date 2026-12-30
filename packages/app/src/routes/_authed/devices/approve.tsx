import { createFileRoute } from "@tanstack/react-router"
import { AppBoot } from "../../../components/app-boot.js"
import { ApproveDevicePage } from "../../../features/devices/approve-device-page.js"

export const Route = createFileRoute("/_authed/devices/approve")({
  head: () => ({ meta: [{ title: "Connect a device · Ren" }] }),
  pendingComponent: AppBoot,
  component: ApproveDevicePage,
})
