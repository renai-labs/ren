import type { AppProfileInfo, AppProfilePage } from "@ren/client"
import { useQueries, useQuery } from "@tanstack/react-query"
import { pickerPageSize } from "./pagination.js"
import { Pages } from "./pages.js"
import type { Runtime } from "./runtime.js"
import { RouterContext } from "./router-context.js"

export function useProfileAccess(spaceId: string) {
  const access = RouterContext.useAction((api) => api["app-profile"].access)
  const promote = RouterContext.useAction((api) => api["app-profile"].promote)
  return {
    pending: access.isPending || promote.isPending,
    add: (profile: AppProfileInfo) =>
      profile.kind === "private"
        ? promote.mutateAsync({ id: profile.id, spaceId })
        : access.mutateAsync({ id: profile.id, add: [spaceId] }),
    remove: (profile: AppProfileInfo) => access.mutateAsync({ id: profile.id, remove: [spaceId] }),
  }
}

export const profilesForApp = (client: Runtime.Context["client"], appId: string) =>
  Pages.all(["app-profile", "all-by-app", appId], client["app-profile"].list, { appId })

const grouped = (page: AppProfilePage) =>
  page.total <= page.items.length ? Map.groupBy(page.items, (profile) => profile.appId) : null

export function useAppProfiles(appIds: ReadonlyArray<string>, { enabled } = { enabled: true }) {
  const { api, client } = RouterContext.useRouterContext()
  const allOptions = api["app-profile"].list.queryOptions({ page: 1, pageSize: pickerPageSize })
  const refresh = { refetchOnWindowFocus: "always" } as const
  const all = useQuery({ ...allOptions, ...refresh, select: grouped, enabled })
  const unique = all.data || !enabled ? [] : [...new Set(appIds)]
  const each = useQueries({
    queries: unique.map((id) => ({ ...profilesForApp(client, id), ...refresh, enabled: !all.isPending })),
  })
  const byApp = all.data ?? new Map(unique.map((id, index) => [id, each[index]?.data]))
  return {
    pending: enabled && (all.isPending || each.some((query) => query.isPending)),
    failure: each.find((query) => query.isError && !query.data),
    of: (appId: string) => byApp.get(appId) ?? [],
  }
}
