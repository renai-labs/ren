import type { ViewInfo, ViewPage } from "@ren/client"
import { useState } from "react"
import { TaskViewTabs } from "../../../../src/features/tasks/task-views.js"
import { useTaskView } from "../../../../src/features/tasks/use-task-view.js"
import type { TaskSearch } from "../../../../src/lib/tasks.js"
import { recorded } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { ids } from "./task-shape.js"

const names = {
  recorded: undefined,
  long: [text.typical, text.unbreakable, text.sentences],
  scripts: [shape.rtl, shape.cjk, shape.emoji, shape.diacritics],
} as const

function Tabs(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const [search, setSearch] = useState<TaskSearch>(() =>
    ctx.is("selected", "first") ? {} : { view: "vw_00000000000000000000SYS004" },
  )
  const state = useTaskView({
    search,
    spaceId: ctx.on("inSpace") ? ids.engineering : undefined,
    setSearch: (update) => setSearch((previous) => update(previous)),
  })
  return <TaskViewTabs state={state} />
}

export default story({
  title: "Task view tabs",
  section: "Tasks",
  description:
    "The pills under the Tasks title (All, Active, Backlog, Needs review, My tasks): the system views from the views request, each a saved set of filters. The selected view is a search param; the first view has none.",
  source: [
    "packages/app/src/features/tasks/task-views.tsx",
    "packages/app/src/features/tasks/use-task-view.ts",
    "packages/app/src/features/tasks/task-view.ts",
  ],
  dropped:
    "Data: the route's beforeLoad loads the views before the page renders, so loading and failure are the page's skeleton and error screen (Tasks page story), and the server always returns the five system views, so no tabs is not reachable. Account: views are the same for everyone. Custom views: only system views are shown, so a user's own views never appear.",
  width: 720,
  controls: {
    selected: control.state(
      [
        { value: "first", label: "First view (All)" },
        { value: "other", label: "Another view (Needs review)" },
      ],
      "first",
      { label: "Selected" },
    ),
    inSpace: control.boolean("In a space", false),
    count: control.quantity("Views", 5, [1, 5, 12, 30], {
      help: "The server sends the five system views today; more is a stress case.",
    }),
    names: control.select("View names", ["recorded", "long", "scripts"], "recorded", { group: "Content" }),
  },
  presets: [
    {
      label: "Many views, narrow",
      values: { count: 12 },
      width: 420,
      note: "The pills scroll sideways with no edge fade or arrows.",
    },
    { label: "Long names", values: { names: "long" } },
  ],
  at: "/tasks",
  api: (ctx) => ({
    "GET /views": async () => {
      const body = await recorded<ViewPage>("GET /views?page=1&pageSize=100&type=task")
      const replaced = names[ctx.get<keyof typeof names>("names")]
      const items = Array.from({ length: ctx.number("count") }, (_unused, index): ViewInfo => {
        const view = body.items[index % body.items.length]!
        return {
          ...view,
          id: index < body.items.length ? view.id : `vw_00000000000000000000SY${String(index).padStart(4, "0")}`,
          name: replaced
            ? replaced[index % replaced.length]!
            : index < body.items.length
              ? view.name
              : `${view.name} ${index + 1}`,
          isSystem: true,
        }
      })
      return { ...body, items, total: items.length }
    },
  }),
  render: (ctx) => <Tabs ctx={ctx} />,
})
