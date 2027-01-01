import type { DeviceInfo } from "@ren/client"
import { RelativeTime } from "@ren/util/relative-time"
import type { StatusTone } from "../../components/status-badge.js"

export const deviceStatus = (
  device: DeviceInfo,
): { readonly tone: StatusTone; readonly label: string; readonly since: string } => {
  if (device.isOnline) return { tone: "ok", label: "Online", since: "Online now" }
  if (!device.executorVersion || !device.offlineSince)
    return { tone: "neutral", label: "Offline", since: "Not online yet" }
  return { tone: "neutral", label: "Offline", since: `Last online ${RelativeTime.format(device.offlineSince)}` }
}
