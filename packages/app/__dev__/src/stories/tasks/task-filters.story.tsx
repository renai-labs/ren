import { useState } from "react"
import { DisplayOptions } from "../../../../src/features/tasks/task-filters.js"
import type { TaskDisplay } from "../../../../src/features/tasks/task-display.js"
import { control, story, type Ctx } from "../../kit/story.js"

const propertySets = {
  default: ["status", "priority", "assignee", "space", "labels", "due"],
  all: ["status", "priority", "assignee", "space", "labels", "due", "created", "updated", "links"],
  none: [],
} as const

function Options(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const [value, setValue] = useState<TaskDisplay.Display>(() => ({
    layout: ctx.get("layout"),
    groupBy: ctx.on("inSpace") && ctx.is("groupBy", "space") ? "status" : ctx.get("groupBy"),
    orderBy: ctx.get("orderBy"),
    direction: ctx.get("direction"),
    showEmpty: ctx.on("showEmpty"),
    properties: propertySets[ctx.get<keyof typeof propertySets>("properties")],
  }))
  return <DisplayOptions value={value} inSpace={ctx.on("inSpace")} onChange={setValue} />
}

export default story({
  title: "Display options",
  section: "Tasks",
  description:
    "The tasks page's display popover (the sliders button in the toolbar): list or board, group by, order by, direction, empty groups and which properties a row shows. Saved as the tasks.display.v1 preference; in a space, Space is not offered.",
  source: ["packages/app/src/features/tasks/task-filters.tsx", "packages/app/src/features/tasks/task-display.ts"],
  dropped:
    "Data and Account: the options are local and every member has them. Quantity: the choices are fixed in code.",
  controls: {
    state: control.state([
      { value: "open", label: "Open" },
      { value: "closed", label: "Closed (toolbar button)" },
      { value: "groupBy", label: "Group by list open" },
      { value: "orderBy", label: "Order by list open" },
    ]),
    inSpace: control.boolean("In a space (no Space options)", false),
    layout: control.select("Layout", ["list", "board"], "list"),
    groupBy: control.select("Group by", ["status", "space", "agent", "label"], "status", {
      help: "With Space, the Space property chip is hidden.",
    }),
    orderBy: control.select("Order by", ["created", "priority"], "created"),
    direction: control.select(
      "Direction",
      [
        { value: "desc", label: "Descending" },
        { value: "asc", label: "Ascending" },
      ],
      "desc",
    ),
    showEmpty: control.boolean("Show empty groups", false),
    properties: control.select(
      "Display properties",
      [
        { value: "default", label: "Default set" },
        { value: "all", label: "All on" },
        { value: "none", label: "All off" },
      ],
      "default",
    ),
  },
  presets: [
    { label: "Board by space", values: { layout: "board", groupBy: "space" } },
    { label: "In a space", values: { inSpace: true } },
  ],
  at: "/tasks",
  render: (ctx) => <Options ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.click('[aria-label="Display options"]')
    if (ctx.is("state", "open")) return
    await play.wait(300)
    await play.click(ctx.is("state", "groupBy") ? '[aria-label="Group by"]' : '[aria-label="Order by"]')
  },
})
