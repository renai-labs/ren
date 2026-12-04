import { cn } from "cn"
import { useMutation } from "@tanstack/react-query"
import { Button } from "@ren/ui/button"
import { Spinner } from "@ren/ui/spinner"
import { toast } from "@ren/ui/sonner"
import { Channels } from "../lib/channels.js"
import { errorMessage } from "../lib/errors.js"
import { RouterContext } from "../lib/router-context.js"

const connected = (tab: Window | null, check: () => Promise<boolean>) =>
  new Promise<boolean>((resolve) => {
    let tries = 0
    const timer = setInterval(() => {
      tries += 1
      void check().then((done) => {
        if (!done && tab?.closed === false && tries < 150) return
        clearInterval(timer)
        if (done) tab?.close()
        resolve(done)
      })
    }, 2000)
  })

export function ConnectButton(props: {
  provider: Channels.Provider
  onConnected?: () => void
  size?: "sm" | "default"
  className?: string
}) {
  const context = RouterContext.useRouterContext()
  const api = context.api
  const check = async () => {
    const installs = await context.queryClient.query({ ...Channels.installsOptions(api), staleTime: 0 })
    return installs.items.some((install) => install.provider === props.provider)
  }
  const start = useMutation(api["channel-connect"]["channel-install"].start.mutationOptions())
  const wait = useMutation({ mutationFn: (tab: Window | null) => connected(tab, check) })
  const title = Channels.byId[props.provider].title
  const busy = start.isPending || wait.isPending
  return (
    <Button
      size={props.size ?? "sm"}
      type="button"
      className={cn("shrink-0", props.className)}
      disabled={busy}
      onClick={() => {
        const tab = context.platform.blankPopup?.() ?? context.platform.blankTab?.() ?? null
        start.mutate(
          { provider: props.provider },
          {
            onSuccess: (result) => {
              if (tab) tab.location.href = result.redirectUrl
              else context.platform.openExternal(result.redirectUrl)
              wait.mutate(tab, { onSuccess: (done) => (done ? props.onConnected?.() : undefined) })
            },
            onError: (error) => {
              tab?.close()
              toast.error(`Couldn’t connect ${title}`, { description: errorMessage(error), duration: Infinity })
            },
          },
        )
      }}
    >
      {busy ? <Spinner data-icon="inline-start" /> : null}
      {busy ? "Connecting…" : "Connect"}
    </Button>
  )
}
