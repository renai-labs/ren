import { Composer } from "@ren/chat/composer"
import type { SessionHandChoice } from "@ren/client"
import { useQuery } from "@tanstack/react-query"
import { Offers } from "./offers.js"
import { RouterContext } from "./router-context.js"

const staleTime = 5000

// oxlint-disable-next-line ren/no-comments -- The device of the chat that a draft starts: exactly the one that the menu shows, also when it is the default. `isGone`: the space can no longer use the one that the person picked.
export function useNewChatDevice(
  draft: Composer.Draft,
  spaceId: string | undefined,
  onPick: (next: (draft: Composer.Draft) => Composer.Draft) => void,
) {
  const devices = useOffers(spaceId)
  const picked = Composer.pickedHand(draft, spaceId)
  const current = Offers.selected(devices.offers, picked)
  return {
    loading: devices.loading,
    isGone: picked !== undefined && !current,
    input: current ? { hand: current.hand } : {},
    refresh: devices.refresh,
    menu: {
      offers: devices.offers,
      current,
      loading: devices.loading,
      onOpen: devices.refresh,
      onChange: (hand: SessionHandChoice) => {
        if (spaceId) onPick((before) => Composer.withHand(before, spaceId, hand))
      },
    },
  }
}

// oxlint-disable-next-line ren/no-comments -- `isFresh`: asks again each time that the component mounts, not only after some seconds.
export function useOffers(spaceId: string | undefined, options: { readonly isFresh?: boolean } = {}) {
  const { api } = RouterContext.useRouterContext()
  const offers = useQuery({
    ...api.chat.hands.queryOptions({ id: spaceId ?? "" }),
    enabled: Boolean(spaceId),
    staleTime: options.isFresh ? 0 : staleTime,
  })
  return { offers: offers.data ?? [], loading: offers.isLoading, refresh: () => void offers.refetch() }
}
