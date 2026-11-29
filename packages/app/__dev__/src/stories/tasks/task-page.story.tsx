import type { LabelSummary, TaskInfo, TaskPage as TaskList } from "@ren/client"
import { fail, offline, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import { many, paged, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { chooseInMenu, holdToast, ids, keys, ready, shapeTask, taskControls, type LabelPage } from "./task-shape.js"

const parent = { id: ids.subtask, identifier: "EXAMPLE-22", title: "Cut brain cold start from 48 s to under 20 s" }
const subtaskList = `GET /tasks?includeDone=true&page=1&pageSize=100&parentId=${ids.task}`

const routeOf = (ctx: Ctx) => {
  const base = ctx.is("scope", "space") ? `/spaces/${ids.engineering}/tasks/${ids.task}` : `/tasks/${ids.task}`
  return ctx.is("state", "sheet") ? `${base}?session=${JSON.stringify(ids.chat)}` : base
}

async function taskOf(ctx: Ctx): Promise<TaskInfo> {
  const base = await recorded<TaskInfo>(keys.task)
  const labels = (await recorded<LabelPage>(keys.labels)).items as LabelSummary[]
  const shaped = shapeTask(base, ctx, labels)
  const session = ctx.get("session")
  const reviewing = ctx.is("state", "changes", "changesMissing")
  return {
    ...shaped,
    ...(reviewing && {
      humanReview: true,
      humanReviewReason: "Changing the signature header name breaks the two customers who verify signatures today.",
    }),
    canUpdate: ctx.is("account", "editor"),
    description: ctx.is("description", "empty")
      ? null
      : ctx.is("description", "long")
        ? text.paragraph
        : base.description,
    parentId: ctx.on("isSubtask") ? parent.id : null,
    parent: ctx.on("isSubtask") ? parent : null,
    subtasks: ctx.on("isSubtask") || ctx.is("state", "parent", "parentNoMatch") ? null : shaped.subtasks,
    session: session === "none" ? null : { id: ids.chat, state: session as "working" | "idle" | "failed" },
    createdBy: { ...base.createdBy, sessionId: ctx.is("createdIn", "none") ? null : ids.otherChat },
  }
}

const opener = {
  start: '[aria-label^="Start a session for"]',
  actions: '[aria-label^="Actions for"]',
  status: '[aria-label^="Status: "]',
  priority: '[aria-label^="Priority: "]',
  agent: '[aria-label^="Agent: "]',
  person: '[aria-label^="Assignee: "]',
  due: '[aria-label^="Due date"], [aria-label="Set due date"]',
  labels: '[data-slot=task-aside] [aria-label="Add label"]',
  space: '[aria-label^="Space: "]',
  parent: '[aria-label^="Parent: "], [aria-label="Set parent"]',
  addLink: "text=Add link",
  changes: "text=Request changes",
} as const

const fromActions = async (play: Play, item: string) => {
  await play.click(opener.actions)
  await chooseInMenu(play, item)
}

export default story({
  title: "Task page",
  section: "Tasks",
  description:
    "One task at /tasks/:taskId (or inside a space): breadcrumb, Start and actions menus, the editable title and description, a review banner, sub-tasks, activity, and the side column of properties, links, labels, space, parent and the chat that created it. The task, its sub-tasks, activity and pull requests each load on their own and refresh every 5 seconds; a session opens in a sheet.",
  source: [
    "packages/app/src/routes/_authed/_shell/tasks/$taskId/index.tsx",
    "packages/app/src/routes/_authed/_shell/tasks/$taskId/index.lazy.tsx",
    "packages/app/src/routes/_authed/_shell/spaces/$spaceId/tasks/$taskId/index.tsx",
    "packages/app/src/routes/_authed/_shell/spaces/$spaceId/tasks/$taskId/index.lazy.tsx",
    "packages/app/src/features/tasks/task-page.tsx",
  ],
  dropped:
    "Account by role: the page reads only the task's canUpdate, which the server sets per person, so the Account control is that flag. The activity section's own states are the Task activity story; the description editor's, Task description. Start success opens the session sheet, shown as its own state.",
  controls: {
    scope: control.select(
      "Scope",
      [
        { value: "all", label: "From all tasks (/tasks/…)" },
        { value: "space", label: "Inside a space (/spaces/…/tasks/…)" },
      ],
      "all",
    ),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Loading" },
      { value: "notFound", label: "Not found", throws: true },
      { value: "failed", label: "Failed to load", throws: true },
      { value: "offline", label: "Offline", throws: true },
      { value: "subtasksLoading", label: "Sub-tasks still loading" },
      { value: "subtasksFailed", label: "Sub-tasks failed (inline retry)" },
    ]),
    account: control.account([
      { value: "editor", label: "Can change the task" },
      { value: "reader", label: "Cannot change the task (read-only)" },
    ]),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "start", label: "Start menu open" },
      { value: "startFailed", label: "Start failed (toast)" },
      { value: "actions", label: "Actions menu open" },
      { value: "review", label: "Request review dialog" },
      { value: "reviewMissing", label: "Request review, submitted empty" },
      { value: "archive", label: "Archive confirmation" },
      { value: "archiveFailed", label: "Archive failed (toast)" },
      { value: "status", label: "Status menu" },
      { value: "priority", label: "Priority menu" },
      { value: "agent", label: "Agent picker" },
      { value: "person", label: "Assignee picker" },
      { value: "due", label: "Due date picker" },
      { value: "labels", label: "Label picker" },
      { value: "space", label: "Space picker" },
      { value: "parent", label: "Parent picker (task without sub-tasks)" },
      { value: "parentNoMatch", label: "Parent picker, search matches nothing" },
      { value: "addLink", label: "Add link popover" },
      { value: "changes", label: "Review banner: Request changes open (turns Needs review on)" },
      { value: "changesMissing", label: "Request changes, sent empty" },
      { value: "addSubtask", label: "Adding a sub-task" },
      { value: "collapsed", label: "Sub-tasks collapsed (dark only)" },
      { value: "title", label: "Editing the title" },
      { value: "saveFailed", label: "A change failed to save (toast)" },
      { value: "sheet", label: "Session sheet open" },
    ]),
    isSubtask: control.boolean("Is a sub-task (parent line, breadcrumb)", false, { group: "Task" }),
    session: control.select(
      "Agent session",
      [
        { value: "none", label: "Never started" },
        { value: "idle", label: "Last run finished" },
        { value: "working", label: "Working" },
        { value: "failed", label: "Last run failed" },
      ],
      "none",
      { group: "Task" },
    ),
    createdIn: control.select(
      "Created in a chat",
      [
        { value: "none", label: "No (created on the page)" },
        { value: "chat", label: "Yes (chat title shown)" },
        { value: "loading", label: "Yes, chat still loading" },
        { value: "gone", label: "Yes, chat unavailable" },
      ],
      "none",
      { group: "Task" },
    ),
    description: control.select(
      "Description",
      [
        { value: "recorded", label: "Recorded (markdown)" },
        { value: "empty", label: "Empty" },
        { value: "long", label: "One long paragraph" },
      ],
      "recorded",
      { group: "Task" },
    ),
    feature: control.feature("Clipboard", [
      { value: "available", label: "Host can copy (Copy ID shown)" },
      { value: "missing", label: "Host cannot copy" },
    ]),
    ...taskControls,
  },
  presets: [
    { label: "Needs review", values: { review: true, session: "idle" } },
    { label: "Read-only, needs review", values: { review: true, account: "reader", session: "working" } },
    { label: "Sub-task", values: { isSubtask: true } },
    {
      label: "Bare task",
      values: {
        labels: 0,
        links: 0,
        subtasks: "none",
        due: "none",
        agent: "none",
        owner: "none",
        priority: "none",
        description: "empty",
      },
    },
    {
      label: "Long title and names",
      values: { title: text.sentences, labelNames: "long", labels: 6, createdIn: "chat" },
    },
    { label: "Unbreakable title", values: { title: text.unbreakable, isSubtask: true }, width: 900 },
    { label: "Narrow window", values: { review: true }, width: 720 },
  ],
  route: routeOf,
  platform: (ctx) => (ctx.is("feature", "missing") ? { writeClipboardText: undefined } : {}),
  api: (ctx) => ({
    [`GET /tasks/${ids.task}`]: ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "notFound")
        ? () => fail("NotFoundError", "No such task.")
        : ctx.is("data", "failed")
          ? () => fail(500, "Tasks are unavailable right now.")
          : ctx.is("data", "offline")
            ? offline
            : () => taskOf(ctx),
    "GET /tasks?parentId=none": async (request: MockRequest) =>
      request.query.get("search")
        ? { items: [], page: 1, pageSize: 100, total: 0 }
        : recorded(`GET /tasks?page=1&pageSize=100&parentId=none&spaceId=${ids.engineering}`),
    "GET /tasks": ctx.is("data", "subtasksLoading")
      ? pending
      : ctx.is("data", "subtasksFailed")
        ? () => fail(500, "Sub-tasks are unavailable right now.")
        : async (request: MockRequest) => {
            const body = await recorded<TaskList>(subtaskList)
            const wanted = ctx.get("subtasks")
            const none = wanted === "none" || ctx.on("isSubtask") || ctx.is("state", "parent", "parentNoMatch")
            const items = none ? [] : wanted === "many" ? many(body.items, 120) : body.items
            return paged(request, body, items)
          },
    "GET /sessions/:id": ctx.is("createdIn", "loading")
      ? pending
      : ctx.is("createdIn", "gone")
        ? () => fail("NotFoundError", "No such chat.")
        : async (request: MockRequest) => recorded(`GET /sessions/${request.params["id"] ?? ids.otherChat}`),
    "PATCH /tasks/:id": ctx.is("state", "saveFailed")
      ? () => fail("ConflictError", "The task changed since you opened it.")
      : () => taskOf(ctx),
    "POST /tasks/:id/assign": () => taskOf(ctx),
    "POST /tasks/:id/review": () => taskOf(ctx),
    "POST /tasks/:id/start": () => fail("ConflictError", "The agent is already working on this task."),
    "DELETE /tasks/:id": () => fail("ConflictError", "An agent is still working on this task."),
  }),
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle" || state === "sheet") return
    await ready(play, "[data-slot=task-aside]")
    if (state === "start") return play.click(opener.start)
    if (state === "startFailed") {
      await play.click(opener.start)
      await chooseInMenu(play, "Start new session")
      return holdToast(play)
    }
    if (state === "actions") return play.click(opener.actions)
    if (state === "review" || state === "reviewMissing") {
      await fromActions(play, "Request review")
      if (state === "review") return
      await play.find("[role=dialog] textarea")
      await play.wait(400)
      await play.click('[role=dialog] button[type="submit"]')
      return
    }
    if (state === "archive" || state === "archiveFailed") {
      await fromActions(play, "Archive task")
      if (state === "archive") return
      await play.click("[data-dialog=confirm] [data-slot=dialog-footer] button:last-of-type")
      return holdToast(play)
    }
    if (state === "parentNoMatch") {
      await play.click(opener.parent)
      await play.find("[data-slot=command-input]")
      return play.type("zzzz", "[data-slot=command-input]")
    }
    if (state === "changesMissing") {
      await play.click(opener.changes)
      await play.wait(300)
      return play.click('[data-slot=popover-content] button[type="submit"]')
    }
    if (state === "addSubtask")
      return play.click(ctx.theme === "dark" ? '[aria-label="Add sub-task"]' : "text=Add sub-task")
    if (state === "collapsed") return play.click('[data-toggle="subtasks"]')
    if (state === "title") {
      const title = await play.find("[data-task-title]")
      await play.focus(title)
      return play.type(`${ctx.text("title")} (draft)`, title)
    }
    if (state === "saveFailed") {
      await play.click(opener.status)
      await chooseInMenu(play, ctx.is("status", "done") ? "Todo" : "Done")
      await play.press("Escape")
      return holdToast(play)
    }
    await play.click(opener[state as keyof typeof opener])
  },
})
