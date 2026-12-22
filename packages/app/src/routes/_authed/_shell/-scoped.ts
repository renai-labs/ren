import { Tasks } from "@ren/client/react"
import { redirect } from "@tanstack/react-router"
import { Schema } from "effect"
import { TaskView } from "../../../features/tasks/task-view.js"
import { UsageQuery } from "../../../features/usage/usage-query.js"
import { UsageSearch } from "../../../features/usage/usage-search.js"
import { Agents } from "../../../lib/agents.js"
import { ChatQueries } from "../../../lib/chat-queries.js"
import { FolderSearch } from "../../../lib/folder-search.js"
import { Loader } from "../../../lib/loader.js"
import { pickerPageSize } from "../../../lib/pagination.js"
import { Routing } from "../../../lib/routing.js"
import type { Runtime } from "../../../lib/runtime.js"
import { TaskSearch, viewsInput } from "../../../lib/tasks.js"

export const spaceSettings = {
  loader: Loader.byParam("spaceId", (api, idOrSlug) => api["space-settings"].get.queryOptions({ idOrSlug })),
  wrapInSuspense: false,
}

type TaskRoute = { context: Runtime.Context; params: { spaceId?: string } }

export const tasks = {
  validateSearch: TaskSearch,
  beforeLoad: (options: TaskRoute & { search: TaskSearch }) =>
    restoreTasks(options.context, options.search, options.params.spaceId),
  loader: (options: TaskRoute) => loadTasks(options.context, options.params.spaceId),
}

async function restoreTasks(context: Runtime.Context, current: TaskSearch, spaceId?: string) {
  const remembered = TaskView.remembered(context.platform.storage, spaceId)
  if (current.view || current.filters || !remembered) return
  const options = context.api.view.list.queryOptions(viewsInput(spaceId))
  const views = remembered.view
    ? (context.queryClient.getQueryData(options.queryKey) ?? (await context.queryClient.query(options))).items
    : []
  const search = TaskView.restore(remembered, views)
  if (!search) return
  if (spaceId === undefined) throw redirect({ to: "/tasks", search, replace: true })
  throw redirect({ to: "/spaces/$spaceId/tasks", params: { spaceId }, search, replace: true })
}

function loadTasks(context: Runtime.Context, spaceId?: string) {
  const me = context.queryClient.getQueryData(context.api.me.get.queryOptions().queryKey)
  Loader.start(
    context.queryClient.query(Tasks.all(context.client, Tasks.treeInput(spaceId))),
    context.queryClient.query(context.api.view.list.queryOptions(viewsInput(spaceId))),
    context.queryClient.query(context.api.label.list.queryOptions({ page: 1, pageSize: pickerPageSize })),
    context.queryClient.query(Agents.pickerOptions(context.api, spaceId)),
    ...ChatQueries.start(context, me?.organization?.id),
  )
}

export const task = {
  validateSearch: Routing.search({ session: Routing.text }),
  loader: (options: { context: Runtime.Context; params: { taskId: string } }) => {
    const context = options.context
    const id = options.params.taskId
    Loader.start(
      context.queryClient.query(context.api.task.get.queryOptions({ idOrSlug: id })),
      context.queryClient.query(Tasks.activity(context.client, id)),
    )
    if (id.startsWith("tsk_"))
      Loader.start(context.queryClient.query(context.api.task.list.queryOptions(Tasks.subtasksInput(id))))
  },
}

export const memory = {
  validateSearch: FolderSearch.Search,
  loaderDeps: (options: { search: typeof FolderSearch.Search.Type }) => ({ folder: options.search.folder }),
  wrapInSuspense: false,
}

export function loadMemory(context: Runtime.Context, folder: string | undefined, spaceId?: string) {
  const input = { source: "memory" as const, ...(spaceId !== undefined && { spaceId }), ...(folder && { folder }) }
  Loader.start(context.queryClient.query(context.api.files.list.queryOptions(input)))
}

export const usage = {
  validateSearch: Schema.toStandardSchemaV1(UsageSearch.Search),
  loaderDeps: (options: { search: UsageSearch.Search }) => ({ search: options.search }),
}

export function loadUsage(context: Runtime.Context, search: UsageSearch.Search, spaceId?: string) {
  Loader.start(...UsageQuery.preload(context, spaceId === undefined ? {} : { spaceId }, search))
  if (spaceId === undefined) Loader.start(context.queryClient.query(context.api.billing.get.queryOptions()))
}
