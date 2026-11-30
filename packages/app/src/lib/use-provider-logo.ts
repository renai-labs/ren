import { useQuery } from "@tanstack/react-query"
import { RouterContext } from "./router-context.js"

export function useProviderLogos(): ReadonlyMap<string, string> {
  const { api } = RouterContext.useRouterContext()
  const list = useQuery({ ...api.provider.list.queryOptions(), retry: false })
  return new Map(
    list.data?.providers.flatMap((provider) => (provider.logo ? [[provider.id, provider.logo]] : [])) ?? [],
  )
}
