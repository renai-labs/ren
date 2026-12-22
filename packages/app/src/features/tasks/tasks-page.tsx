import { startTransition, useOptimistic } from "react"
import type { TaskInfo } from "@ren/client"
import { Tasks } from "@ren/client/react"
import { FilterMatch } from "@ren/util/filter-match"
import { useQuery } from "@tanstack/react-query"
import { IconAlertTriangle, IconChecklist, IconPlus } from "@tabler/icons-react"
import {
  Dropdown,
  DropdownMenuGroup,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@ren/ui/dropdown-menu"
import { RowSelection, applyToRows, type RowActions } from "../../components/row-selection.js"
import { Button } from "@ren/ui/button"
import { Collapsible, CollapsibleContent } from "@ren/ui/collapsible"
import { Tabs } from "@ren/ui/tabs"
import { actionButton } from "../../components/action-form.js"
import { EmptyState } from "../../components/empty-state.js"
import { GroupHeader } from "../../components/group-header.js"
import { useToolbarSearch } from "../../components/toolbar-search.js"
import { RouteSkeleton } from "../../components/route-skeleton.js"
import { Page, PageActions, PageTabsList } from "../../components/page.js"
import { NewTaskDialog } from "../../components/new-task-dialog.js"
import { FilterChips, FilterMenu, PropertyOptions, sameFilters, spaceOptions } from "../../components/filter-menu.js"
import { reportFailure } from "../../lib/errors.js"
import { Loader } from "../../lib/loader.js"
import { pageLayouts } from "../../lib/page-layout.js"
import { Preference } from "../../lib/preference.js"
import { RouterContext } from "../../lib/router-context.js"
import { useAgents } from "../../lib/use-agents.js"
import { useLabels } from "../../lib/use-labels.js"
import { useMe } from "../../lib/use-me.js"
import { GroupAction, TaskBoard, type Move } from "./task-board.js"
import { DisplayOptions } from "./task-filters.js"
import { isPriority, isStatus } from "../../components/task-meta.js"
import { taskFields } from "./task-properties.js"
import { TaskRows } from "./task-row.js"
import { TaskActions } from "./task-actions.js"
import { TaskView } from "./task-view.js"

type TaskPageProps = Parameters<typeof TaskView.useView>[0]

export function TasksPage(props: TaskPageProps) {
  const { client } = RouterContext.useRouterContext()
  const tasks = useQuery({ ...Tasks.all(client, Tasks.treeInput(props.spaceId)), ...Loader.required })
  if (tasks.isPending) return <RouteSkeleton />
  return (
    <TaskList
      {...props}
      all={tasks.data?.items ?? []}
      retry={tasks.isRefetchError ? () => void tasks.refetch() : undefined}
    />
  )
}

function TaskList(props: TaskPageProps & { all: readonly TaskInfo[]; retry: (() => void) | undefined }) {
  const { spaceId, all } = props
  const views = TaskView.useView(props)
  const filters = views.filters
  const { query, toolbar, setQuery } = useToolbarSearch("Search tasks")
  const text = query.trim()
  const [display, setDisplay] = Preference.useSetting(TaskView.display)
  const { groupBy, properties: show } = TaskView.scoped(display, spaceId)
  const board = display.layout === "board"
  const names = TaskView.useNames()
  const lookups = { ...names, agents: useAgents(spaceId).agents, labels: useLabels() }
  const fields = taskFields(lookups, all, useMe().user.id)
  const properties = Object.values(fields.properties).filter((property) => !spaceId || property.key !== "space")
  const matches = all.filter((task) => FilterMatch.passes(filters, fields.values.get(task.id) ?? {}))
  const visible = Tasks.search(matches, text, Tasks.order(display))
  const listed = board && !text ? visible.filter((task) => !task.parentId) : visible
  const tops = board || text ? listed : Tasks.tops(listed)
  const nested = tops.length < listed.length ? Tasks.nest(tops, listed) : []
  const families = Map.groupBy(nested, ({ task, branch }) => (branch ? task.parentId : task.id))
  const selection = useSelection({ fields, groupBy, spaces: names.joined })
  const columns = fields.group(tops, groupBy, spaceId, selection.labels)
  const groups = display.showEmpty ? columns : columns.filter((group) => group.tasks.length > 0)
  const ordered = board
    ? []
    : groups.map((group) => ({
        group,
        rows: group.tasks.flatMap((task) => families.get(task.id) ?? { task, branch: undefined }),
      }))
  const content = () => {
    if (groups.every((group) => !group.tasks.length)) {
      const empty = (message: string, label: string, clear: () => void) => (
        <EmptyState action={actionButton(label, clear, { variant: "outline" })}>{message}</EmptyState>
      )
      if (text) return empty(`No tasks match “${text}”`, "Clear search", () => setQuery(""))
      if (!sameFilters(filters, views.viewFilters))
        return empty("No tasks match these filters", "Clear filters", () => views.setFilters(views.viewFilters))
      if (visible.length < all.length) return empty("No tasks in this view", "View all tasks", () => views.select())
      const action = (
        <NewTaskDialog spaceId={spaceId} trigger={<Button />}>
          New task
        </NewTaskDialog>
      )
      return (
        <EmptyState page icon={<IconChecklist />} title="No tasks yet" action={action}>
          Create a task to track work, assign it to a teammate or ask Ren to help.
        </EmptyState>
      )
    }
    if (board) return <TaskBoard groups={groups} properties={show} onMove={selection.move} />
    const row = TaskView.rows(names, all, show, { parents: true })
    return (
      <div data-slot="task-list" className="@container/tasks flex flex-col">
        {ordered.map(({ group, rows }, index) => {
          return (
            <Collapsible key={group.id} defaultOpen>
              <GroupHeader
                {...group}
                count={rows.length}
                tone={groupBy === "status" ? group.id : undefined}
                action={<GroupAction group={group} />}
              />
              <CollapsibleContent className="transition-none">
                <TaskRows rows={rows} row={row} first={index === 0} />
              </CollapsibleContent>
            </Collapsible>
          )
        })}
      </div>
    )
  }
  return (
    <Page
      {...pageLayouts.tasks}
      title="Tasks"
      tabs={
        <Tabs value={views.current?.id ?? ""} onValueChange={views.select}>
          <PageTabsList
            aria-label="Task views"
            items={Object.fromEntries(views.views.map((view) => [view.id, view.name]))}
          />
        </Tabs>
      }
      leading={
        <div data-slot="filter-chips" className="contents">
          <FilterChips properties={properties} {...views.chips} />
        </div>
      }
      actions={
        <>
          {toolbar}
          <FilterMenu label="Filter tasks" properties={properties} {...views.menu} noun="task" />
          <DisplayOptions
            value={{ ...display, groupBy }}
            inSpace={spaceId !== undefined}
            onChange={(next) => setDisplay(next.groupBy === groupBy ? { ...next, groupBy: display.groupBy } : next)}
          />
        </>
      }
    >
      <PageActions>
        <NewTaskDialog spaceId={spaceId} trigger={<Button />}>
          <IconPlus data-icon="inline-start" />
          New task
        </NewTaskDialog>
      </PageActions>
      {props.retry ? (
        <output className="mb-3 flex items-center gap-1.5 text-sm text-muted-foreground">
          <IconAlertTriangle className="size-4 shrink-0 text-destructive" />
          Couldn’t refresh the tasks. This list may be out of date.
          {actionButton("Try again", props.retry, { variant: "link", className: "h-auto p-0" })}
        </output>
      ) : null}
      <RowSelection
        {...selection.actions}
        rows={
          board ? groups.flatMap((group) => group.tasks) : ordered.flatMap(({ rows }) => rows.map((row) => row.task))
        }
        id={(task) => task.id}
      >
        {content()}
      </RowSelection>
    </Page>
  )
}

function useSelection(props: {
  fields: ReturnType<typeof taskFields>
  spaces: ReadonlyArray<{ id: string; name: string }>
  groupBy: ReturnType<typeof TaskView.scoped>["groupBy"]
}) {
  const { api, platform } = RouterContext.useRouterContext()
  const write = RouterContext.useWrite()
  const fields = props.fields
  const [pendingLabels, place] = useOptimistic(new Map<string, string[]>())
  const labels = (id: string) => pendingLabels.get(id) ?? fields.values.get(id)?.label ?? []
  type Key = Exclude<keyof typeof fields.properties, "review">
  const change = (key: Key, value: string, id: string, source: "menu" | "board") => {
    const set = TaskActions.field(
      id,
      (input) => write(api.task.update, input),
      (input) => write(api.task.assign, input),
    )
    if (key === "status") return isStatus(value) ? set(key)(value) : Promise.resolve()
    if (key === "priority") return set(key)(isPriority(value) ? value : null)
    if (key === "space") return set("spaceId")(value)
    if (key === "label") {
      const next = source === "board" && value === "none" ? [] : [...new Set([...labels(id), value])]
      if (source === "board") place((current) => new Map(current).set(id, next))
      return set("labels")(next)
    }
    return set(`${key}Id`)(value === "none" ? null : value)
  }
  const options = {
    space: spaceOptions(props.spaces),
    owner: fields.owners,
    agent: fields.agents,
    status: fields.properties.status.options,
    label: fields.properties.label.options,
    priority: fields.properties.priority.options,
  }
  const choices = (key: Key, tasks: TaskInfo[], clear: () => void) => (
    <PropertyOptions
      options={options[key]}
      onChoose={(value) => {
        clear()
        void applyToRows(tasks, (task) => change(key, value, task.id, "menu"), "Tasks updated")
      }}
    />
  )
  const keys: Key[] = ["status", "priority", "agent", "owner", "label", "space"]
  const actions: RowActions<TaskInfo> = {
    label: "tasks",
    name: (task) => task.title,
    copy: { "Copy links": (task) => `${platform.appUrl}/tasks/${task.id}`, "Copy IDs": (task) => task.identifier },
    quick: (tasks, clear) => (
      <Dropdown
        trigger={<Button variant="outline" size="sm" data-quick="" />}
        label="Move"
        side="top"
        className="max-h-80 w-52"
      >
        {choices(props.groupBy, tasks, clear)}
      </Dropdown>
    ),
    groups: (tasks, clear) => (
      <DropdownMenuGroup>
        {keys.map((key) => {
          const field = fields.properties[key]
          return (
            <DropdownMenuSub key={key}>
              <DropdownMenuSubTrigger>
                <field.icon />
                {key === "label" ? "Add label" : field.label}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-80 w-52">{choices(key, tasks, clear)}</DropdownMenuSubContent>
            </DropdownMenuSub>
          )
        })}
      </DropdownMenuGroup>
    ),
    remove: {
      action: "Archive",
      description: "Archived tasks leave the task list. Their chats stay.",
      run: (tasks) =>
        applyToRows(
          tasks,
          (task) => write(api.task.archive, { id: task.id }),
          tasks.length === 1 ? "Task archived" : "Tasks archived",
        ),
    },
  }
  return {
    actions,
    labels,
    move: ({ taskId, groupId }: Move) =>
      startTransition(async () => {
        await change(props.groupBy, groupId, taskId, "board").catch(reportFailure("Couldn’t move the task"))
      }),
  }
}
