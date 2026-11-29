import type { LabelSummary, TaskInfo, TaskPage } from "@ren/client"
import { fail, offline, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import { many, paged, shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { chooseInMenu, holdToast, ids, keys, ready } from "./task-shape.js"

const titles = {
  recorded: undefined,
  long: [text.sentences, text.unbreakable, text.url, text.paragraph, text.identifier],
  scripts: [shape.rtl, shape.cjk, shape.emoji, shape.mixed, shape.diacritics, shape.emojiOnly],
} as const

const views = {
  all: undefined,
  active: "vw_00000000000000000000SYS002",
  review: "vw_00000000000000000000SYS004",
  mine: "vw_00000000000000000000SYS005",
} as const

const viewFilters: Readonly<Record<keyof typeof views, Readonly<Record<string, ReadonlyArray<string>>>>> = {
  all: {},
  active: { status: ["todo", "in_progress"] },
  review: { review: ["needed"] },
  mine: { owner: ["me"] },
}

const extraFilters = {
  none: undefined,
  priority: { priority: ["high"] },
  nothing: { status: ["dismissed"], priority: ["high"], label: ["design"] },
} as const

const missingSpace = "spc_01M8ZZZZZZZZZZZZZZZZZZZZZZ"

const barMenus = {
  barStatus: "Status",
  barPriority: "Priority",
  barAgent: "Agent",
  barAssignee: "Assignee",
  barLabel: "Add label",
  barSpace: "Space",
} as const

function routeOf(ctx: Ctx) {
  const base = ctx.is("scope", "space")
    ? `/spaces/${ctx.is("data", "noSpace") ? missingSpace : ids.engineering}/tasks`
    : "/tasks"
  const chosen = ctx.get<keyof typeof views>("view")
  const view = views[chosen]
  const extra = extraFilters[ctx.get<keyof typeof extraFilters>("filters")]
  const params = new URLSearchParams()
  if (view) params.set("view", JSON.stringify(view))
  if (extra) params.set("filters", JSON.stringify({ ...viewFilters[chosen], ...extra }))
  const query = params.toString()
  return query ? `${base}?${query}` : base
}

const selectRows = async (play: Play, count: number) => {
  await play.find('[aria-label^="Select "]')
  const boxes = [...document.querySelectorAll<HTMLElement>('[aria-label^="Select "]')].slice(0, count)
  for (const box of boxes) await play.click(box)
}

export default story({
  title: "Tasks page",
  section: "Tasks",
  description:
    "The tasks of the organization at /tasks, or of one space at /spaces/:spaceId/tasks: view tabs, filter chips, search, display options, the grouped list or board, and a selection bar for bulk changes. The list, the views, labels, agents, members and spaces each come from their own request; the display options are a saved preference and the view and filters live in the URL.",
  source: [
    "packages/app/src/routes/_authed/_shell/tasks/index.tsx",
    "packages/app/src/routes/_authed/_shell/spaces/$spaceId/tasks/index.tsx",
    "packages/app/src/features/tasks/tasks-page.tsx",
  ],
  dropped:
    "Account: the page reads no role or permission, and rows ignore a task's canUpdate, so an admin and a member see the same page. Drag and drop on the board is in the Task board story. Group by priority, assignee or none: the page has no such groupings (they fall back to space).",
  controls: {
    scope: control.select(
      "Scope",
      [
        { value: "all", label: "All tasks (/tasks)" },
        { value: "space", label: "One space (/spaces/…/tasks)" },
      ],
      "all",
    ),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Loading" },
      { value: "empty", label: "No tasks yet" },
      {
        value: "failed",
        label: "The list failed to load",
        throws: true,
        note: "No inline state: a first load that fails throws to the route's error screen.",
      },
      { value: "offline", label: "Offline", throws: true },
      { value: "refresh", label: "A refresh failed (list kept, warning line)" },
      { value: "views", label: "The views failed to load", throws: true },
      { value: "noSpace", label: "Space not found", throws: true },
    ]),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "search", label: "Search with results (“webhook”)" },
      { value: "noMatch", label: "Search that matches nothing" },
      { value: "searching", label: "Search sent, previous list dimmed" },
      { value: "collapsed", label: "First group collapsed" },
      { value: "selected", label: "Three tasks selected (selection bar)" },
      { value: "selectAll", label: "Every task selected (Ctrl+A)" },
      ...Object.entries(barMenus).map(([value, label]) => ({ value, label: `Selection bar: ${label} menu open` })),
      { value: "archive", label: "Archive selected: confirmation" },
      { value: "bulkDone", label: "Bulk change saved (toast)" },
      { value: "bulkFailed", label: "Bulk change partly failed (toast)" },
      { value: "display", label: "Display options open" },
      { value: "filter", label: "Filter menu open" },
      { value: "newTask", label: "New task dialog" },
    ]),
    view: control.select(
      "View",
      [
        { value: "all", label: "All (first view)" },
        { value: "active", label: "Active" },
        { value: "review", label: "Needs review" },
        { value: "mine", label: "My tasks" },
      ],
      "all",
      { group: "View and filters" },
    ),
    filters: control.select(
      "Extra filters",
      [
        { value: "none", label: "None" },
        { value: "priority", label: "Priority is High (chip)" },
        { value: "nothing", label: "Filters that match nothing" },
      ],
      "none",
      { group: "View and filters" },
    ),
    layout: control.select("Layout", ["list", "board"], "list", { group: "Display options" }),
    groupBy: control.select("Group by", ["status", "space", "agent", "label"], "status", {
      group: "Display options",
      help: "In a space, Space falls back to Status.",
    }),
    orderBy: control.select("Order by", ["created", "priority"], "created", { group: "Display options" }),
    direction: control.select("Direction", ["desc", "asc"], "desc", { group: "Display options" }),
    showEmpty: control.boolean("Show empty groups", false, { group: "Display options" }),
    properties: control.select(
      "Display properties",
      [
        { value: "default", label: "Default set" },
        { value: "all", label: "Every property" },
        { value: "none", label: "None" },
      ],
      "default",
      { group: "Display options" },
    ),
    count: control.quantity("Tasks", 85, [0, 1, 85, 600]),
    labels: control.quantity("Labels in the organization", 13, [0, 1, 13, 60]),
    titles: control.select("Titles", ["recorded", "long", "scripts"], "recorded", { group: "Content" }),
  },
  presets: [
    { label: "Board", values: { layout: "board" } },
    { label: "Space, board by agent", values: { scope: "space", layout: "board", groupBy: "agent" } },
    { label: "Group by label, empty groups shown", values: { groupBy: "label", showEmpty: true } },
    {
      label: "Long titles, narrow window",
      values: { titles: "long" },
      width: 760,
      note: "Below 768px of list the labels, space and review text hide; the title truncates.",
    },
    { label: "Selection bar, narrow window", values: { state: "selected" }, width: 760 },
  ],
  route: routeOf,
  storage: (ctx) => ({
    "tasks.display.v1": {
      layout: ctx.get("layout"),
      groupBy: ctx.get("groupBy"),
      orderBy: ctx.get("orderBy"),
      direction: ctx.get("direction"),
      showEmpty: ctx.on("showEmpty"),
      properties: ctx.is("properties", "none")
        ? []
        : ctx.is("properties", "all")
          ? ["status", "priority", "assignee", "space", "labels", "due", "created", "updated", "links"]
          : ["status", "priority", "assignee", "space", "labels", "due"],
    },
  }),
  api: (ctx) => {
    let changed = false
    let patches = 0
    const list = async (request: MockRequest) => {
      const space = request.query.get("spaceId")
      const body = await recorded<TaskPage>(space ? `${keys.tasks}&spaceId=${space}` : keys.tasks)
      const count = ctx.number("count")
      const replaced = titles[ctx.get<keyof typeof titles>("titles")]
      const items: TaskInfo[] = ctx.is("data", "empty")
        ? []
        : count === 85
          ? body.items
          : many(
              body.items.filter((task) => !task.parentId),
              count,
            )
      return paged(
        request,
        body,
        replaced ? items.map((task, index) => ({ ...task, title: replaced[index % replaced.length]! })) : items,
      )
    }
    return {
      "GET /labels": async () => {
        const body = await recorded<{ items: LabelSummary[]; total: number }>(keys.labels)
        const items = many(body.items, ctx.number("labels"))
        return { ...body, items, total: items.length }
      },
      ...(ctx.is("data", "views") ? { "GET /views": () => fail(500, "Views are unavailable right now.") } : {}),
      [`GET /spaces/${missingSpace}`]: () => fail("NotFoundError", "No such space."),
      "GET /tasks?search=webhook": ctx.is("state", "searching") ? pending : list,
      "GET /tasks": ctx.is("data", "loading")
        ? pending
        : ctx.is("data", "failed")
          ? () => fail(500, "Tasks are unavailable right now.")
          : ctx.is("data", "offline")
            ? offline
            : (request: MockRequest) =>
                changed && ctx.is("data", "refresh") ? fail(500, "Tasks are unavailable.") : list(request),
      "PATCH /tasks/:id": async () => {
        patches += 1
        changed = true
        return ctx.is("state", "bulkFailed") && patches % 2 === 0
          ? fail("ConflictError", "The task changed since you opened it.")
          : recorded(keys.task)
      },
      "POST /tasks/:id/assign": () => recorded(keys.task),
      "DELETE /tasks/:id": () => recorded(keys.task),
    }
  },
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle" && !ctx.is("data", "refresh")) return
    await ready(play, '[aria-label="Search tasks"]')
    if (ctx.is("data", "refresh")) {
      await play.click('[aria-label^="Status for"]')
      await chooseInMenu(play, "Done")
      await play.press("Escape")
      await play.find("output")
      return
    }
    if (state === "search" || state === "searching")
      return play.type("webhook", 'input[aria-label="Search tasks"]')
    if (state === "noMatch") return play.type("no task is called this", 'input[aria-label="Search tasks"]')
    if (state === "collapsed") return play.click('[aria-label^="Toggle "]')
    if (state === "display") return play.click('[aria-label="Display options"]')
    if (state === "filter") return play.click('[aria-label^="Filter tasks"]')
    if (state === "newTask") return play.click("text=New task")
    if (state === "selectAll") {
      await play.find('[aria-label^="Select "]')
      document.body.focus()
      return play.press("Control+a")
    }
    await selectRows(play, 3)
    if (state === "selected") return
    if (state === "archive") {
      const archive = [...document.querySelectorAll<HTMLElement>("[data-slot=selection-bar] button")].find(
        (button) => (button.textContent ?? "").trim() === "Archive",
      )
      if (!archive) throw new Error("play: no Archive button in the selection bar")
      return play.click(archive)
    }
    const menu = state === "bulkDone" || state === "bulkFailed" ? "Status" : barMenus[state as keyof typeof barMenus]
    const trigger = [...document.querySelectorAll<HTMLElement>("[data-slot=selection-bar] button")].find(
      (button) => (button.textContent ?? "").trim() === menu,
    )
    if (!trigger) throw new Error(`play: no ${menu} button in the selection bar`)
    await play.click(trigger)
    if (state !== "bulkDone" && state !== "bulkFailed") return
    await chooseInMenu(play, "Done")
    await holdToast(play)
  },
})
