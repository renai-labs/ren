import type { DeviceInfo } from "@ren/client"
import { toast } from "@ren/ui/sonner"
import { useMutation } from "@tanstack/react-query"
import { errorMessage } from "../../lib/errors.js"
import { plural } from "../../lib/format.js"
import { RouterContext } from "../../lib/router-context.js"

const chatsOf = (device: DeviceInfo) =>
  device.chats === 0
    ? "No chat uses it now."
    : `${plural(device.chats, "chat")} ${device.chats === 1 ? "uses" : "use"} it, and will ask for another device.`

export function useRemoveDevice() {
  const { api } = RouterContext.useRouterContext()
  const archive = useMutation(api.device.archive.mutationOptions())
  return (device: DeviceInfo) => ({
    confirmation: {
      title: `Remove ${device.name}?`,
      description: `${chatsOf(device)} Its commands stop at once. Files in ~/.ren stay on the device.`,
      action: "Remove device",
    },
    remove: () =>
      archive.mutateAsync(
        { id: device.id },
        {
          onSuccess: () => toast.success(`${device.name} was removed`),
          onError: (failure) => toast.error("Couldn’t remove the device", { description: errorMessage(failure) }),
        },
      ),
  })
}
