import type { AgentInfo, LabelInfo, SpaceInfo, TaskInfo } from "@ren/client"
import {
  IconAntennaBars5,
  IconCube,
  IconHandStop,
  IconCircleDashed,
  IconEye,
  IconTag,
  IconUserCircle,
} from "@tabler/icons-react"
import { Tasks } from "@ren/client/react"
import { Record } from "effect"
import { IconAgent } from "@ren/ui/heroicons"
import { spaceOptions, type FilterProperty } from "../../components/filter-menu.js"
import { cn } from "cn"
import { labelColor, priorityChoices, statusChoices } from "../../components/task-meta.js"
import { agentChoice, noAgent, noOwner, ownerChoice } from "../../components/task-pickers.js"
import type { Member } from "../../lib/use-members.js"
import { labelKey, uniqueLabels } from "../../lib/use-labels.js"
import type { TaskView } from "./task-view.js"

export interface TaskLookups {
  readonly spaces: ReadonlyArray<SpaceInfo>
  readonly agents: ReadonlyArray<AgentInfo>
  readonly members: ReadonlyArray<Member>
  readonly labels: ReadonlyArray<LabelInfo>
}

const me = { value: "me", label: "Me", icon: IconUserCircle }
const noLabel: FilterProperty["options"][number] = { value: "none", label: "No label" }
const review = {
  value: "needed",
  label: "Needs review",
  icon: (props: { className?: string }) => <IconHandStop className={cn("text-chart-3", props.className)} />,
}

export function taskFields(lookups: TaskLookups, tasks?: readonly TaskInfo[], userId?: string) {
  const all = tasks ?? []
  const values = new Map(all.map((task) => [task.id, Tasks.filterValues(task, userId)]))
  const agents = lookups.agents.map(agentChoice)
  const owners = lookups.members.map(ownerChoice)
  const labels = uniqueLabels([...lookups.labels, ...all.flatMap((task) => task.labels)])
  const property = (label: string, icon: FilterProperty["icon"], options: FilterProperty["options"]) => ({
    label,
    icon,
    options,
    any: "Any",
  })
  const fields = {
    space: { ...property("Space", IconCube, spaceOptions(lookups.spaces)), single: true, any: "All spaces" },
    status: property("Status", IconCircleDashed, statusChoices),
    priority: property("Priority", IconAntennaBars5, priorityChoices),
    agent: property("Agent", IconAgent, [...agents, noAgent]),
    owner: property("Assignee", IconUserCircle, [me, ...owners, noOwner]),
    label: property(
      "Label",
      IconTag,
      labels.map(({ name, color }) => ({ value: name, label: name, color: labelColor(color, name) })),
    ),
    review: { ...property("Review", IconEye, [review]), single: true },
  }
  const properties = Record.map(fields, (field, key): FilterProperty => {
    if (!tasks) return { key, ...field }
    const counts = new Map<string, number>()
    for (const row of values.values()) {
      for (const value of row[key] ?? []) counts.set(value, (counts.get(value) ?? 0) + 1)
    }
    const options = field.options.map((option) => ({ ...option, count: counts.get(option.value) ?? 0 }))
    return { key, ...field, options }
  })
  const group = (
    tops: readonly TaskInfo[],
    by: ReturnType<typeof TaskView.scoped>["groupBy"],
    spaceId: string | undefined,
    labelsOf: (id: string) => readonly string[],
  ) => {
    const field = properties[by]
    const byLabel = by === "label"
    const options = byLabel ? [...field.options, noLabel] : field.options
    const key = (id: string) => (byLabel ? labelKey(id) : id)
    const buckets = new Map<string | undefined, TaskInfo[]>()
    const columns = options.map((option) => {
      const items: TaskInfo[] = []
      const id = option.value
      buckets.set(option === noLabel ? undefined : key(id), items)
      return {
        id,
        label: option.label,
        icon: by === "status" ? (option.icon ?? IconCube) : field.icon,
        spaceId: by === "space" ? id : spaceId,
        tasks: items,
      }
    })
    for (const task of tops) {
      const ids = byLabel ? labelsOf(task.id) : (values.get(task.id)?.[by] ?? [])
      if (!ids.length) buckets.get(undefined)?.push(task)
      for (const id of byLabel ? new Set(ids.map(key)) : ids) buckets.get(id)?.push(task)
    }
    return columns
  }
  return { all, values, properties, group, agents: [noAgent, ...agents], owners: [noOwner, ...owners] }
}
