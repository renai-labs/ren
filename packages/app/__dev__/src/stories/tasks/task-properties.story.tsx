import type { LabelInfo, TaskPage } from "@ren/client"
import { useState } from "react"
import { FilterChips, FilterMenu, type Filters } from "../../../../src/components/filter-menu.js"
import { countedTaskProperties, taskProperties } from "../../../../src/features/tasks/task-properties.js"
import { useAgents } from "../../../../src/lib/use-agents.js"
import { useLabels } from "../../../../src/lib/use-labels.js"
import { useMembers } from "../../../../src/lib/use-members.js"
import { useSpaces } from "../../../../src/lib/use-spaces.js"
import { useRecorded } from "../../kit/data.js"
import { recorded } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { ids, keys } from "./task-shape.js"

const filterSets: Readonly<Record<string, Filters>> = {
  none: {},
  some: { status: ["todo", "in_progress"], owner: ["me"] },
  every: {
    space: [ids.engineering],
    status: ["todo", "in_progress", "backlog"],
    priority: ["high"],
    agent: [ids.reviewer, "none"],
    owner: ["me", "none"],
    label: ["bug", "infra", "security", "customer"],
    review: ["needed"],
  },
}

const subMenus = ["Space", "Status", "Priority", "Agent", "Assignee", "Label", "Review"] as const

function Filtering(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const inSpace = ctx.on("inSpace")
  const spaces = useSpaces()
  const agents = useAgents(inSpace ? ids.engineering : undefined)
  const members = useMembers()
  const labels = useLabels()
  const tasks = useRecorded<TaskPage>(keys.tasks).items
  const [value, setValue] = useState<Filters>(() => {
    const chosen = filterSets[ctx.get("filters")] ?? {}
    return inSpace ? Object.fromEntries(Object.entries(chosen).filter((entry) => entry[0] !== "space")) : chosen
  })
  const lookups = { spaces: spaces.spaces, agents: agents.agents, members: members.members, labels }
  const keep = (property: { key: string }) => !inSpace || property.key !== "space"
  return (
    <div className="flex w-full items-start justify-between gap-3">
      <FilterChips properties={taskProperties(lookups).filter(keep)} value={value} onChange={setValue} />
      <FilterMenu
        label="Filter tasks"
        properties={countedTaskProperties(lookups, tasks, ids.me).filter(keep)}
        value={value}
        defaults={{}}
        onChange={setValue}
        noun="task"
      />
    </div>
  )
}

const labelNames = {
  recorded: undefined,
  long: [text.typical, text.unbreakable],
  scripts: [shape.rtl, shape.cjk, shape.emoji],
}

export default story({
  title: "Task filters",
  section: "Tasks",
  description:
    "The filter menu and the filter chips of the tasks page, built from the task properties (space, status, priority, agent, assignee, label, review) with a count of matching tasks beside each option. Options come from the space, agent, member and label lists; counts from the loaded tasks.",
  source: ["packages/app/src/features/tasks/task-properties.tsx"],
  dropped:
    "Account: every member filters the same way. Saved views: the tasks page passes no Save action, so the menu has only Reset. Loading: the lists are loaded before the page renders.",
  width: 960,
  controls: {
    state: control.state([
      { value: "closed", label: "Closed" },
      { value: "open", label: "Menu open" },
      ...subMenus.map((label) => ({ value: label, label: `${label} options open` })),
      { value: "noMatch", label: "Label options, search matches nothing" },
    ]),
    filters: control.select(
      "Filters on",
      [
        { value: "none", label: "None (no chips)" },
        { value: "some", label: "Status and assignee" },
        { value: "every", label: "Every property" },
      ],
      "some",
    ),
    inSpace: control.boolean("In a space (no Space property)", false),
    labels: control.quantity("Labels", 13, [0, 1, 6, 13, 60]),
    labelNames: control.select("Label names", ["recorded", "long", "scripts"], "recorded", { group: "Content" }),
  },
  presets: [
    { label: "Every filter, narrow", values: { filters: "every" }, width: 560, note: "Chips wrap onto several lines." },
    {
      label: "No labels",
      values: { labels: 0, state: "Label" },
      note: "The Label submenu says “No results”, the search's empty text, though nothing was searched.",
    },
  ],
  at: "/tasks",
  api: (ctx) => ({
    "GET /labels": async () => {
      const body = await recorded<{ items: LabelInfo[]; total: number }>(keys.labels)
      const replaced = labelNames[ctx.get<keyof typeof labelNames>("labelNames")]
      const items = Array.from({ length: ctx.number("labels") }, (_unused, index) => {
        const label = body.items[index % body.items.length]!
        return index < body.items.length && !replaced
          ? label
          : {
              ...label,
              id: `lbl_01M8BC7W7351HW3AQJXMKY${String(index).padStart(4, "0")}`,
              name: replaced ? `${replaced[index % replaced.length]!} ${index + 1}` : `${label.name} ${index + 1}`,
            }
      })
      return { ...body, items, total: items.length }
    },
  }),
  render: (ctx) => <Filtering ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "closed") return
    await play.click('[aria-label^="Filter tasks"]')
    if (state === "open") return
    await play.wait(300)
    const label = state === "noMatch" ? "Label" : state
    await play.find("[role=menu]")
    const trigger = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((item) =>
      (item.textContent ?? "").trim().startsWith(label),
    )
    if (!trigger) throw new Error(`play: no ${label} submenu`)
    await play.focus(trigger)
    await play.press("ArrowRight")
    if (state !== "noMatch") return
    await play.wait(300)
    await play.type("zzzz", "[role=menu] input")
  },
})
