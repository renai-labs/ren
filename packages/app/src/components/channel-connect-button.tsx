import { cn } from "cn"
import { Button } from "@ren/ui/button"
import { Spinner } from "@ren/ui/spinner"
import type { Channels } from "../lib/channels.js"
import { useChannelConnect } from "../lib/use-channel-connect.js"

export function ConnectButton(props: {
  provider: Channels.Provider
  onConnected?: () => void
  size?: "sm" | "default"
  className?: string
}) {
  const connect = useChannelConnect(props.provider, props.onConnected)
  return (
    <Button
      size={props.size ?? "sm"}
      type="button"
      className={cn("shrink-0", props.className)}
      disabled={connect.busy}
      onClick={connect.start}
    >
      {connect.busy ? <Spinner data-icon="inline-start" /> : null}
      {connect.busy ? "Connecting…" : "Connect"}
    </Button>
  )
}
