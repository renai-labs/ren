import type { LabelPage } from "@ren/client"
import { useSuspenseQuery } from "@tanstack/react-query"
import { pickerPageSize } from "./pagination.js"
import { RouterContext } from "./router-context.js"

export const labelKey = (name: string) => name.toLowerCase()

export function uniqueLabels<T extends { name: string }>(labels: readonly T[]) {
  const seen = new Set<string>()
  return labels.filter((label) => {
    const key = labelKey(label.name)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const unique = (page: LabelPage) => uniqueLabels(page.items)

export function useLabels(spaceId?: string) {
  const { api } = RouterContext.useRouterContext()
  const input = { ...(spaceId && { spaceId }), page: 1, pageSize: pickerPageSize }
  return useSuspenseQuery({ ...api.label.list.queryOptions(input), select: unique }).data
}
