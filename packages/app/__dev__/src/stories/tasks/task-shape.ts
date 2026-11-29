import type { LabelSummary, TaskInfo, TaskLinkInfo } from "@ren/client"
import type { Play } from "../../kit/play.js"
import { shape, text } from "../../kit/samples.js"
import { control, type Ctx } from "../../kit/story.js"

export const ids = {
  me: "usr_01M8A7MYNSJVW4BMJ39W6H0WHC",
  marcus: "usr_01M8BC6D9B9ADDCGV5BT4SNFPN",
  former: "usr_01M8ZZZZZZZZZZZZZZZZZZZZZZ",
  organization: "org_01M8A7MYPCES7RAD7Z00PF2VBV",
  engineering: "spc_01M8BC4QA84ZWS2AFJ95WW89GK",
  general: "spc_01M8A7MYPNFBJFSVFP6BQCXJH8",
  factory: "spc_01M8BC4VV9MZM69ZWNH3W3VKWC",
  reviewer: "agt_01M8BC9XYKQPYF2ZQ3J09PG9KD",
  planner: "agt_01M8BC9TRTS917NKGKRRB4NGA5",
  task: "tsk_01M8BCE9P8B2MGYB8YW39R1WY6",
  subtask: "tsk_01M8BCEFRD42ES8ZBB5P81K388",
  plain: "tsk_01M8BCEG38VS2M4BE0C92ZKC2Q",
  chat: "ses_01M8BEHYK7K898QET03YXT23GB",
  otherChat: "ses_01M8BD3PYSGQ42B0NVHZTMYG23",
} as const

export const keys = {
  task: `GET /tasks/${ids.task}`,
  labels: "GET /labels?page=1&pageSize=100",
  tasks: "GET /tasks?includeDone=true&page=1&pageSize=100",
} as const

export interface LabelPage {
  items: LabelSummary[]
}

export const dates = {
  none: null,
  upcoming: "2026-12-08T18:00:00.000Z",
  today: "2026-11-28T18:00:00.000Z",
  overdue: "2026-11-24T18:00:00.000Z",
} as const

const linkSamples: ReadonlyArray<Omit<TaskLinkInfo, "id">> = [
  { kind: "github_pr", url: "https://github.com/renai-labs/ren/pull/1184" },
  { kind: "linear_issue", url: "https://linear.app/ren/issue/ENG-412/brain-reconnect-loop" },
  { kind: "github_issue", url: "https://github.com/renai-labs/ren/issues/1171" },
  { kind: "slack_thread", url: "https://example.slack.com/archives/C04ENGINEER/p1732787400123456" },
  { kind: "url", url: "https://docs.example.com/runbooks/brain-reconnect" },
  { kind: "github_pr", url: "https://github.com/renai-labs/ren/pull/1201" },
]

export const linksOf = (count: number): TaskLinkInfo[] =>
  Array.from({ length: count }, (_unused, index) => {
    const sample = linkSamples[index % linkSamples.length]!
    const round = Math.floor(index / linkSamples.length)
    return {
      id: `tlk_01M8BCE9PGZX6RZZVSP77R8${String(index).padStart(3, "0")}`,
      kind: sample.kind,
      url: round === 0 ? sample.url : `${sample.url}?copy=${round}`,
    }
  })

const labelNames = {
  recorded: undefined,
  long: [text.typical, text.unbreakable, text.identifier],
  scripts: [shape.rtl, shape.cjk, shape.emoji, shape.diacritics],
} as const

export const labelsOf = (all: ReadonlyArray<LabelSummary>, count: number, names: string): LabelSummary[] => {
  const usable = all.filter((label) => !label.isSystem)
  const replaced = labelNames[names as keyof typeof labelNames]
  return Array.from({ length: count }, (_unused, index) => {
    const label = usable[index % usable.length]!
    const name = replaced ? replaced[index % replaced.length]! : label.name
    return index < usable.length && !replaced
      ? label
      : {
          ...label,
          id: `${label.id.slice(0, -3)}${String(index).padStart(3, "0")}`,
          name: `${name}${index >= 3 ? ` ${index}` : ""}`,
        }
  })
}

export const taskControls = {
  status: control.select(
    "Status",
    [
      "backlog",
      "todo",
      { value: "in_progress", label: "In progress" },
      "done",
      { value: "dismissed", label: "Dismissed" },
    ],
    "in_progress",
    { group: "Task" },
  ),
  priority: control.select("Priority", ["high", "medium", "low", { value: "none", label: "No priority" }], "high", {
    group: "Task",
  }),
  agent: control.select(
    "Agent",
    [
      { value: "reviewer", label: "Reviewer agent" },
      { value: "none", label: "No agent" },
      { value: "gone", label: "Agent deleted (id no longer listed)" },
    ],
    "reviewer",
    { group: "Task" },
  ),
  owner: control.select(
    "Assignee",
    [
      { value: "member", label: "A member" },
      { value: "me", label: "Me" },
      { value: "none", label: "No assignee" },
      { value: "former", label: "Former member (not in the organization)" },
    ],
    "member",
    { group: "Task" },
  ),
  due: control.select(
    "Due date",
    [
      { value: "upcoming", label: "Upcoming" },
      { value: "today", label: "Today" },
      { value: "overdue", label: "Overdue" },
      { value: "none", label: "None" },
    ],
    "upcoming",
    { group: "Task" },
  ),
  review: control.boolean("Needs review", false, { group: "Task" }),
  subtasks: control.select(
    "Sub-tasks",
    [
      { value: "none", label: "None" },
      { value: "some", label: "2 of 4 done" },
      { value: "all", label: "All 4 done" },
      { value: "many", label: "37 of 120 done" },
    ],
    "some",
    { group: "Task" },
  ),
  labels: control.quantity("Labels", 2, [0, 1, 2, 3, 6, 12]),
  labelNames: control.select("Label names", ["recorded", "long", "scripts"], "recorded", { group: "Content" }),
  links: control.quantity("Links", 2, [0, 1, 2, 5, 32]),
  title: control.text("Title", "Brain reconnect loop after laptop sleep drops the first message"),
}

const subtaskCounts = {
  none: null,
  some: { total: 4, done: 2 },
  all: { total: 4, done: 4 },
  many: { total: 120, done: 37 },
}

export function shapeTask(base: TaskInfo, ctx: Ctx, labels: ReadonlyArray<LabelSummary>): TaskInfo {
  const agent = ctx.get("agent")
  const owner = ctx.get("owner")
  const priority = ctx.get("priority")
  return {
    ...base,
    title: ctx.text("title"),
    status: ctx.get<TaskInfo["status"]>("status"),
    priority: priority === "none" ? null : (priority as TaskInfo["priority"]),
    agentId: agent === "none" ? null : agent === "gone" ? "agt_01M8ZZZZZZZZZZZZZZZZZZZZZZ" : ids.reviewer,
    ownerId: owner === "none" ? null : owner === "me" ? ids.me : owner === "former" ? ids.former : ids.marcus,
    dueAt: dates[ctx.get<keyof typeof dates>("due")],
    humanReview: ctx.on("review"),
    humanReviewReason: ctx.on("review")
      ? "Changing the signature header name breaks the two customers who verify signatures today. Approve the migration plan in the PR before merge."
      : null,
    subtasks: subtaskCounts[ctx.get<keyof typeof subtaskCounts>("subtasks")],
    labels: labelsOf(labels, ctx.number("labels"), ctx.get("labelNames")),
    links: linksOf(ctx.number("links")),
  }
}

export async function holdToast(play: Play) {
  const toast = await play.find("[data-sonner-toast]", 6000)
  await play.hover(toast)
}

export async function chooseInMenu(play: Play, label: string) {
  await play.find("[role=menu]")
  await play.wait(400)
  const item = [
    ...document.querySelectorAll<HTMLElement>(
      "[role=menu] [role=menuitem], [role=menu] [role=menuitemradio], [role=menu] [role=menuitemcheckbox]",
    ),
  ].find((each) => (each.textContent ?? "").trim() === label)
  if (!item) throw new Error(`play: no “${label}” in the open menu`)
  await play.click(item)
}

export async function ready(play: Play, selector: string) {
  await play.find(selector, 10_000)
}
