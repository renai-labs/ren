import type { SessionHandChoice } from "@ren/client"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { RouterContext } from "./router-context.js"

const staleTime = 5000

export function useOffers(spaceId: string | undefined) {
  const { api } = RouterContext.useRouterContext()
  const offers = useQuery({
    ...api.chat.hands.queryOptions({ id: spaceId ?? "" }),
    enabled: Boolean(spaceId),
    staleTime,
  })
  return { offers: offers.data ?? [], loading: offers.isLoading, refresh: () => void offers.refetch() }
}

// oxlint-disable-next-line ren/no-comments -- The device of a new chat. Without a pick, Ren gives the chat the default of its space, so a default that changed meanwhile counts. A pick is for one space.
export function useDevicePick(spaceId: string | undefined) {
  const devices = useOffers(spaceId)
  const [picked, setPicked] = useState<{ readonly spaceId: string; readonly hand: SessionHandChoice }>()
  const hand = picked && picked.spaceId === spaceId ? picked.hand : undefined
  return {
    input: hand ? { hand } : {},
    menu: {
      offers: devices.offers,
      loading: devices.loading,
      value: hand,
      onOpen: devices.refresh,
      onChange: (next: SessionHandChoice) => {
        if (spaceId) setPicked({ spaceId, hand: next })
      },
    },
  }
}
