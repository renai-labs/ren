import type { AgentInfo } from "@ren/client"
import { fail, pending, recorded } from "../../kit/mock/fetch.js"
import { control, story, type Ctx } from "../../kit/story.js"

const spaceId = "spc_01M8BC4QA84ZWS2AFJ95WW89GK"
const agentId = "agt_01M8BC9XYKQPYF2ZQ3J09PG9KD"
const source = "packages/app/src/features/agents/agent-page.tsx"
const url = `/spaces/${spaceId}/agents`
const routes = "packages/app/src/routes/_authed/_shell/spaces/$spaceId/agents/"
const modelLookup = () => recorded(`GET /sessions/ses_01M8BD3PYSGQ42B0NVHZTMYG23/models?spaceId=${spaceId}`)
const models = (ctx: Ctx) => ({
  "GET /sessions/:id/models": ctx.is("models", "loading")
    ? pending
    : ctx.is("models", "empty")
      ? { models: [], default: null }
      : modelLookup,
})
const modelControl = control.data(["offered", "loading", "empty"], "offered", { label: "Model choices" })
const textControls = {
  name: control.text("Agent name", "release-reviewer"),
  description: control.text("Description", "Reviews proposed releases and flags missing checks."),
  instructions: control.text("Instructions", "Read the release checklist. Summarize risks before proposing a change.", {
    multiline: true,
  }),
}
const submission = (ctx: Ctx) =>
  ctx.is("state", "saving", "archiving")
    ? pending
    : ctx.is("state", "name-conflict")
      ? fail("ConflictError", "An agent with that name already exists.")
      : ctx.is("state", "description-rejected")
        ? fail("InvalidRequestError", "A description is required.")
        : fail("UnavailableError", "The agent could not be saved.")

export const create = story({
  title: "New agent form",
  section: "Agents",
  source: [source, routes + "new.tsx"],
  description: "NewAgentPage: a custom agent or subagent, its instructions, model and step limit.",
  route: () => url + "/new",
  controls: {
    state: control.state([
      "empty",
      "filled",
      "missing-name",
      "reserved-name",
      "invalid-name",
      "missing-description",
      "invalid-steps",
      "saving",
      "name-conflict",
      "description-rejected",
      "server-error",
    ]),
    subagent: control.boolean("Subagent"),
    models: modelControl,
    ...textControls,
  },
  api: (ctx) => ({ ...models(ctx), "POST /agents": submission(ctx) }),
  play: async (ctx, play) => {
    if (ctx.is("state", "empty") && !ctx.on("subagent")) return
    if (ctx.on("subagent") || ctx.is("state", "missing-description")) await play.click('[aria-label="Subagent"]')
    if (ctx.is("state", "empty")) return
    await play.type(
      ctx.is("state", "invalid-name")
        ? "Review Agent"
        : ctx.is("state", "reserved-name")
          ? "ren"
          : ctx.is("state", "missing-name")
            ? ""
            : ctx.text("name"),
      "#agent-name",
    )
    if (!ctx.is("state", "missing-description")) await play.type(ctx.text("description"), "#agent-description")
    await play.type(ctx.text("instructions"), "#agent-instructions")
    if (ctx.is("state", "invalid-steps")) await play.type("1001", "#agent-steps")
    if (!ctx.is("state", "filled")) await play.click("text=Create agent")
  },
})

export const edit = story({
  title: "Agent editor",
  section: "Agents",
  source: [source, routes + "$agentId/index.tsx"],
  route: () => `${url}/${agentId}`,
  description:
    "AgentPage: editable and inherited agents, model selection, unsaved edits, save errors and archive confirmation.",
  controls: {
    state: control.state([
      "view",
      "dirty",
      "icon-picker",
      "actions",
      "archive-confirmation",
      "archiving",
      "archive-failed",
      "saving",
      "save-failed",
      "name-conflict",
      "description-rejected",
    ]),
    access: control.account(["editable", "shared-readonly", "built-in"]),
    data: control.data(["loaded", "loading", "not-found", "forbidden", "failed"]),
    models: modelControl,
    subagent: control.boolean("Subagent"),
    ...textControls,
  },
  api: (ctx) => ({
    ...models(ctx),
    "GET /agents": async () => {
      const page = await recorded<{ items: AgentInfo[] }>("GET /agents")
      return { ...page, items: page.items.filter((a) => a.id !== agentId) }
    },
    "GET /agents/:id": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "not-found")
        ? fail("NotFoundError")
        : ctx.is("data", "forbidden")
          ? fail("ForbiddenError")
          : ctx.is("data", "failed")
            ? fail(500)
            : async () => {
                const a = await recorded<AgentInfo>(`GET /agents/${agentId}`)
                return {
                  ...a,
                  name: ctx.text("name"),
                  description: ctx.text("description"),
                  isSubagent: ctx.on("subagent"),
                  canUpdate: ctx.is("access", "editable"),
                  ownerSpaceId: ctx.is("access", "built-in")
                    ? null
                    : ctx.is("access", "shared-readonly")
                      ? "spc_01M8BC4VS2E1BTKTDVAC5EYN72"
                      : spaceId,
                  settings: { ...a.settings, instructions: ctx.text("instructions") },
                }
              },
    "PATCH /agents/:id": submission(ctx),
    "DELETE /agents/:id": submission(ctx),
  }),
  play: async (ctx, play) => {
    if (!ctx.is("data", "loaded") || !ctx.is("access", "editable") || ctx.is("state", "view")) return
    if (ctx.is("state", "icon-picker")) return play.click('[aria-label="Change agent icon"]')
    if (ctx.is("state", "actions", "archive-confirmation", "archive-failed", "archiving")) {
      await play.click(`text=${ctx.text("name")} actions`)
      if (!ctx.is("state", "actions")) await play.click("text=Archive")
      if (ctx.is("state", "archiving", "archive-failed"))
        await play.click('[role="dialog"] [data-variant="destructive"]')
      return
    }
    await play.type(ctx.text("instructions") + "\nCheck for unresolved review comments.", "#agent-instructions")
    if (!ctx.is("state", "dirty")) await play.click("text=Save agent")
  },
})

export const list = story({
  title: "Space agent list",
  section: "Agents",
  source: ["packages/app/src/features/agents/agents-view.tsx", routes + "index.tsx"],
  route: () => url,
  description: "AgentsView shows agents this space owns or shares. Built-in agents are excluded from this list.",
  controls: {
    data: control.data(["loaded", "empty", "loading", "failed"]),
    state: control.state(["view", "no-match", "actions", "archive-confirmation"]),
    access: control.account(["editable", "shared-readonly"]),
    count: control.quantity("Agents", 4, [1, 4, 24]),
    description: control.text("Description", "Reviews proposed releases."),
  },
  api: (ctx) => ({
    ...models(ctx),
    [`GET /agents?spaceId=${spaceId}`]: ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? fail(500)
        : async () => {
            const a = await recorded<AgentInfo>(`GET /agents/${agentId}`)
            const items = Array.from({ length: ctx.is("data", "empty") ? 0 : ctx.number("count") }, (_, i) => ({
              ...a,
              id: i ? agentId.slice(0, -3) + String(i).padStart(3, "0") : agentId,
              name: i ? `reviewer-${i + 1}` : "reviewer",
              description: ctx.text("description"),
              canUpdate: ctx.is("access", "editable"),
              isSubagent: i % 2 === 1,
            }))
            return { items, page: 1, pageSize: 100, total: items.length }
          },
  }),
  play: async (ctx, play) => {
    if (!ctx.is("data", "loaded")) return
    if (ctx.is("state", "no-match")) return play.type("zz-no-agent", 'input[aria-label="Search agents"]')
    if (ctx.is("state", "actions", "archive-confirmation") && ctx.number("count") > 0) {
      await play.click("text=reviewer actions")
      if (ctx.is("state", "archive-confirmation") && ctx.is("access", "editable")) await play.click("text=Archive")
    }
  },
})
