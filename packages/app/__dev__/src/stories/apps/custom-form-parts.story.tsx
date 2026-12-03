import type { McpInspectionResult } from "@ren/client"
import { useQueries } from "@tanstack/react-query"
import { useState, type ReactNode } from "react"
import {
  AdvancedSection,
  CustomAppForm,
  IdentitySection,
  McpSection,
  ProblemList,
  SkillsSection,
  type FormContext,
  type Inspection,
} from "../../../../src/components/custom-app-form.js"
import { AppDraft } from "../../../../src/lib/app-draft.js"
import { McpInspect } from "../../../../src/lib/mcp-inspect.js"
import { RouterContext } from "../../../../src/lib/router-context.js"
import { after, fail, pending } from "../../kit/mock/fetch.js"
import { text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const appId = "app_01M8BCZZZZZZZZZZZZZZZZZZZZ"

const server = { name: "acme-docs", title: "Acme Docs", version: "2.4.1" }

const tools = [
  { name: "search_pages", description: "Full-text search across every space of the docs.", readOnly: true },
  { name: "get_page", description: "Read one page as markdown, with its metadata.", readOnly: true },
  { name: "list_spaces", description: "List the documentation spaces you can read.", readOnly: true },
  { name: "update_page", description: "Replace a page's markdown and publish it.", readOnly: false },
  { name: "create_page", description: "Create a draft page under a parent.", readOnly: false },
]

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
  none: {
    reachable: true,
    server,
    auth: { type: "none" },
    tools,
    readOnlyInferred: 3,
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
  apiKey: {
    reachable: true,
    server,
    auth: { type: "unknown" },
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

const acme: AppDraft.Source = {
  name: "Acme Docs",
  description: "Search and edit Acme's product documentation",
  mcps: {
    docs: {
      name: "Acme Docs",
      description: "Search and edit pages",
      transport: { type: "remote", url: "https://mcp.acme.dev/mcp" },
      auth: { type: "oauth", scopes: ["docs:read", "docs:write"], tokenEndpointAuth: "none" },
    },
  },
  skills: {
    "release-notes": {
      type: "upstream",
      upstream: { url: "https://github.com/acme/skills", ref: "main", path: "release-notes" },
    },
  },
  environment: { packages: { npm: ["@acme/cli"], apt: ["jq"] }, buildCommands: ["corepack enable"] },
  requiredCredentials: [],
  dependsOn: [],
  webhooks: {},
}

const none: AppDraft.Source = {
  ...acme,
  mcps: {
    docs: {
      name: "Acme Docs",
      description: "Search and edit pages",
      transport: { type: "remote", url: "https://mcp.acme.dev/mcp" },
      auth: { type: "none" },
    },
  },
}

const bearer: AppDraft.Source = {
  ...acme,
  mcps: {
    docs: {
      name: "Acme Docs",
      description: "Search and edit pages",
      transport: { type: "remote", url: "https://mcp.acme.dev/mcp" },
      auth: { type: "bearer", credential: "bearerToken" },
      requiredCredentials: [{ kind: "secret", name: "bearerToken" }],
    },
  },
}

const apiKey: AppDraft.Source = {
  ...acme,
  mcps: {
    docs: {
      name: "Acme Docs",
      description: "Search and edit pages",
      transport: { type: "remote", url: "https://mcp.acme.dev/mcp" },
      auth: { type: "header", name: "X-API-Key", credential: "apiKey" },
      requiredCredentials: [{ kind: "secret", name: "apiKey" }],
    },
  },
}

const apiKeyQuery: AppDraft.Source = {
  ...acme,
  mcps: {
    docs: {
      name: "Acme Docs",
      description: "Search and edit pages",
      transport: { type: "remote", url: "https://mcp.acme.dev/mcp" },
      auth: { type: "query", name: "api_key", credential: "apiKey" },
      requiredCredentials: [{ kind: "secret", name: "apiKey" }],
    },
  },
}

const oauthMore: AppDraft.Source = {
  ...acme,
  mcps: {
    docs: {
      name: "Acme Docs",
      description: "Search and edit pages",
      transport: { type: "remote", url: "https://mcp.acme.dev/mcp" },
      auth: {
        type: "oauth",
        scopes: ["docs:read", "docs:write"],
        tokenEndpointAuth: "client_secret_basic",
        client: { clientId: "acme-ren-client" },
      },
    },
  },
}

const local: AppDraft.Source = {
  ...acme,
  mcps: {
    docs: {
      name: "Acme Docs",
      description: "Search and edit pages",
      transport: { type: "local", command: ["npx", "-y", "@acme/docs-mcp", "--read-only"] },
      auth: { type: "none" },
    },
  },
}

const localRows: AppDraft.Source = {
  ...acme,
  mcps: {
    docs: {
      name: "Acme Docs",
      description: "Search and edit pages",
      transport: {
        type: "local",
        command: ["npx", "-y", "@acme/docs-mcp", "--read-only"],
        env: { LOG_LEVEL: "debug" },
      },
      auth: { type: "none" },
      requiredCredentials: [{ kind: "env", name: "GITHUB_TOKEN" }],
    },
  },
}

const two: AppDraft.Source = {
  ...acme,
  mcps: {
    docs: {
      name: "Acme Docs",
      description: "Search and edit pages",
      transport: { type: "remote", url: "https://mcp.acme.dev/mcp" },
      auth: { type: "oauth", scopes: ["docs:read"], tokenEndpointAuth: "none" },
    },
    local: {
      name: "Local docs",
      description: "Search the docs on this machine",
      transport: { type: "local", command: ["npx", "-y", "@acme/docs-mcp", "--read-only"] },
      auth: { type: "none" },
    },
  },
}

const kept: AppDraft.Source = {
  ...acme,
  mcps: {
    github: {
      name: "GitHub",
      description: "Repositories and pull requests",
      transport: { type: "managed", server: "github" },
      auth: { type: "none" },
    },
  },
}

const skillsEmpty: AppDraft.Source = {
  name: "Release notes",
  description: "Draft release notes from merged pull requests",
  mcps: {},
  skills: {},
  requiredCredentials: [],
  dependsOn: [],
  webhooks: {},
}

const skillsUpstream: AppDraft.Source = {
  ...skillsEmpty,
  skills: {
    "release-notes": {
      type: "upstream",
      upstream: { url: "https://github.com/acme/skills", ref: "main", path: "release-notes" },
    },
  },
}

const skillsContent: AppDraft.Source = {
  ...skillsEmpty,
  skills: {
    changelog: {
      type: "content",
      description: "Draft a changelog entry from merged pull requests",
      instructions: "# Changelog\n\nRead the merged pull requests and write the entry.",
      files: {},
    },
  },
}

const skillsMany: AppDraft.Source = {
  ...skillsEmpty,
  skills: {
    "release-notes": {
      type: "upstream",
      upstream: { url: "https://github.com/acme/skills", ref: "main", path: "release-notes" },
    },
    changelog: {
      type: "content",
      description: "Draft a changelog entry from merged pull requests",
      instructions: "# Changelog\n\nRead the merged pull requests and write the entry.",
      files: {},
    },
  },
}

const identitySource: AppDraft.Source = {
  name: "Acme Docs",
  description: "Search and edit Acme's product documentation",
  mcps: {},
  skills: {},
  requiredCredentials: [],
  dependsOn: [],
  webhooks: {},
}

const advancedSource: AppDraft.Source = {
  name: "Acme Docs",
  description: "Search and edit Acme's product documentation",
  mcps: {
    docs: {
      name: "Acme Docs",
      description: "Search and edit pages",
      transport: {
        type: "local",
        command: ["npx", "-y", "@acme/docs-mcp", "--read-only"],
        env: { LOG_LEVEL: "debug" },
      },
      auth: { type: "none" },
      timeouts: { startup: 5000, catalog: 10000, execution: 30000 },
      requiredCredentials: [{ kind: "env", name: "GITHUB_TOKEN" }],
    },
  },
  skills: {},
  environment: {
    packages: { npm: ["@acme/cli"], apt: ["jq"], pip: ["requests"], go: ["golang.org/x/tools/gopls@latest"] },
    buildCommands: ["corepack enable", "npm run build"],
  },
  requiredCredentials: [{ kind: "env", name: "ACME_API_KEY" }],
  dependsOn: [],
  webhooks: {
    "pull-request": {
      name: "Pull request",
      description: "Starts a session when a pull request opens.",
      message: "Review pull request {{body.pull_request.html_url}}.",
      secret: "ren",
      setup: "Add the webhook URL to the repository settings.",
    },
    "issue-comment": {
      name: "Issue comment",
      description: "Starts a session when someone comments on an issue.",
      message: "Answer the comment {{body.comment.html_url}}.",
      secret: "provider",
      setup: "Paste the signing secret from the provider.",
    },
  },
}

const advancedProblem: AppDraft.Source = {
  ...advancedSource,
  environment: {
    packages: {},
    buildCommands: Array.from({ length: 51 }, (_unused, index) => `echo ${index + 1}`),
  },
}

const basicDraft = () => {
  const draft = AppDraft.fromSource(acme)
  return {
    ...draft,
    mcps: draft.mcps.map((mcp) => ({ ...mcp, auth: { ...mcp.auth, choice: undefined } })),
  }
}

const inspectionOf = (state: string) => {
  if (state === "none" || state === "tools") return inspections.none
  if (state === "bearer") return inspections.bearer
  if (state === "apiKey" || state === "apiKeyQuery") return inspections.apiKey
  if (state === "problems") return inspections.basic
  if (state === "unreachable") return inspections.unreachable
  return inspections.oauth
}

const mcpStates = [
  { value: "oauth", label: "OAuth sign-in (reachable)" },
  { value: "none", label: "No auth, 5 tools" },
  { value: "bearer", label: "Bearer token" },
  { value: "apiKey", label: "API key in a header" },
  { value: "apiKeyQuery", label: "API key in the query" },
  { value: "unreachable", label: "Couldn't reach" },
  { value: "failed", label: "The check failed" },
  { value: "checking", label: "Still checking" },
  { value: "local", label: "Local command" },
  { value: "localRows", label: "Local command with env and a secret" },
  { value: "two", label: "Two MCP servers" },
  { value: "kept", label: "Kept MCP (managed)" },
  { value: "more", label: "More open (OAuth scopes, client ID, endpoint)" },
  { value: "authMenu", label: "Auth menu open" },
  { value: "tools", label: "Tools dialog (5 tools)" },
  { value: "problems", label: "Basic auth problem" },
] as const

const skillsStates = [
  { value: "empty", label: "No skills" },
  { value: "upstream", label: "One skill from GitHub" },
  { value: "content", label: "One skill written in the app" },
  { value: "many", label: "Two skills" },
  { value: "github", label: "From GitHub popover open" },
  { value: "githubInvalid", label: "From GitHub, invalid link" },
  { value: "added", label: "A skill added from GitHub" },
  { value: "dragging", label: "Dragging a folder" },
  { value: "folderAdded", label: "Local skill added" },
  { value: "missingManifest", label: "Folder without SKILL.md" },
  { value: "invalidManifest", label: "Manifest without frontmatter" },
] as const

const identityStates = [
  { value: "empty", label: "Empty" },
  { value: "filled", label: "Name and description filled" },
  { value: "long", label: "Long name and description" },
  { value: "nameError", label: "Name is the space's name" },
  { value: "slugError", label: "Invalid slug" },
  { value: "descriptionError", label: "Empty description" },
  { value: "logo", label: "Logo popover open" },
  { value: "slugEditing", label: "Editing the slug" },
  { value: "editing", label: "Editing an app (slug edit hidden)" },
] as const

const advancedStates = [
  { value: "closed", label: "Closed" },
  { value: "open", label: "Open" },
  { value: "filled", label: "Open with packages, secrets, timeouts and webhooks" },
  { value: "problem", label: "Open because a problem needs attention" },
] as const

const problemStates = [
  { value: "empty", label: "No problems (renders nothing)" },
  { value: "one", label: "One problem" },
  { value: "many", label: "Several problems" },
] as const

function mcpDraft(ctx: Ctx): AppDraft.Draft {
  const state = ctx.get("state")
  if (state === "none" || state === "tools") return AppDraft.fromSource(none)
  if (state === "bearer") return AppDraft.fromSource(bearer)
  if (state === "apiKey") return AppDraft.fromSource(apiKey)
  if (state === "apiKeyQuery") return AppDraft.fromSource(apiKeyQuery)
  if (state === "local") return AppDraft.fromSource(local)
  if (state === "localRows") return AppDraft.fromSource(localRows)
  if (state === "two") return AppDraft.fromSource(two)
  if (state === "kept") return AppDraft.fromSource(kept)
  if (state === "more") return AppDraft.fromSource(oauthMore)
  if (state === "problems") return basicDraft()
  return AppDraft.fromSource(acme)
}

function skillsDraft(ctx: Ctx): AppDraft.Draft {
  const state = ctx.get("state")
  if (state === "content") return AppDraft.fromSource(skillsContent)
  if (state === "many") return AppDraft.fromSource(skillsMany)
  if (state === "empty" || state === "github" || state === "githubInvalid" || state === "added")
    return AppDraft.fromSource(skillsEmpty)
  return AppDraft.fromSource(skillsUpstream)
}

function identityDraft(ctx: Ctx): AppDraft.Draft {
  const state = ctx.get("state")
  if (state === "empty") return AppDraft.empty()
  const base = AppDraft.fromSource(identitySource)
  if (state === "long") return { ...base, name: text.sentences, description: text.paragraph }
  if (state === "slugError") return { ...base, slug: "Acme Docs!" }
  if (state === "descriptionError") return { ...base, description: "" }
  return base
}

function advancedDraft(ctx: Ctx): AppDraft.Draft {
  return AppDraft.fromSource(ctx.is("state", "problem") ? advancedProblem : advancedSource)
}

function problemDraft(): AppDraft.Draft {
  const draft = basicDraft()
  return {
    ...draft,
    slug: "Acme Docs!",
    description: "",
    buildCommands: Array.from({ length: 51 }, (_unused, index) => `echo ${index + 1}`).join("\n"),
  }
}

function problemList(ctx: Ctx): ReadonlyArray<string> {
  const state = ctx.get("state")
  if (state === "empty") return []
  if (state === "one") return ["mcps.docs.auth: Pick how Ren signs in to this server."]
  return AppDraft.problemsOf(problemDraft(), () => inspections.basic).map(AppDraft.label)
}

function useInspections(draft: AppDraft.Draft) {
  const { client } = RouterContext.useRouterContext()
  const urls = [
    ...new Set(
      draft.mcps.flatMap((mcp) => {
        const url = mcp.kept ? undefined : McpInspect.urlOf(mcp.source)
        return url?.protocol === "https:" ? [url.href] : []
      }),
    ),
  ]
  const queries = useQueries({ queries: urls.map((url) => McpInspect.options(client, url)) })
  const queryOf = (url: string) => queries[urls.indexOf(url)]
  return {
    inspected: (url: string) => queryOf(url)?.data,
    inspection: (url: string): Inspection | undefined => {
      const query = queryOf(url)
      if (!query) return urls.includes(url) ? { status: "checking" } : undefined
      if (query.data) return { status: "done", result: query.data }
      return query.isError ? { status: "failed" } : { status: "checking" }
    },
  }
}

function Form(props: {
  initial: AppDraft.Draft
  editing?: boolean
  attempted?: boolean
  nameError?: string
  children: ReactNode
}) {
  const [draft, setDraft] = useState(props.initial)
  const inspections = useInspections(draft)
  const resolved = AppDraft.resolve(draft, inspections.inspected)
  const problems = props.attempted ? AppDraft.problemsOf(draft, inspections.inspected) : []
  const context: FormContext = {
    state: {
      draft,
      resolved,
      editing: props.editing ?? false,
      appId: props.editing ? appId : undefined,
      problems,
      nameError: props.nameError,
    },
    actions: {
      change: (update) => setDraft(update),
      toSpec: () => undefined,
    },
    meta: { inspection: inspections.inspection },
  }
  return (
    <CustomAppForm value={context}>
      <div className="w-full p-5">{props.children}</div>
    </CustomAppForm>
  )
}

const mcp = story({
  title: "Custom app form · MCP server",
  section: "Apps",
  description:
    "The MCP server part of the custom app form (McpSection): its URL or local command, the auth picker and fields, the tools line, and the More disclosure. It checks each https URL with POST /mcp/inspect.",
  source: ["packages/app/src/components/custom-app-form.tsx"],
  dropped: "Edit in Spec switches the dialog to its Spec tab, which this part story does not include.",
  width: 720,
  controls: {
    state: control.state(mcpStates),
    editing: control.boolean("Editing an app", false),
  },
  api: (ctx) => ({
    "POST /mcp/inspect": ctx.is("state", "checking")
      ? pending
      : ctx.is("state", "failed")
        ? () => fail(500, "The inspector is unavailable.")
        : () => after(250, inspectionOf(ctx.get("state"))),
  }),
  render: (ctx) => (
    <Form initial={mcpDraft(ctx)} editing={ctx.on("editing")} attempted={ctx.is("state", "problems")}>
      <McpSection />
    </Form>
  ),
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "more") return play.click("text=More")
    if (state === "authMenu") {
      await play.click(await play.find('[id$="-auth"]', 6000))
      return play.wait(200)
    }
    if (state === "tools") {
      await play.find("text=View", 6000)
      return play.click("text=View")
    }
  },
})

export const skills = story({
  title: "Custom app form · Skills",
  section: "Apps",
  description:
    "The skills part of the custom app form (SkillsSection): the drop zone, Choose folder, From GitHub, and the list of added skills.",
  source: ["packages/app/src/components/custom-app-form.tsx"],
  dropped: "The native file picker is not part of the app. Folder previews use files in memory.",
  width: 720,
  controls: {
    state: control.state(skillsStates),
  },
  render: (ctx) => (
    <Form initial={skillsDraft(ctx)}>
      <SkillsSection />
    </Form>
  ),
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (ctx.is("state", "dragging", "folderAdded", "missingManifest", "invalidManifest")) {
      const name = state === "missingManifest" ? "README.md" : "SKILL.md"
      const body =
        state === "folderAdded"
          ? "---\nname: release-check\ndescription: Check the release notes before publication.\n---\nReview the changelog."
          : "# Release notes"
      const file = new File([body], name, { type: "text/markdown" })
      Object.defineProperty(file, "webkitRelativePath", { value: `release-check/${name}` })
      const transfer = new DataTransfer()
      transfer.items.add(file)
      const input = await play.find("input[webkitdirectory]")
      if (state === "dragging") {
        window.dispatchEvent(new DragEvent("dragenter", { dataTransfer: transfer }))
        return
      }
      if (!(input instanceof HTMLInputElement)) throw new Error("Expected the skill folder input")
      input.files = transfer.files
      input.dispatchEvent(new Event("change", { bubbles: true }))
      return
    }
    if (state === "github") return play.click("text=From GitHub")
    if (state === "githubInvalid") {
      await play.click("text=From GitHub")
      await play.type("acme/skills", "#skill-github")
      return play.click("text=Add skill")
    }
    if (state === "added") {
      await play.click("text=From GitHub")
      await play.type("https://github.com/acme/skills/tree/main/release-notes", "#skill-github")
      return play.click("text=Add skill")
    }
  },
})

export const identity = story({
  title: "Custom app form · Identity",
  section: "Apps",
  description:
    "The identity part of the custom app form (IdentitySection): the logo, name, slug line and description, with their errors.",
  source: ["packages/app/src/components/custom-app-form.tsx"],
  width: 720,
  controls: {
    state: control.state(identityStates),
  },
  render: (ctx) => (
    <Form
      initial={identityDraft(ctx)}
      editing={ctx.is("state", "editing")}
      attempted={ctx.is("state", "slugError", "descriptionError")}
      nameError={ctx.is("state", "nameError") ? "“Engineering” is the name of the space it’s added to." : undefined}
    >
      <IdentitySection />
    </Form>
  ),
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "logo") return play.click('[aria-label="Change logo"]')
    if (state === "slugEditing") return play.click('[aria-label^="Edit slug"]')
  },
})

export const advanced = story({
  title: "Custom app form · Advanced",
  section: "Apps",
  description:
    "The advanced part of the custom app form (AdvancedSection): packages, build commands, secrets, MCP timeouts and webhooks.",
  source: ["packages/app/src/components/custom-app-form.tsx"],
  dropped: "Edit in Spec switches the dialog to its Spec tab, which this part story does not include.",
  width: 720,
  controls: {
    state: control.state(advancedStates),
  },
  render: (ctx) => (
    <Form initial={advancedDraft(ctx)} attempted={ctx.is("state", "problem")}>
      <AdvancedSection />
    </Form>
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "open", "filled")) return play.click("text=Advanced")
  },
})

export const problems = story({
  title: "Custom app form · Problems",
  section: "Apps",
  description:
    "The problem list of the custom app form (ProblemList): the FieldError that shows the problems the form or the spec found.",
  source: ["packages/app/src/components/custom-app-form.tsx"],
  width: 720,
  controls: {
    state: control.state(problemStates),
  },
  render: (ctx) => (
    <div className="w-full p-5">
      <ProblemList problems={problemList(ctx)} />
    </div>
  ),
})

export default mcp
