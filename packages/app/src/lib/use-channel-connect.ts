import { useMutation } from "@tanstack/react-query"
import { useEffect, useRef } from "react"
import { toast } from "@ren/ui/sonner"
import { Channels } from "./channels.js"
import { errorMessage } from "./errors.js"
import { RouterContext } from "./router-context.js"

const pause = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 2000)
    signal.addEventListener("abort", () => {
      clearTimeout(timer)
      resolve()
    })
  })

const connected = async (
  tab: Window | null,
  check: () => Promise<boolean>,
  signal: AbortSignal,
  tries = 150,
): Promise<boolean> => {
  await pause(signal)
  if (signal.aborted) return false
  const closed = tab?.closed === true
  if (await check().catch(() => false)) {
    tab?.close()
    return true
  }
  if (closed || tries <= 1) return false
  return connected(tab, check, signal, tries - 1)
}

export function useChannelConnect(provider: Channels.Provider, onConnected?: () => void) {
  const context = RouterContext.useRouterContext()
  const api = context.api
  const mounted = useRef(new AbortController())
  useEffect(() => {
    const controller = new AbortController()
    mounted.current = controller
    return () => controller.abort()
  }, [])
  const check = async () => {
    const installs = await context.queryClient.query({ ...Channels.installsOptions(api), staleTime: 0 })
    return installs.items.some((install) => install.provider === provider)
  }
  const start = useMutation(api["channel-connect"]["channel-install"].start.mutationOptions())
  const wait = useMutation({ mutationFn: (tab: Window | null) => connected(tab, check, mounted.current.signal) })
  return {
    busy: start.isPending || wait.isPending,
    start: () => {
      const tab = context.platform.blankPopup?.() ?? context.platform.blankTab?.() ?? null
      start.mutate(
        { provider },
        {
          onSuccess: (result) => {
            if (tab) tab.location.href = result.redirectUrl
            else context.platform.openExternal(result.redirectUrl)
            wait.mutate(tab, { onSuccess: (done) => (done ? onConnected?.() : undefined) })
          },
          onError: (error) => {
            tab?.close()
            toast.error(`Couldn’t connect ${Channels.byId[provider].title}`, {
              description: errorMessage(error),
              duration: Infinity,
            })
          },
        },
      )
    },
  }
}
