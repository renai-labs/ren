export * as Seed from "./seed.js"

import type { QueryClient, QueryKey } from "@tanstack/react-query"

interface Listed {
  readonly id: string
  readonly identifier?: string
  readonly slug?: string
}

interface Page<Item> {
  readonly items?: ReadonlyArray<Item>
}

type Cached<Item> = Page<Item> | { readonly pages: ReadonlyArray<Page<Item>> }

type Lookup<Item> = string | ((item: Item) => boolean)

export function fromList<Item extends Listed>(
  queryClient: QueryClient,
  listKeys: ReadonlyArray<QueryKey>,
  idOrSlug: Lookup<Item>,
) {
  let updatedAt: number | undefined
  const matches =
    typeof idOrSlug === "function"
      ? idOrSlug
      : (item: Item) => item.id === idOrSlug || item.identifier === idOrSlug || item.slug === idOrSlug
  const initialData = () => {
    const lists = listKeys.flatMap((queryKey) => queryClient.getQueriesData<Cached<Item>>({ queryKey }))
    for (const [key, data] of lists) {
      if (!data) continue
      for (const page of "pages" in data ? data.pages : [data]) {
        const item = page.items?.find(matches)
        if (item) {
          updatedAt = queryClient.getQueryState(key)?.dataUpdatedAt
          return item
        }
      }
    }
    return
  }
  return { initialData, initialDataUpdatedAt: () => updatedAt }
}
