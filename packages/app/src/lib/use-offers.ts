import { useQuery } from "@tanstack/react-query"
import { RouterContext } from "./router-context.js"

const staleTime = 5000

export function useOffers(spaceId: string | undefined) {
  const { api } = RouterContext.useRouterContext()
  const offers = useQuery({
    ...api.chat.hands.queryOptions({ id: spaceId ?? "" }),
    enabled: Boolean(spaceId),
    staleTime,
  })
  return { offers: offers.data ?? [], loading: offers.isLoading }
}
