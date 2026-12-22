export * as Pages from "./pages.js"

import type {
  AppListInput,
  BillingInvoicePage,
  CredentialListInput,
  ScheduleListInput,
  WebhookListInput,
} from "@ren/client"
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query"
import { pageSize, pickerPageSize } from "./pagination.js"
import type { Runtime } from "./runtime.js"

type Client = Runtime.Context["client"]

type Paging = { readonly page: number; readonly pageSize: number }
type Page<A> = { items: A[]; pageSize: number; total: number }
type List<Input, Output> = (input: Input & Paging, options: { signal: AbortSignal }) => Promise<Output>

export function preview<T extends { id: string }>(...lists: ReadonlyArray<readonly T[] | undefined>) {
  const items = lists.flatMap((list) => list ?? [])
  return [...new Map(items.map((item) => [item.id, item])).values()]
}

export function all<const Input extends object, A>(
  queryKey: readonly string[],
  list: List<NoInfer<Input>, Page<A>>,
  input: Input,
) {
  return queryOptions({
    queryKey,
    queryFn: async ({ signal }) => {
      const get = (page: number) => list({ ...input, page, pageSize: pickerPageSize }, { signal })
      const first = await get(1)
      if (!first.items.length || first.total <= first.pageSize) return first.items
      const length = Math.ceil(first.total / first.pageSize) - 1
      const rest = await Promise.all(Array.from({ length }, (_, i) => get(i + 2)))
      return [first, ...rest].flatMap((page) => page.items)
    },
  })
}

export const allSpaceMembers = (client: Client, spaceId: string) => ({
  ...all(["space-member", "channel-picker", spaceId], client["space-member"].list, { spaceId }),
  enabled: spaceId !== "",
})

const paged = <const Input extends object, Page extends Paging & { readonly total: number }>(
  resource: string,
  list: List<NoInfer<Input>, Page>,
  input: Input,
  size = pageSize,
) =>
  infiniteQueryOptions({
    queryKey: [resource, "list", ...(resource === "space" ? [] : [input]), "pages", { pageSize: size }] as const,
    queryFn: ({ pageParam, signal }) => list({ ...input, page: pageParam, pageSize: size }, { signal }),
    initialPageParam: 1,
    getNextPageParam: (last: Page) => (last.page * last.pageSize < last.total ? last.page + 1 : undefined),
  })

export const spaces = (client: Client) => paged("space", client.space.list, {})

export const spaceMembers = (client: Client, spaceId: string) =>
  paged("space-member", client["space-member"].list, { spaceId })

export const spaceJoinRequests = (client: Client, spaceId: string) =>
  paged("space-join-request", client["space-join-request"].list, { spaceId, status: "pending" })

export const credentials = (client: Client, input: Omit<CredentialListInput, keyof Paging>) =>
  paged("credential", client.credential.list, input)

export const apps = (client: Client, input: Omit<AppListInput, keyof Paging>, size = pickerPageSize) =>
  paged("app", client.app.list, input, size)

export const schedules = (client: Client, input: Omit<ScheduleListInput, keyof Paging>) =>
  paged("schedule", client.schedule.list, input)

export const webhooks = (client: Client, input: Omit<WebhookListInput, keyof Paging>) =>
  paged("webhook", client.webhook.list, input)

const invoicePageSize = 10

export const invoices = (client: Client) =>
  infiniteQueryOptions({
    queryKey: ["billing", "invoice", "list", "pages", { perPage: invoicePageSize }] as const,
    queryFn: (context) =>
      client.billing.invoice.list({ page: context.pageParam, perPage: invoicePageSize }, { signal: context.signal }),
    initialPageParam: 1,
    getNextPageParam: (last: BillingInvoicePage) => last.nextPage ?? undefined,
  })
