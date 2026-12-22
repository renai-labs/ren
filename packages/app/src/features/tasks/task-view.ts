export * as TaskView from "./task-view.js"

import { Record, Schema } from "effect"
import { useSuspenseQuery } from "@tanstack/react-query"
import type { TaskActor, TaskInfo } from "@ren/client"
import type { Tasks } from "@ren/client/react"
import { TaskEvent } from "@ren/schema/task-event"
import { sameFilters, sameValues, type Filters } from "../../components/filter-menu.js"
import type { Platform } from "../../platform/platform.js"
import { Preference } from "../../lib/preference.js"
import { RouterContext } from "../../lib/router-context.js"
import { TaskSearch, viewsInput } from "../../lib/tasks.js"
import { useAgents } from "../../lib/use-agents.js"
import { useMembers } from "../../lib/use-members.js"
import { useSpaces } from "../../lib/use-spaces.js"

const last = Preference.make("tasks.search.v1", Schema.Record(Schema.String, TaskSearch), {})

const saved = ({ view, filters }: TaskSearch) => ({ ...(view && { view }), ...(filters && { filters }) })

export const remembered = (storage: Platform.Storage, spaceId: string | undefined) =>
  last.read(storage)[spaceId ?? "all"]

export const restore = (search: TaskSearch, views: ReadonlyArray<{ readonly id: string }>): TaskSearch | undefined => {
  if (search.view && views.some((known) => known.id === search.view)) return saved(search)
  return search.filters ? { filters: search.filters } : undefined
}

const Display = Schema.Struct({
  layout: Schema.String,
  groupBy: Schema.String,
  orderBy: Schema.String,
  direction: Schema.String,
  showEmpty: Schema.Boolean,
  properties: Schema.Array(Schema.String),
})

export type Display = typeof Display.Type

export const display = Preference.make("tasks.display.v1", Display, {
  layout: "list",
  groupBy: "status",
  orderBy: "created",
  direction: "desc",
  showEmpty: false,
  properties: ["status", "priority", "assignee", "space", "labels", "due"],
})

export const scoped = (value: Display, spaceId: string | undefined) => {
  const by = spaceId && value.groupBy === "space" ? "status" : value.groupBy
  const groupBy = by === "status" || by === "label" || by === "agent" ? by : "space"
  return {
    groupBy,
    properties: value.properties.filter((property) => property !== "space" || (!spaceId && by !== "space")),
  } as const
}

export function useNames() {
  const agents = useAgents()
  const members = useMembers()
  const spaces = useSpaces()
  const names: TaskEvent.Names = {
    agent: (id) => agents.agent(id)?.name,
    person: (id) => members.member(id)?.name,
    space: spaces.spaceName,
  }
  return {
    ...members,
    ...names,
    spaces: spaces.spaces,
    joined: spaces.joined,
    actor: (actor: TaskActor) => TaskEvent.actorName(actor, names),
    task: (task: TaskInfo) => ({
      task,
      agentName: names.agent(task.agentId) ?? null,
      spaceName: names.space(task.spaceId),
      owner: members.member(task.ownerId),
    }),
  }
}

export type Names = ReturnType<typeof useNames>
export type NamedTask = ReturnType<Names["task"]>

export function rows(
  names: Names,
  tasks: readonly TaskInfo[],
  show: readonly string[],
  options?: { parents: boolean },
) {
  const idWidth = tasks.reduce((width, task) => Math.max(width, task.identifier.length + 1), 1)
  return (task: TaskInfo, branch?: Tasks.Branch) => ({
    ...names.task(task),
    show,
    idWidth,
    branch,
    parent: options?.parents && !branch ? task.parent : null,
  })
}

export function useView(props: {
  search: TaskSearch
  spaceId?: string | undefined
  setSearch: (update: (previous: TaskSearch) => TaskSearch) => void
}) {
  const context = RouterContext.useRouterContext()
  const search = props.search
  const save = (next: TaskSearch) => {
    last.write(context.platform.storage, {
      ...last.read(context.platform.storage),
      [props.spaceId ?? "all"]: saved(next),
    })
    props.setSearch(() => next)
  }
  const views = useSuspenseQuery(context.api.view.list.queryOptions(viewsInput(props.spaceId))).data.items.filter(
    (view) => view.isSystem,
  )
  const first = views.at(0)
  const current = views.find((view) => view.id === search.view) ?? first
  const viewFilters = current?.filters ?? {}
  const filters: Filters = { ...(search.filters ?? viewFilters) }
  if (props.spaceId) delete filters.space
  const setFilters = (next: Filters) => save({ ...search, filters: sameFilters(next, viewFilters) ? undefined : next })
  return {
    views,
    current,
    filters,
    viewFilters,
    setFilters,
    menu: { value: filters, defaults: viewFilters, onChange: setFilters },
    chips: {
      value: Record.filter(filters, (values, key) => !sameValues(values, viewFilters[key])),
      onChange: (extras: Filters) =>
        setFilters({ ...viewFilters, ...Record.filter(extras, (values) => values.length > 0) }),
    },
    select: (id?: string) => save(!id || id === first?.id ? {} : { view: id }),
  }
}
