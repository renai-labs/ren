export * as Runtime from "./runtime.js"

import { ClientError, Ren } from "@ren/client"
import { Optimistic, RenQuery } from "@ren/client/react"
import { dehydrate, hashKey, hydrate, QueryClient } from "@tanstack/react-query"
import { createRouter, lazyRouteComponent } from "@tanstack/react-router"
import { RouteError } from "../components/route-error.js"
import type { Platform } from "../platform/platform.js"
import { routeTree } from "../route-tree.gen.js"
import { Auth } from "./auth.js"
import { RewardToasts } from "./reward-toasts.js"
import { OAuthSearch } from "./oauth-search.js"
import { pickerPageSize } from "./pagination.js"

export interface Context {
  readonly platform: Platform.Info
  readonly queryClient: QueryClient
  readonly api: ReturnType<typeof RenQuery.make>
  readonly client: ReturnType<typeof Ren.make>
  readonly auth: Auth.Client
}

export function make(platform: Platform.Info) {
  const client = Ren.make({ baseUrl: platform.serverUrl, fetch: platform.fetch })
  const api = RenQuery.make(client)
  const auth = Auth.createClient(platform)
  const queryClient: QueryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 60_000, gcTime: 30 * 60_000, retry: 1 } },
    ...Optimistic.cache({
      beforeRefresh: (groups) => {
        if (!groups.includes("onboarding")) return
        const before = RewardToasts.snapshot({ queryClient, api })
        return () => void RewardToasts.announce({ queryClient, api }, before)
      },
    }),
  })
  queryClient.setQueryDefaults(api.me.get.queryKey().slice(0, 1), {
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  })
  queryClient.setQueryDefaults(api.space.list.queryKey({ page: 1, pageSize: pickerPageSize }), {
    gcTime: Number.POSITIVE_INFINITY,
  })
  queryClient.setQueryDefaults(Auth.authKeys.canAdminister(), { gcTime: Number.POSITIVE_INFINITY })
  queryClient.setQueryDefaults(api["organization-settings"].get.queryKey(), { staleTime: Number.POSITIVE_INFINITY })
  queryClient.setQueryDefaults(api.chat.models.queryKey(), { staleTime: 10 * 60_000 })
  queryClient.setQueryDefaults(api.task.list.queryKey().slice(0, 1), { staleTime: 30_000 })
  queryClient.setQueryDefaults(api.session.list.queryKey().slice(0, 1), { staleTime: 30_000 })
  // oxlint-disable-next-line ren/no-comments -- A reload paints from what the last page load kept (never the session, which holds its token, and nothing with secrets or signed URLs) and refetches each query the first time something reads it.
  const kept = new Set(
    "me space session task task-activity view label agent app app-profile schedule chat/models auth/organization auth/organizations auth/can-administer".split(
      " ",
    ),
  )
  hydrate(queryClient, platform.queryStore?.kept ?? {})
  void queryClient.invalidateQueries({ refetchType: "none" })
  const keep = platform.queryStore?.watch(() =>
    dehydrate(queryClient, {
      shouldDehydrateQuery: (query) =>
        query.state.status === "success" &&
        (kept.has(String(query.queryKey[0])) || kept.has(query.queryKey.slice(0, 2).join("/"))),
    }),
  )
  if (keep)
    queryClient.getQueryCache().subscribe((event) => {
      if (event.type === "removed" && queryClient.getQueryCache().getAll().length === 0) keep()
    })
  const { analytics, markSignedIn } = platform
  const me = api.me.get.queryOptions().queryKey
  const meHash = hashKey(me)
  const sessionHash = hashKey(Auth.authKeys.session())
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "success") return
    if (event.query.queryHash === sessionHash) {
      const session = queryClient.getQueryData(Auth.sessionOptions(auth).queryKey)
      markSignedIn?.(Boolean(session))
      platform.queryStore?.sign(session?.user.id)
      if (!session && router.state.matches.some((match) => match.routeId === "/_authed")) void router.invalidate()
    }
    if (!analytics || event.query.queryHash !== meHash) return
    const data = queryClient.getQueryData(me)
    if (data) analytics.identify(data.user)
  })
  const context: Context = { platform, queryClient, api, client, auth }
  const router = createRouter({
    routeTree,
    context,
    defaultOnCatch: (error) => {
      if (error instanceof ClientError && (error.reason === "Transport" || error.reason === "UnexpectedStatus")) return
      if (error instanceof Error && "_tag" in error && error.name === error._tag) return
      analytics?.captureException(error)
    },
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    defaultPendingMs: 150,
    defaultPendingMinMs: 0,
    defaultPendingComponent: lazyRouteComponent(() => import("../components/route-skeleton.js"), "RouteSkeleton"),
    defaultErrorComponent: RouteError,
    scrollRestoration: (options) => !options.location.pathname.includes("/sessions/"),
    parseSearch: OAuthSearch.parse,
    stringifySearch: OAuthSearch.stringify,
  })
  const onUpdate = platform.onUpdate
  const redirect = platform.redirect
  if (onUpdate !== undefined && redirect !== undefined) {
    let updated = false
    onUpdate(() => {
      updated = true
    })
    router.subscribe("onBeforeNavigate", (event) => {
      if (updated && event.pathChanged) redirect(new URL(event.toLocation.href, platform.appUrl).href)
    })
  }
  return { context, router }
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof make>["router"]
  }
}
