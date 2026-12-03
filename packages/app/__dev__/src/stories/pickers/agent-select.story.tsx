import type { AgentInfo, AgentPage, SessionModelChoices } from "@ren/client"
import { InputGroup, InputGroupAddon, InputGroupTextarea } from "@ren/ui/input-group"
import { useState } from "react"
import { AgentPicker, AgentSelect } from "../../../../src/components/agent-select.js"
import { fail, offline, pending, recorded } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const space = "spc_01M8BC4VV9MZM69ZWNH3W3VKWC"
const planner = "agt_01M8BC9TRTS917NKGKRRB4NGA5"
const deleted = "agt_01M8ZZZZZZZZZZZZZZZZZZZZZZ"
const agentsKey = "GET /agents?isSubagent=false&page=1&pageSize=100"
const modelsKey = `GET /sessions/ses_01M8BEHYK7K898QET03YXT23GB/models?spaceId=${space}`

const names = {
  recorded: undefined,
  long: [text.sentences, text.unbreakable, text.identifier, text.typical],
  scripts: [shape.rtl, shape.cjk, shape.emoji, shape.diacritics, shape.mixed],
} as const

const ownModels = [
  { endpointId: "ren", modelId: "openai/gpt-6-sol", variant: "high" },
  { endpointId: "ren", modelId: "anthropic/claude-opus-5-5" },
  { endpointId: "ren", modelId: "google/gemini-3.1-pro-preview" },
  { endpointId: "ren", modelId: "moonshotai/kimi-k3" },
] as const

function agentsOf(base: ReadonlyArray<AgentInfo>, ctx: Ctx): AgentInfo[] {
  const custom = base.filter((agent) => agent.organizationId !== null)
  const replaced = names[ctx.get<keyof typeof names>("names")]
  const description = ctx.text("description")
  const count = ctx.number("count")
  const own = ctx.is("models", "own")
  const agents = Array.from({ length: count }, (_unused, index) => {
    const agent = custom[index % custom.length]!
    const copy =
      index < custom.length ? agent : { ...agent, id: `${agent.id.slice(0, -3)}${String(index).padStart(3, "0")}` }
    return {
      ...copy,
      name: replaced
        ? `${replaced[index % replaced.length]!}${index >= replaced.length ? ` ${index + 1}` : ""}`
        : index < custom.length
          ? agent.name
          : `${agent.name}-${index + 1}`,
      description: index === 0 ? description || null : copy.description,
      settings: own ? { ...copy.settings, model: ownModels[index % ownModels.length]! } : copy.settings,
    }
  })
  const builtIn = base.filter((agent) => agent.organizationId === null)
  return [...builtIn, ...agents]
}

function Select(props: { value: string }) {
  const [value, setValue] = useState(props.value)
  return <AgentSelect spaceId={space} value={value} onChange={setValue} className="w-56" />
}

function Picker(props: { value: string }) {
  const [value, setValue] = useState(props.value)
  return (
    <InputGroup layout="editor">
      <InputGroupTextarea
        aria-label="Instructions"
        defaultValue="Every weekday at 9:00, triage new issues in the support inbox and label them by product area."
        className="min-h-24"
      />
      <InputGroupAddon align="block-end">
        <AgentPicker spaceId={space} value={value} onChange={setValue} />
      </InputGroupAddon>
    </InputGroup>
  )
}

export default story({
  title: "Agent select and picker",
  section: "Pickers",
  description:
    "Which agent runs a webhook or an automation: the plain select on a webhook's page (AgentSelect) and the composer-style menu under an automation's instructions (AgentPicker), which shows each agent's model. Both list the space's custom agents after Space default; the agents come from GET /agents and the models from GET /sessions/:id/models.",
  source: ["packages/app/src/components/agent-select.tsx"],
  dropped:
    "Account: any member who may edit the webhook or automation sees the same list. A failed agents request has no message of its own: the list just holds Space default (both components read it with useQuery, not Suspense).",
  width: 640,
  controls: {
    kind: control.select(
      "Component",
      [
        { value: "select", label: "Webhook page (AgentSelect)" },
        { value: "picker", label: "Automation instructions (AgentPicker)" },
      ],
      "picker",
    ),
    value: control.select(
      "Chosen",
      [
        { value: "default", label: "Space default" },
        { value: "planner", label: "A custom agent" },
        {
          value: "deleted",
          label: "An agent that no longer exists",
          note: "The webhook select shows the raw agent id; the picker silently falls back to Space default.",
        },
      ],
      "default",
    ),
    state: control.state([
      { value: "closed", label: "Closed" },
      { value: "open", label: "Open" },
      { value: "search", label: "Open, searching “gpt” (picker: matches model names)" },
      { value: "noMatch", label: "Open, search matches nothing (picker only)" },
    ]),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      {
        value: "loading",
        label: "Agents still loading (only Space default)",
        note: "With a custom agent chosen, the webhook select shows the raw agent id until the list arrives.",
      },
      { value: "failed", label: "Agents failed to load (only Space default)" },
      { value: "offline", label: "Offline (only Space default)" },
      { value: "modelsLoading", label: "Models still loading (picker: no model names)" },
      { value: "modelsFailed", label: "Models failed (picker: no model names)" },
    ]),
    models: control.select(
      "Agent models",
      [
        { value: "default", label: "Every agent on the space's default model" },
        { value: "own", label: "Agents set their own model" },
      ],
      "default",
      { group: "Content", when: { kind: ["picker"] } },
    ),
    count: control.quantity("Custom agents", 4, [0, 1, 4, 40]),
    names: control.select("Agent names", ["recorded", "long", "scripts"], "recorded", { group: "Content" }),
    description: control.text("First agent's description", "Plans the work before anyone builds it.", {
      when: { kind: ["picker"] },
    }),
  },
  presets: [
    { label: "Webhook page", values: { kind: "select", state: "open" } },
    { label: "Picker, agents with their own models", values: { models: "own", value: "planner", state: "open" } },
    {
      label: "Long names, picker open",
      values: { names: "long", description: text.sentences, state: "open", value: "planner" },
    },
    {
      label: "Long names, select open",
      values: { kind: "select", names: "long", value: "planner", state: "open" },
      note: "The select's trigger and options cut a long name off with no ellipsis (the Select primitive does not truncate).",
    },
  ],
  api: (ctx) => {
    const agents = ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? () => fail("UnavailableError", "The server is restarting.")
        : ctx.is("data", "offline")
          ? offline
          : async () => {
              const body = await recorded<AgentPage>(agentsKey)
              const items = agentsOf(body.items, ctx)
              return { ...body, items, total: items.length }
            }
    return {
      "GET /agents": agents,
      "GET /sessions/:id/models": ctx.is("data", "modelsLoading")
        ? pending
        : ctx.is("data", "modelsFailed")
          ? () => fail(500, "Models are unavailable.")
          : ctx.is("data", "offline")
            ? offline
            : () => recorded<SessionModelChoices>(modelsKey),
    }
  },
  render: (ctx) => {
    const chosen = ctx.get("value")
    const value = chosen === "planner" ? planner : chosen === "deleted" ? deleted : "default"
    return ctx.is("kind", "select") ? <Select key={value} value={value} /> : <Picker key={value} value={value} />
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    if (ctx.is("kind", "select")) {
      await play.click("[data-slot=select-trigger]")
      await play.find("[data-slot=select-content]")
      return
    }
    await play.wait(300)
    await play.click("[data-slot=dropdown-menu-trigger]")
    const input = await play.find("[data-slot=menu-search] input")
    if (ctx.is("state", "search")) await play.type("gpt", input)
    if (ctx.is("state", "noMatch")) await play.type("zzzz", input)
  },
})
