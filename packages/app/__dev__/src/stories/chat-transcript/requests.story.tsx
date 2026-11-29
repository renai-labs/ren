import { Form } from "@ren/schema/form"
import { Permission } from "@ren/schema/permission"
import { Session } from "@ren/schema/session"
import { ChatRequests } from "../../../../src/features/session/requests.js"
import { pending } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { chats } from "./chat.js"

const root = Session.ID.make(chats.export.id)
const child = Session.ID.make("ses_01M8BE2E9PLANNER000000001")

const resources = [
  "git push origin eng-412-stream-csv-export",
  'gh pr create --title "Stream the CSV export" --base main',
  "curl -X POST https://api.intercom.io/conversations/218/reply",
  "rm -rf /home/user/workspace/tmp/export-*",
  "bun add csv-stringify@6.5.2",
  'psql $DATABASE_URL -c "select count(*) from tasks"',
  "docker compose up -d worker",
  "npm publish --access public",
]

const questions = [
  {
    key: "customer",
    description: "Which customer and company is this for?",
    options: [
      { value: "globex", label: "Globex (Business plan)", description: "Their admin wrote in on Intercom yesterday." },
      { value: "initech", label: "Initech (Team plan)" },
      { value: "umbrella", label: "Umbrella Corp (Enterprise)" },
    ],
  },
  {
    key: "symptom",
    description: "What happens when they export?",
    options: [
      { value: "slow", label: "Slow or times out" },
      { value: "empty", label: "The file is empty" },
      { value: "wrong", label: "Wrong or missing columns" },
    ],
  },
  {
    key: "known",
    description: "Is this a known bug, and is a fix planned?",
    options: [
      { value: "known", label: "Known bug, fix this week" },
      { value: "new", label: "New to us" },
    ],
  },
]

function permissionOf(ctx: Ctx): Permission.Request {
  const count = ctx.number("resources")
  return {
    id: Permission.RequestID.make("per_01M8BE3A7Q2W0X9Y8Z7A6B5C4D"),
    sessionID: ctx.is("source", "subagent") ? child : root,
    action: ctx.text("action"),
    resources: Array.from({ length: count }, (_unused, index) => resources[index % resources.length] ?? ""),
    ...(ctx.on("rules") ? { save: ["git push *", "gh pr create *"] } : {}),
    ...(ctx.text("message") ? { message: ctx.text("message") } : {}),
  }
}

function formOf(ctx: Ctx): Form.Info {
  const sessionID = ctx.is("source", "subagent") ? child : root
  if (ctx.is("request", "websearch"))
    return {
      id: Form.ID.make("frm_01M8BE3WEBSEARCH0000000001"),
      sessionID,
      title: "Web search",
      kind: "websearch.provider",
      fields: [{ key: "provider", type: "string", options: [{ value: "random", label: "Ren picks" }] }],
    }
  const count = ctx.is("request", "questions") ? ctx.number("questions") : 1
  const fields = Array.from({ length: Math.max(1, count) }, (_unused, index) => {
    const base = questions[index % questions.length]!
    const description = index === 0 ? ctx.text("question") : base.description
    if (ctx.is("request", "multiselect"))
      return {
        key: `${base.key}-${index}`,
        type: "multiselect" as const,
        description,
        options: base.options,
        required: true,
      }
    if (ctx.is("request", "open"))
      return { key: `${base.key}-${index}`, type: "string" as const, description, required: true }
    return {
      key: `${base.key}-${index}`,
      type: "string" as const,
      description,
      options: base.options,
      required: index === 0,
      ...(ctx.on("custom") ? {} : { custom: false }),
    }
  })
  const [first, ...rest] = fields
  return {
    id: Form.ID.make("frm_01M8BE3QUESTION00000000001"),
    sessionID,
    title: "Questions",
    kind: "question",
    fields: [first!, ...rest],
  }
}

export default story({
  title: "Chat requests",
  section: "Chat",
  description:
    "What Ren asks the person in the dock above the composer when it cannot go on alone: a permission to run something, one or more questions with choices, or consent to search the web. A subagent's request shows whose it is and opens it. The chat's live state passes the oldest open request; the answer goes back through the chat's brain.",
  source: ["packages/app/src/features/session/requests.tsx"],
  dropped:
    "Account: anyone in the chat may answer. Only one request shows at a time (a permission before a form), so there is no list. The questionnaire's own steps (previous, next, skip, validation) belong to its primitive story.",
  width: 720,
  controls: {
    request: control.select(
      "Request",
      [
        { value: "permission", label: "Permission" },
        { value: "question", label: "A question with choices" },
        { value: "questions", label: "Several questions" },
        { value: "multiselect", label: "Pick several" },
        { value: "open", label: "Free text only" },
        { value: "websearch", label: "Web search consent" },
      ],
      "permission",
    ),
    source: control.select(
      "Asked by",
      [
        { value: "chat", label: "This chat" },
        { value: "subagent", label: "A subagent (header with Open subagent)" },
      ],
      "chat",
    ),
    state: control.state(
      [
        { value: "waiting", label: "Waiting for an answer" },
        { value: "sending", label: "Answer sending (buttons disabled)" },
        { value: "failed", label: "Answer failed (a toast for 4 seconds, buttons live again)" },
      ],
      "waiting",
    ),
    expired: control.boolean("Question expired", false, {
      when: { request: ["question", "questions", "multiselect", "open"] },
    }),
    custom: control.boolean("Allows its own answer", true, { when: { request: ["question", "questions"] } }),
    rules: control.boolean("Always allow has rules (tooltip)", true, { when: { request: ["permission"] } }),
    resources: control.quantity("Commands in the request", 2, [0, 1, 2, 8], { when: { request: ["permission"] } }),
    questions: control.quantity("Questions", 3, [2, 3, 8], { when: { request: ["questions"] } }),
    action: control.text("Action", "push the branch and open a pull request", { when: { request: ["permission"] } }),
    message: control.text("Why it asks", "", {
      when: { request: ["permission"] },
      help: "Empty: Ren's default line about allowing once or every time.",
    }),
    question: control.text("First question", questions[0]?.description ?? "", {
      when: { request: ["question", "questions", "multiselect", "open"] },
    }),
    title: control.text("Subagent name", "Planner", { when: { source: ["subagent"] } }),
  },
  presets: [
    { label: "Subagent asks permission", values: { source: "subagent", title: "Reviewer" } },
    { label: "Expired question", values: { request: "question", expired: true } },
    { label: "Eight commands", values: { resources: 8 } },
    { label: "Long action, narrow", values: { action: text.sentences, message: text.paragraph }, width: 380 },
    { label: "Unbreakable command", values: { action: text.unbreakable, resources: 1 }, width: 380 },
    { label: "Long question, narrow", values: { request: "question", question: text.paragraph }, width: 380 },
    { label: "Right-to-left question", values: { request: "question", question: shape.rtl } },
    { label: "Long subagent name", values: { source: "subagent", title: text.sentences }, width: 380 },
  ],
  api: (ctx) => ({
    "POST /sessions/:id/chat": ctx.is("state", "sending") ? pending : { status: "stopped" },
    "GET /sessions/:id/messages": { items: [], cursor: {} },
  }),
  render: (ctx) => {
    const permission = ctx.is("request", "permission")
    return (
      <ChatRequests
        root={root}
        sessionID={root}
        permission={permission ? permissionOf(ctx) : undefined}
        permissionTitle={ctx.text("title")}
        form={permission ? undefined : formOf(ctx)}
        formTitle={ctx.text("title")}
        formExpired={ctx.on("expired")}
        onOpen={() => undefined}
      />
    )
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "waiting")) return
    if (ctx.is("request", "permission")) await play.click("text=Allow once")
    else if (ctx.is("request", "websearch")) await play.click("text=Enable")
    else await play.click('[aria-label="Dismiss"]')
    if (ctx.is("state", "failed")) await play.wait(400)
  },
})
