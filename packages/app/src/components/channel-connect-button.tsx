import { cn } from "cn"
import { Button } from "@ren/ui/button"
import { toast } from "@ren/ui/sonner"
import { Spinner } from "@ren/ui/spinner"
import type { Channels } from "../lib/channels.js"
import { useChannelConnect } from "../lib/use-channel-connect.js"
import { ConfirmIdentityDialog, useIdentityCheck } from "./confirm-identity-dialog.js"

export function ConnectButton(props: {
  provider: Channels.Provider
  onConnected?: () => void
  size?: "sm" | "default"
  className?: string
}) {
  const connect = useChannelConnect(props.provider, props.onConnected)
  const identity = useIdentityCheck(props.provider)
  return (
    <>
      <Button
        size={props.size ?? "sm"}
        type="button"
        className={cn("shrink-0", props.className)}
        disabled={connect.busy}
        onClick={() => (identity.required ? identity.setAsking(true) : connect.start())}
      >
        {connect.busy ? <Spinner data-icon="inline-start" /> : null}
        {connect.busy ? "Connecting…" : "Connect"}
      </Button>
      <ConfirmIdentityDialog
        open={identity.asking}
        onOpenChange={identity.setAsking}
        returnTo={identity.returnTo}
        onConfirmed={() => {
          identity.setAsking(false)
          toast.success("Confirmed. Select Connect again.")
        }}
      />
    </>
  )
}
