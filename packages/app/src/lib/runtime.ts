export * as Runtime from "./runtime.js"

import { ClientError, Ren } from "@ren/client"
import { Invalidation, RenQuery } from "@ren/client/react"
import { hashKey, MutationCache, QueryClient } from "@tanstack/react-query"
import { createRouter } from "@tanstack/react-router"
import { RouteSkeleton } from "../components/route-skeleton.js"
import { RouteError } from "../components/route-error.js"
import type { Platform } from "../platform/platform.js"
import { routeTree } from "../route-tree.gen.js"
import { Auth } from "./auth.js"
import { OAuthSearch } from "./oauth-search.js"
import { ProductEvents } from "./product-events.js"
import { RewardToasts } from "./reward-toasts.js"
import { pickerPageSize } from "./pagination.js"

export interface Context {
  readonly platform: Platform.Info
  readonly queryClient: QueryClient
  readonly api: ReturnType<typeof RenQuery.make>
  readonly client: ReturnType<typeof Ren.make>
  readonly auth: Auth.Client
  readonly productEvents: ReturnType<typeof ProductEvents.make>
}

export function make(platform: Platform.Info) {
  const client = Ren.make({ baseUrl: platform.serverUrl, fetch: platform.fetch })
  const api = RenQuery.make(client)
  const queryClient: QueryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 60_000, retry: 1 } },
    mutationCache: new MutationCache({
      onSuccess: async (_data, _variables, _context, mutation) => {
        const group = mutation.options.mutationKey?.[0]
        if (typeof group !== "string") return
        const groups = Invalidation.affected(group)
        const before = groups.includes("onboarding") ? RewardToasts.snapshot({ queryClient, api }) : undefined
        const invalidated = queryClient.invalidateQueries({
          predicate: (query) => groups.some((name) => name === query.queryKey[0]),
        })
        // oxlint-disable-next-line ren/no-comments -- A new chat's first message waits for this mutation, so the sidebar refresh must not delay it; the list still refetches in the background.
        if (group === "session" && mutation.options.mutationKey?.[1] === "create") void invalidated
        else await invalidated
        void RewardToasts.announce({ queryClient, api }, before)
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
  const analytics = platform.analytics
  if (analytics !== undefined) {
    const me = api.me.get.queryOptions().queryKey
    const meHash = hashKey(me)
    queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success" || event.query.queryHash !== meHash) return
      const data = queryClient.getQueryData(me)
      if (data !== undefined) analytics.identify(data.user)
    })
  }
  const markSignedIn = platform.markSignedIn
  if (markSignedIn !== undefined) {
    const sessionHash = hashKey(Auth.authKeys.session())
    queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success" || event.query.queryHash !== sessionHash) return
      markSignedIn(event.action.data !== null)
    })
  }
  const context: Context = {
    platform,
    queryClient,
    api,
    client,
    auth: Auth.createClient(platform),
    productEvents: ProductEvents.make(platform),
  }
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
    defaultPendingMs: 1000,
    defaultPendingMinMs: 500,
    defaultPendingComponent: RouteSkeleton,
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
