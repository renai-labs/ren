export * as Optimistic from "./optimistic.js"

import {
  MutationCache,
  QueryCache,
  type Mutation,
  type Query,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query"
import { Invalidation } from "./invalidation.js"

type Row = Readonly<Record<string, unknown>>

const status = new Map([
  ["pause", "paused"],
  ["resume", "active"],
])
const removes = new Set(["archive", "delete", "remove"])

// ast-grep-ignore: no-nullish-comparison, -- typeof null is "object"
const isPlain = (value: unknown) => value === null || typeof value !== "object"

const isRow = (value: unknown): value is Row => !isPlain(value) && !Array.isArray(value)

const merge = (row: Row, input: Row) => {
  const changed = Object.entries(input).filter(
    // ast-grep-ignore: no-nullish-comparison, -- null clears the field; undefined leaves it
    ([key, value]) => value !== undefined && key in row && value !== row[key] && isPlain(value) && isPlain(row[key]),
  )
  return changed.length ? { ...row, ...Object.fromEntries(changed) } : row
}

export const applies = (input: unknown): input is Row => isRow(input) && typeof input.id === "string"

// oxlint-disable-next-line ren/no-comments -- Shows a write before the server answers: an archived row leaves every cached list, and an edited one takes the plain fields of the input that it already has. Fields with another shape in the input (label names for label rows) wait for the refetch.
export function apply(data: unknown, action: unknown, input: unknown): unknown {
  if (!applies(input) || typeof action !== "string") return data
  const patch = status.has(action) ? { status: status.get(action) } : input
  const update = (item: Row) => (removes.has(action) ? undefined : merge(item, patch))
  const recount = (page: unknown) =>
    removes.has(action) && isRow(page) && typeof page.total === "number" ? { ...page, total: page.total - 1 } : page
  const edit = (items: readonly unknown[]) => {
    const index = items.findIndex((item) => isRow(item) && item.id === input.id)
    const item = items[index]
    if (!isRow(item)) return items
    const updated = update(item)
    if (!updated) return items.toSpliced(index, 1)
    return updated === item ? items : items.with(index, updated)
  }
  if (Array.isArray(data)) return edit(data)
  if (!isRow(data)) return data
  if (data.id === input.id) return update(data)
  const previous = data.pages
  if (Array.isArray(previous)) {
    const pages = previous.map((page) => apply(page, action, input))
    if (pages.every((page, index) => page === previous[index])) return data
    return { ...data, pages: pages.map((page, i) => (page === previous[i] ? recount(page) : page)) }
  }
  if (!Array.isArray(data.items)) return data
  const items = edit(data.items)
  if (items === data.items) return data
  return recount({ ...data, items })
}

// oxlint-disable-next-line ren/no-comments -- A created row joins a cached full list (`[group, "all", filter]`) before its refetch answers, when the row passes that filter by its own fields. A filter it can't judge (a search, a label) leaves the list to the refetch.
export function add(key: ReadonlyArray<unknown>, data: unknown, row: unknown): unknown {
  const filter = key.at(2)
  if (key.at(1) !== "all" || !isRow(filter) || !isRow(data) || !applies(row) || !Array.isArray(data.items)) return data
  const passes = Object.entries(filter).every(([name, value]) =>
    name === "parentId" && value === "none" ? !row.parentId : name === "includeDone" || row[name] === value,
  )
  if (!passes || data.items.some((item) => isRow(item) && item.id === row.id)) return data
  return {
    ...data,
    items: data.items.toSpliced(0, 0, row),
    ...(typeof data.total === "number" && { total: data.total + 1 }),
  }
}

type Read = Pick<Query<unknown, unknown>, "queryKey" | "state" | "setData">
type Write = Mutation<unknown, unknown>
type Change = (key: QueryKey, data: unknown) => unknown
type Batch = { pending: number; base: Map<Read, unknown>; changes: Map<Write, Change> }

// oxlint-disable-next-line ren/no-comments -- Remember only queries we changed. A poll replaces the base. Replaying in submission order keeps later edits (even successful ones) when an earlier write fails.
export function cache(options?: { beforeRefresh: (groups: readonly string[]) => (() => void) | undefined }) {
  const batches = new Map<unknown, Batch>()
  const show = (batch: Batch, query: Read, base: unknown, changes: Iterable<Change>) => {
    let next = base
    for (const change of changes) next = change(query.queryKey, next)
    if (!next || next === query.state.data) return
    if (!batch.base.has(query)) batch.base.set(query, base)
    query.setData(next, { manual: true, updatedAt: query.state.dataUpdatedAt })
  }
  const queryCache = new QueryCache({
    onSuccess: (_, query) => {
      const batch = batches.get(query.queryKey.at(0))
      if (!batch) return
      batch.base.delete(query)
      show(batch, query, query.state.data, batch.changes.values())
    },
  })
  const change = (batch: Batch, write: Write, patch: Change) => {
    batch.changes.set(write, patch)
    for (const query of queryCache.findAll({ queryKey: write.options.mutationKey?.slice(0, 1) }))
      show(batch, query, query.state.data, [patch])
  }
  const settle = (client: QueryClient, write: Write, result: { data: unknown } | undefined) => {
    const group = write.options.mutationKey?.at(0)
    const batch = batches.get(group)
    if (!batch) return
    if (!result && batch.changes.delete(write))
      for (const [query, base] of batch.base) show(batch, query, base, batch.changes.values())
    if (result && write.options.mutationKey?.at(1) === "create")
      change(batch, write, (key, data) => add(key, data, result.data))
    if (--batch.pending) return
    batches.delete(group)
    const groups = Invalidation.affected(String(group))
    const after = result && options?.beforeRefresh(groups)
    const refreshed = client.invalidateQueries({
      predicate: (query) => groups.some((name) => name === query.queryKey.at(0)),
    })
    return refreshed.then(after)
  }
  const mutationCache = new MutationCache({
    onMutate: (input, write) => {
      const group = write.options.mutationKey?.at(0)
      if (typeof group !== "string" || !Invalidation.affected(group).length) return
      const batch = batches.get(group) ?? { pending: 0, base: new Map(), changes: new Map() }
      batches.set(group, batch)
      batch.pending++
      if (applies(input)) change(batch, write, (_, data) => apply(data, write.options.mutationKey?.at(1), input))
    },
    onError: (_error, _input, _context, write, { client }) => void settle(client, write, undefined),
    onSuccess: (data, _input, _context, write, { client }) => settle(client, write, { data }),
  })
  return { queryCache, mutationCache }
}
