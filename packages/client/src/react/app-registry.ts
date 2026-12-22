export * as AppRegistryPages from "./app-registry.js"

import { infiniteQueryOptions, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query"
import { Apps } from "../apps.js"
import type { Ren } from "../generated/index.js"
import type { RenQuery } from "./generated/index.js"
import { Debounce } from "./debounce.js"

const size = 30

const ownSize = 100

export const options = (client: ReturnType<typeof Ren.make>, query: string, category?: string) =>
  infiniteQueryOptions({
    queryKey: ["app-registry", "infinite", { query, category, pageSize: size }] as const,
    queryFn: (context) =>
      client["app-registry"].list(
        { page: context.pageParam, pageSize: size, ...(query && { search: query }), ...(category && { category }) },
        { signal: context.signal },
      ),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.pageSize < last.total ? last.page + 1 : undefined),
    staleTime: 60_000,
  })

export function useSearch(input: {
  readonly client: ReturnType<typeof Ren.make>
  readonly api: ReturnType<typeof RenQuery.make>
  readonly query: string
  readonly added: ReadonlySet<string>
  readonly preview?: boolean
}) {
  const cache = useQueryClient()
  const needle = Debounce.useValue(input.query.trim(), 200)
  const pages = useInfiniteQuery(options(input.client, needle))
  const apps = useQuery(input.api.app.list.queryOptions({ page: 1, pageSize: ownSize }))
  const preview = input.preview && (needle !== input.query.trim() || pages.isPending)
  const source = preview ? cache.getQueryData(options(input.client, "").queryKey) : pages.data
  const rows = source?.pages.flatMap((page) => page.items) ?? []
  const listed = preview ? Apps.matching(rows, input.query) : rows
  const own = Apps.matching((apps.data?.items ?? []).map(Apps.fromApp), input.query)
  const managed = new Set([
    ...listed.filter((app) => app.managed).map((app) => app.id),
    ...own.filter(Apps.hasManaged).map((app) => app.id),
  ])
  const found = [...own, ...listed.map(Apps.fromRegistry)].filter((app) => !input.added.has(app.id))
  return {
    found,
    managed: (appId: string) => managed.has(appId),
    loading: preview ? !found.length : pages.isPending || apps.isPending,
    more: !preview && pages.hasNextPage,
    loadingMore: pages.isFetchingNextPage,
    loadMore: () => {
      if (!pages.isFetchingNextPage) void pages.fetchNextPage()
    },
  }
}
