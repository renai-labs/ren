import type { SessionInfo, TaskActivityInfo, TaskInfo } from "@ren/client"
import { TaskActivity } from "../../../../src/features/tasks/task-activity.js"
import { useRecorded } from "../../kit/data.js"
import { after, fail, offline, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { people, shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { holdToast, ids, keys } from "./task-shape.js"

type Item = TaskActivityInfo
type EventData = Extract<Item, { type: "event" }>["event"]["data"]
type Actor = Extract<Item, { type: "event" }>["event"]["actor"]

const priya = "usr_01M8BC64GW3R9WMDT9BRAX7X2Z"
const daniel = "usr_01M8BC6DH9K9V16N2AVT6TNRRV"
const organization = `GET /auth/organization/get-full-organization?organizationId=${ids.organization}`
const activityKey = `GET /task-activities?page=1&pageSize=100&taskId=${ids.task}`

const person = (userId: string): Actor => ({ userId, agentId: null, sessionId: null })
const agent: Actor = { userId: ids.marcus, agentId: ids.reviewer, sessionId: ids.chat }
const system: Actor = { userId: null, agentId: null, sessionId: null }

const at = (minutes: number) => new Date(Date.parse("2026-11-26T08:00:00.000Z") + minutes * 60_000).toISOString()

const event = (index: number, actor: Actor, data: EventData): Item => {
  const id = `tev_01M8BCE9PK6Y8B1P8WHS1V${String(index).padStart(4, "0")}`
  return { id, type: "event", event: { id, taskId: ids.task, data, actor, createdAt: at(index * 37) } }
}

const comment = (index: number, author: Actor, body: string, createdAt = at(index * 37)): Item => {
  const id = `tcm_01M8BCF36YTBXDEZ776Z5R${String(index).padStart(4, "0")}`
  return {
    id,
    type: "comment",
    comment: {
      id,
      taskId: ids.task,
      body,
      author,
      editedAt: null,
      canUpdate: false,
      createdAt,
      updatedAt: createdAt,
      archivedAt: null,
    },
  }
}

const assignment = {
  fromAgentId: null,
  toAgentId: null,
  fromOwnerId: ids.marcus,
  toOwnerId: ids.marcus,
  fromSpaceId: ids.engineering,
  toSpaceId: ids.engineering,
  note: null,
}

const everyKind = (body: string): Item[] => [
  event(1, person(ids.marcus), { _tag: "created" }),
  event(2, person(ids.marcus), { ...assignment, _tag: "assigned", toAgentId: ids.reviewer }),
  event(3, person(ids.marcus), { _tag: "started", agentId: ids.reviewer, sessionId: ids.chat, mode: "new" }),
  event(4, agent, { _tag: "status", from: "todo", to: "in_progress" }),
  event(5, agent, { _tag: "field", field: "description", from: "Repro steps", to: "Repro steps and fix" }),
  event(6, person(ids.marcus), { _tag: "label", from: [], to: ["bug", "infra"] }),
  event(7, agent, { _tag: "link", added: ["https://github.com/renai-labs/ren/pull/1184"], removed: [] }),
  event(8, agent, {
    _tag: "review_requested",
    reason:
      "The heartbeat changes the socket protocol. Check that **older desktop builds** still connect before this merges.",
  }),
  comment(9, person(priya), body),
  event(10, person(ids.marcus), {
    _tag: "reviewed",
    decision: "changes_requested",
    comment: "Keep the 2 s timeout as a named constant and add the fake-socket test.",
  }),
  event(11, person(ids.marcus), { _tag: "reviewed", decision: "approved", comment: null }),
  event(12, person(ids.marcus), {
    ...assignment,
    _tag: "assigned",
    fromAgentId: ids.reviewer,
    toAgentId: ids.planner,
    note: "Planner, split the rollout into a flag and a cleanup task.",
  }),
  event(13, person(ids.marcus), { ...assignment, _tag: "assigned", toSpaceId: ids.factory }),
  event(14, person(ids.marcus), { ...assignment, _tag: "assigned", toOwnerId: null }),
  event(15, person(ids.marcus), { _tag: "parent", from: null, to: "tsk_01M8BCEG38VS2M4BE0C92ZKC2Q" }),
  event(16, person(ids.marcus), { _tag: "parent", from: "tsk_01M8BCEG38VS2M4BE0C92ZKC2Q", to: null }),
  event(17, system, {
    _tag: "status",
    from: "in_progress",
    to: "done",
    automation: {
      provider: "github",
      cause: "pull_request_merged",
      url: "https://github.com/renai-labs/ren/pull/1184",
    },
  }),
  event(18, agent, {
    _tag: "finished",
    agentId: ids.reviewer,
    note: "Merged #1184. The heartbeat ships behind `chat.heartbeat`.",
  }),
  event(19, person(daniel), { _tag: "archived" }),
]

const longNames = [people[5].name, text.unbreakable, shape.rtl, shape.cjk, text.sentences]

export default story({
  title: "Task activity",
  section: "Tasks",
  description:
    "The Activity section under a task's description: grouped events (status, assignment, labels, links, reviews, parent, archive), a card per agent session with its live state and a Stop button, comment cards, and the comment composer. Activity is its own request, refreshed every 5 seconds; names come from the member, agent and space lists.",
  source: ["packages/app/src/features/tasks/task-activity.tsx"],
  dropped:
    "Fresh comments (under 10 s old) only animate in, which a still state cannot show. Comment editing: the API returns canUpdate on comments but this section never reads it.",
  width: 736,
  controls: {
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Loading" },
      { value: "failed", label: "Failed (inline message and retry)" },
      { value: "offline", label: "Offline" },
      { value: "empty", label: "Empty (no events or comments)" },
    ]),
    timeline: control.select(
      "Timeline",
      [
        { value: "recorded", label: "Recorded: created, labels, link, 6 comments" },
        { value: "every", label: "Every event kind, with a session" },
      ],
      "every",
    ),
    session: control.data(
      [
        { value: "idle", label: "Finished" },
        { value: "busy", label: "Working (Stop shown)" },
        { value: "loading", label: "Loading" },
        { value: "missing", label: "Not found (no title)" },
      ],
      "idle",
      {
        label: "Session card",
        help: "The card for each “started” event (Every event kind).",
        when: { timeline: ["every"] },
      },
    ),
    account: control.account([
      { value: "editor", label: "Can change the task (composer shown)" },
      { value: "reader", label: "Cannot change the task (no composer)" },
    ]),
    feature: control.feature("Uploads", [
      { value: "available", label: "Host can upload (attach button)" },
      { value: "missing", label: "Host cannot upload" },
    ]),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "typed", label: "Comment typed (send enabled)" },
      { value: "posting", label: "Comment posting" },
      { value: "failed", label: "Comment failed (toast)" },
      {
        value: "stopping",
        label: "Stop pressed, stop failed (toast)",
        note: "The chat runtime has no backend here, so stop fails at once; the spinner it shows while stopping cannot be held.",
      },
    ]),
    comments: control.quantity("Extra comments", 0, [0, 1, 12, 60]),
    body: control.text("Comment", "Reproduced on my M3 in about 1 of 3 tries. It's worse on hotel Wi-Fi.", {
      multiline: true,
    }),
    names: control.select("Names", ["typical", "long"], "typical", { group: "Content" }),
  },
  presets: [
    { label: "Long comment", values: { body: text.paragraph, comments: 1 } },
    {
      label: "Unbreakable comment and long names",
      values: { body: `${text.unbreakable} ${text.url}`, names: "long" },
    },
    { label: "Working session, narrow", values: { session: "busy" }, width: 400 },
  ],
  at: "/tasks",
  platform: (ctx) => (ctx.is("feature", "missing") ? { upload: undefined } : {}),
  api: (ctx) => ({
    "GET /task-activities": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? () => fail(500, "Activity is unavailable right now.")
        : ctx.is("data", "offline")
          ? offline
          : async (request: MockRequest) => {
              if (ctx.is("data", "empty")) return { items: [], page: 1, pageSize: 100, total: 0 }
              const base = ctx.is("timeline", "recorded")
                ? (await recorded<{ items: Item[] }>(activityKey)).items.map((item) =>
                    item.type === "comment" && item.id === "tcm_01M8BCF36YTBXDEZ776Z5RTVF4"
                      ? { ...item, comment: { ...item.comment, body: ctx.text("body") } }
                      : item,
                  )
                : everyKind(ctx.text("body"))
              const extra = Array.from({ length: ctx.number("comments") }, (_unused, index) =>
                comment(100 + index, person(index % 2 ? priya : daniel), ctx.text("body"), at(800 + index * 3)),
              )
              const items = [...base, ...extra]
              return { items, page: Number(request.query.get("page") ?? 1), pageSize: 100, total: items.length }
            },
    "GET /sessions/:id": ctx.is("session", "loading")
      ? pending
      : ctx.is("session", "missing")
        ? () => fail("NotFoundError", "No such session.")
        : async () => {
            const session = await recorded<SessionInfo>(`GET /sessions/${ids.chat}`)
            return {
              ...session,
              title: "Heartbeat on wake: queue sends until the pong",
              agentId: ids.reviewer,
              status: ctx.is("session", "busy") || ctx.is("state", "stopping") ? "busy" : "idle",
            }
          },
    "POST /task-comments": ctx.is("state", "posting")
      ? pending
      : ctx.is("state", "failed")
        ? () => fail("InvalidRequestError", "Comments are limited to 20,000 characters.")
        : () => {
            const posted = comment(200, person(ids.me), "Confirmed on Windows 11 too; the fix holds after 3 sleeps.")
            return after(300, posted.type === "comment" ? posted.comment : {})
          },
    ...(ctx.is("names", "long")
      ? {
          [organization]: async () => {
            const body = await recorded<{ members: Array<{ user: { name: string } }> }>(organization)
            return {
              ...body,
              members: body.members.map((member, index) => ({
                ...member,
                user: { ...member.user, name: longNames[index % longNames.length]! },
              })),
            }
          },
        }
      : {}),
  }),
  render: (ctx) => <Activity ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle") return
    if (state === "stopping") {
      if (!ctx.is("timeline", "every") || !ctx.is("data", "loaded")) return
      await play.wait(300)
      await play.click('[aria-label^="Stop "]')
      return holdToast(play)
    }
    if (ctx.is("account", "reader")) return
    const editor = await play.find('[aria-label="Comment"]')
    await play.focus(editor)
    await play.type("Confirmed on Windows 11 too; the fix holds after 3 sleeps.")
    if (state === "typed") return
    await play.click('[aria-label="Post comment"]')
    if (state === "failed") await holdToast(play)
  },
})

function Activity(props: { ctx: Ctx }) {
  const base = useRecorded<TaskInfo>(keys.task)
  return (
    <TaskActivity task={{ ...base, canUpdate: props.ctx.is("account", "editor") }} onOpenSession={() => undefined} />
  )
}
