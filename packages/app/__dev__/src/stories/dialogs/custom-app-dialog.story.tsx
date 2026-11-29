import type { AppInfo, AppSkills, McpInspectionResult } from "@ren/client"
import { useState } from "react"
import { CustomAppDialog } from "../../../../src/components/custom-app-dialog.js"
import { after, fail, json, offline, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { holdToast, ids } from "./shared.js"

const appId = "app_01M8BCZZZZZZZZZZZZZZZZZZZZ"

const acme: AppInfo = {
  id: appId,
  slug: "acme-docs",
  organizationId: ids.organization,
  ownerSpaceId: ids.engineering,
  name: "Acme Docs",
  description: "Search and edit Acme's product documentation",
  icon: null,
  requiredCredentials: [],
  environment: { packages: { npm: ["@acme/cli"], apt: ["jq"] }, buildCommands: ["corepack enable"] },
  skills: {
    "release-notes": {
      type: "upstream",
      upstream: { url: "https://github.com/acme/skills", ref: "main", path: "release-notes" },
    },
  },
  mcps: {
    docs: {
      name: "Acme Docs",
      description: "Search and edit pages",
      transport: { type: "remote", url: "https://mcp.acme.dev/mcp" },
      auth: { type: "oauth", scopes: ["docs:read", "docs:write"], tokenEndpointAuth: "none" },
    },
    github: {
      name: "GitHub",
      description: "Repositories and pull requests",
      transport: { type: "managed", server: "github" },
      auth: { type: "none" },
    },
  },
  dependsOn: [],
  webhooks: {},
  revision: 3,
  createdAt: "2026-11-20T09:12:00.000Z",
  updatedAt: "2026-11-26T15:40:00.000Z",
  archivedAt: null,
} as AppInfo

const skills = {
  "release-notes": {
    type: "upstream",
    upstream: { url: "https://github.com/acme/skills", ref: "main", path: "release-notes" },
  },
} as AppSkills

const tools = [
  { name: "search_pages", description: "Full-text search across every space of the docs.", readOnly: true },
  { name: "get_page", description: "Read one page as markdown, with its metadata.", readOnly: true },
  { name: "list_spaces", description: "List the documentation spaces you can read.", readOnly: true },
  { name: "update_page", description: "Replace a page's markdown and publish it.", readOnly: false },
  { name: "create_page", description: "Create a draft page under a parent.", readOnly: false },
]

const server = { name: "acme-docs", title: "Acme Docs", version: "2.4.1" }

const inspections: Record<string, McpInspectionResult> = {
  oauth: {
    reachable: true,
    server,
    auth: { type: "oauth", scopes: ["docs:read"], client: "registration" },
    tools: null,
    readOnlyInferred: 0,
    source: null,
    problem: null,
  },
  orgOauth: {
    reachable: true,
    server,
    auth: { type: "oauth", scopes: [], client: "oauth-app" },
    tools: null,
    readOnlyInferred: 0,
    source: null,
    problem: null,
  },
  none: {
    reachable: true,
    server,
    auth: { type: "none" },
    tools,
    readOnlyInferred: 2,
    source: "tools-list",
    problem: null,
  },
  noTools: {
    reachable: true,
    server: null,
    auth: { type: "none" },
    tools: [],
    readOnlyInferred: 0,
    source: "tools-list",
    problem: null,
  },
  bearer: {
    reachable: true,
    server,
    auth: { type: "bearer" },
    tools: null,
    readOnlyInferred: 0,
    source: null,
    problem: null,
  },
  basic: {
    reachable: true,
    server,
    auth: { type: "basic" },
    tools: null,
    readOnlyInferred: 0,
    source: null,
    problem: null,
  },
  unreachable: {
    reachable: false,
    server: null,
    auth: { type: "unknown" },
    tools: null,
    readOnlyInferred: 0,
    source: null,
    problem: "connect ECONNREFUSED",
  },
}

const urls = { https: "https://mcp.acme.dev/mcp", http: "http://mcp.acme.dev/mcp" } as const

const local = "npx -y @acme/docs-mcp --read-only"

const states = [
  { value: "open", label: "Just opened (empty)" },
  { value: "url", label: "Server URL typed (checks the server)" },
  { value: "http", label: "An http:// URL (Use an https URL.)" },
  { value: "local", label: "A local command (Env and Secrets)" },
  { value: "localRows", label: "Local command, one env row and one secret" },
  { value: "two", label: "Two MCP servers" },
  { value: "authMenu", label: "Auth menu open" },
  { value: "bearer", label: "Auth: Bearer Token" },
  { value: "apiKey", label: "Auth: API Key" },
  { value: "apiKeyQuery", label: "Auth: API Key in the query" },
  { value: "more", label: "More open (OAuth scopes, client ID, endpoint)" },
  { value: "tools", label: "Tools dialog (View; the server lists 5 tools)" },
  { value: "github", label: "Skills: From GitHub popover" },
  { value: "githubInvalid", label: "Skills: From GitHub, invalid link" },
  { value: "skill", label: "Skills: one added from GitHub" },
  { value: "logo", label: "Logo popover" },
  { value: "slug", label: "Editing the slug" },
  { value: "named", label: "Name and description filled" },
  { value: "advanced", label: "Advanced open" },
  { value: "spaceMenu", label: "Add to: space menu open" },
  { value: "spec", label: "Spec tab (YAML)" },
  { value: "specInvalid", label: "Spec invalid, back to Form refused" },
  { value: "problems", label: "Create with nothing filled (problems)" },
  { value: "clash", label: "Name is the space's name (name error)" },
  { value: "creating", label: "Creating…" },
  { value: "conflict", label: "Create: slug taken (name error)" },
  { value: "failed", label: "Create: server error (footer alert)" },
  { value: "created", label: "Created (closes, opens the app)" },
  { value: "saving", label: "Edit: saving" },
  { value: "stale", label: "Edit: app changed meanwhile (Reload)" },
  { value: "saved", label: "Edit: saved (toast)" },
] as const

function Dialog(props: { edit: boolean }) {
  const [open, setOpen] = useState(true)
  if (!open) return null
  return props.edit ? (
    <CustomAppDialog appId={appId} onClose={() => setOpen(false)} />
  ) : (
    <CustomAppDialog spaceId={ids.engineering} onClose={() => setOpen(false)} />
  )
}

const source = '[aria-label="MCP server URL or command"]'

async function button(play: Play, label: string) {
  await play.find(`text=${label}`)
  const found = [...document.querySelectorAll<HTMLElement>("[data-dialog=custom-app] button")].find(
    (each) => (each.textContent ?? "").trim() === label,
  )
  if (!found) throw new Error(`play: no ${label} button in the dialog`)
  await play.click(found)
}

async function fill(ctx: Ctx, play: Play) {
  const name = await play.find("#app-name")
  await play.type(ctx.text("name"), name)
  await play.type(ctx.text("description"), "#app-description")
}

async function chooseAuth(play: Play, label: string) {
  await play.click(await play.find('[id$="-auth"]', 6000))
  await play.wait(200)
  await play.click(`text=${label}`)
}

export default story({
  title: "Custom app dialog",
  section: "Dialogs and sheets",
  description:
    "The dialog that creates or edits an organization's own app (CustomAppDialog), from Apps, an app's page, a space's Apps tab and the Add apps dialog: its form (CustomAppForm with McpSection, SkillsSection, IdentitySection, AdvancedSection and ProblemList) checks each MCP URL with POST /mcp/inspect, and the Spec tab edits the same app as YAML; it creates with POST /apps or saves with PATCH /apps/:id.",
  source: ["packages/app/src/components/custom-app-dialog.tsx", "packages/app/src/components/custom-app-form.tsx"],
  dropped:
    "Account: the dialog checks no role (the pages decide who may create or edit). Dropping a skill folder and Choose folder need real files from the OS, so the refused-folder alert is not reachable here. Signing in after Create opens a real popup, which the workbench host does not have.",
  overlay: true,
  width: 1024,
  height: 800,
  controls: {
    mode: control.select(
      "Mode",
      [
        { value: "create", label: "Create app" },
        { value: "edit", label: "Edit an app (two MCPs, one kept, a skill)" },
      ],
      "create",
    ),
    data: control.data(
      [
        { value: "loaded", label: "Loaded" },
        { value: "loading", label: "Edit: app still loading" },
        { value: "failed", label: "Edit: app failed to load (Retry)" },
        { value: "offline", label: "Edit: offline" },
      ],
      "loaded",
    ),
    server: control.feature(
      "The MCP server answers",
      [
        { value: "oauth", label: "Sign-in (OAuth) — Create and sign in" },
        { value: "orgOauth", label: "Sign-in with your org's OAuth app" },
        { value: "none", label: "No sign-in, 5 tools" },
        { value: "noTools", label: "No sign-in, no tools, no name" },
        { value: "bearer", label: "A token" },
        { value: "basic", label: "User and password (not supported)" },
        { value: "unreachable", label: "Couldn't reach" },
        { value: "failed", label: "The check failed" },
        { value: "checking", label: "Still checking" },
      ],
      "oauth",
    ),
    spaces: control.feature(
      "Your spaces",
      [
        { value: "some", label: "Several (Engineering picked)" },
        { value: "none", label: "None joined (Choose a space)" },
      ],
      "some",
    ),
    state: control.state([...states]),
    name: control.text("App name", "Acme Docs"),
    description: control.text("App description", "Search and edit Acme's product documentation"),
  },
  presets: [
    { label: "Edit, saved", values: { mode: "edit", state: "saved" } },
    { label: "Long name and description", values: { state: "named", name: text.sentences, description: text.paragraph } },
    {
      label: "Unbreakable name",
      values: { state: "named", name: text.unbreakable, description: text.url },
      note: "The slug drops letters with accents: “kapitänsmützen” becomes “kapit-nsm-tzen”.",
    },
    { label: "Right-to-left name", values: { state: "named", name: shape.rtl, description: shape.mixed } },
    { label: "Unreachable server", values: { state: "url", server: "unreachable" } },
    { label: "Phone width", values: { state: "url", server: "none" }, width: 390 },
  ],
  api: (ctx) => {
    const inspection = ctx.is("state", "tools") ? "none" : ctx.get("server")
    return {
      "POST /mcp/inspect": ctx.is("server", "checking")
        ? pending
        : ctx.is("server", "failed")
          ? () => fail(500, "The inspector is unavailable.")
          : () => after(300, inspections[inspection]),
      [`GET /apps/${appId}`]: ctx.is("data", "loading")
        ? pending
        : ctx.is("data", "failed")
          ? () => fail(500, "Apps are unavailable right now.")
          : ctx.is("data", "offline")
            ? offline
            : acme,
      [`GET /apps/${appId}/skills`]: ctx.is("data", "loading") ? pending : skills,
      "POST /apps": ctx.is("state", "creating")
        ? pending
        : ctx.is("state", "conflict")
          ? () => after(300, fail("ConflictError", "An app with this slug already exists."))
          : ctx.is("state", "failed")
            ? () => after(300, fail(500, "Couldn’t install the app’s packages: npm ERR! 404 @acme/cli"))
            : () => after(300, { ...acme, name: ctx.text("name") }),
      [`PATCH /apps/${appId}`]: ctx.is("state", "saving")
        ? pending
        : ctx.is("state", "stale")
          ? () => after(300, json({ _tag: "ConflictError", message: "The app changed. Reload before saving." }, 409))
          : () => after(300, { ...acme, revision: 4 }),
      "GET /app-profiles": { items: [], page: 1, pageSize: 100, total: 0 },
      [`GET /app-registry/${appId}`]: () => fail("NotFoundError", "Not in the catalog."),
      ...(ctx.is("spaces", "none")
        ? {
            "GET /spaces": async () => {
              const body = await recorded<{ items: Array<{ membershipId: string | null }> }>(
                "GET /spaces?page=1&pageSize=100",
              )
              const items = body.items.map((space) => ({ ...space, membershipId: null }))
              return { ...body, items }
            },
          }
        : {}),
    }
  },
  render: (ctx) => <Dialog edit={ctx.is("mode", "edit")} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "open" || !ctx.is("data", "loaded")) return
    if (ctx.is("mode", "edit")) {
      if (!["saving", "stale", "saved", "spec", "advanced", "more"].includes(state)) return
      await play.find("#app-name", 6000)
      if (state === "spec") return button(play, "Spec")
      if (state === "advanced") return button(play, "Advanced")
      if (state === "more") return button(play, "More")
      await button(play, "Save")
      if (state === "saved") await holdToast(play)
      return
    }
    const input = await play.find(source)
    if (state === "problems") return button(play, "Create app")
    if (["github", "githubInvalid", "skill"].includes(state)) {
      await button(play, "From GitHub")
      const link = await play.find("#skill-github")
      if (state === "github") return
      await play.type(
        state === "skill" ? "https://github.com/acme/skills/tree/main/release-notes" : "acme/skills",
        link,
      )
      return play.click("text=Add skill")
    }
    if (state === "logo") return play.click('[aria-label="Change logo"]')
    if (state === "slug") {
      await fill(ctx, play)
      return play.click('[aria-label^="Edit slug"]')
    }
    if (state === "named") return fill(ctx, play)
    if (state === "advanced") return button(play, "Advanced")
    if (state === "spaceMenu") return play.click("#app-owner")
    if (state === "clash") {
      await play.type("Engineering", "#app-name")
      return button(play, "Create app")
    }
    if (state === "spec" || state === "specInvalid") {
      await play.type(urls.https, input)
      await fill(ctx, play)
      await button(play, "Spec")
      if (state === "spec") return
      await play.type("name: [unclosed\nmcps: 12", await play.find('[aria-label="App spec"]'))
      return button(play, "Form")
    }
    if (state === "http") return play.type(urls.http, input)
    if (state === "local" || state === "localRows") {
      await play.type(local, input)
      if (state === "local") return
      await button(play, "Add variable")
      await play.type("LOG_LEVEL", await play.find('[aria-label="Env name"]'))
      await play.type("debug", '[aria-label="Env value"]')
      const secrets = [...document.querySelectorAll<HTMLElement>("[data-dialog=custom-app] button")].filter(
        (each) => (each.textContent ?? "").trim() === "Add secret",
      )
      if (secrets[0]) await play.click(secrets[0])
      return
    }
    await play.type(urls.https, input)
    if (state === "url") return play.wait(900)
    if (state === "two") {
      await button(play, "Add MCP server")
      const second = [...document.querySelectorAll<HTMLElement>(source)].at(-1)
      if (second) await play.type(local, second)
      return
    }
    if (state === "authMenu") return play.click(await play.find('[id$="-auth"]', 6000))
    if (state === "bearer") return chooseAuth(play, "Bearer Token")
    if (state === "apiKey" || state === "apiKeyQuery") {
      await chooseAuth(play, "API Key")
      if (state !== "apiKeyQuery") return
      await play.wait(300)
      await play.click(await play.find('[aria-label="Add the key to"] button:last-child'))
      return
    }
    if (state === "more") {
      await play.wait(900)
      await button(play, "More")
      await play.type("acme-ren-client", await play.find('[id$="-client"]'))
      return
    }
    if (state === "tools") {
      await play.wait(900)
      return button(play, "View")
    }
    await fill(ctx, play)
    await play.wait(900)
    if (state === "creating" || state === "conflict" || state === "failed" || state === "created") {
      const create = [...document.querySelectorAll<HTMLElement>("[data-dialog=custom-app] button[type=submit]")].at(0)
      if (!create) throw new Error("play: no submit button")
      await play.click(create)
      if (state !== "creating") await play.wait(600)
    }
  },
})
