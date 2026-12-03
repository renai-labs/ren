import type { AppListingTool, AppProfileInfo } from "@ren/client"
import { IconPlus, IconUserPlus } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { useState } from "react"
import {
  AccountList,
  AppFacts,
  AppGrid,
  AppListingSample,
  AppRow,
  AppRowSample,
  AppSection,
  AppSections,
  AppSheet,
  SpacePills,
  ToolGroup,
} from "../../../../src/components/app-list.js"
import { AppGridSample, CatalogAppRow, CatalogList } from "../../../../src/features/apps/catalog.js"
import { pending } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import {
  customId,
  detailHandlers,
  ids,
  inspected,
  profiles,
  special,
  useAccounts,
  useCatalogApp,
  type Status,
} from "./shared.js"

const icons = {
  recorded: "https://cdn.useren.ai/app-icon/87f155132afe82ae.png",
  none: null,
  broken: "https://cdn.useren.ai/app-icon/does-not-exist.png",
} as const

const sampleNames = [
  ["GitHub", "Work with GitHub issues, PRs and repositories"],
  ["Linear", "Manage issues, projects & team workflows in Linear"],
  ["Notion", "Search and update your Notion workspace"],
  ["Sentry", "Search, query, and debug errors intelligently"],
  ["Figma", "Read, create and edit Figma designs"],
  ["Google Drive", "Find, upload and share files in Google Drive"],
] as const

function Rows(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const layout = ctx.get("layout")
  const count = ctx.number("count")
  const row = (index: number) => {
    const sample = sampleNames[index % sampleNames.length]!
    const first = index === 0
    return (
      <AppRow
        key={index}
        name={first ? ctx.text("name") : sample[0]}
        caption={first ? ctx.text("caption") : sample[1]}
        icon={first ? icons[ctx.get<keyof typeof icons>("icon")] : null}
        attention={first && ctx.on("attention")}
        attentionLabel={first && ctx.text("attentionLabel") ? ctx.text("attentionLabel") : undefined}
        compact={layout === "compact"}
        {...(ctx.on("open") ? { onOpen: () => undefined } : {})}
        action={
          ctx.is("action", "none") ? undefined : ctx.is("action", "added") ? (
            <Button variant="ghost" size="sm" disabled>
              Added
            </Button>
          ) : (
            <Button variant="secondary" size="sm" aria-label={`Add ${sample[0]} to a space`}>
              <IconPlus data-icon="inline-start" />
              Add
            </Button>
          )
        }
      />
    )
  }
  if (layout === "sample") return <AppGrid label="Loading apps">{[<AppRowSample key="sample" />]}</AppGrid>
  if (layout === "listing") return <AppListingSample title={ctx.text("title")} count={count} />
  if (layout === "gridSample") return <AppGridSample count={count} />
  if (layout === "section")
    return (
      <AppSection title={ctx.text("title")} count={ctx.on("showCount") ? count : undefined}>
        {Array.from({ length: count }, (_unused, index) => row(index))}
      </AppSection>
    )
  return <AppGrid label="Apps">{[row(0)]}</AppGrid>
}

export default story({
  title: "App row",
  section: "Apps",
  description:
    "One app in a list: icon, name, one-line caption, an attention dot and an action at the end. It fills the catalog grids on the Apps and category pages (two columns from 768px), a section with a heading and count, and the add-apps dialog's compact list; the samples are the loading rows.",
  source: ["packages/app/src/components/app-list.tsx"],
  dropped: "Data and Account: it takes its content as props. The catalog's own row is the “Catalog row” story below.",
  width: 840,
  controls: {
    layout: control.select(
      "Layout",
      [
        { value: "row", label: "One row (in a grid)" },
        { value: "compact", label: "Compact row (add apps dialog)" },
        { value: "section", label: "A section of rows (AppSection)" },
        { value: "sample", label: "Loading row (AppRowSample)" },
        { value: "listing", label: "Loading section (AppListingSample)" },
        { value: "gridSample", label: "Loading grid (AppGridSample)" },
      ],
      "row",
    ),
    open: control.boolean("Name opens the app", true),
    action: control.select(
      "Action",
      [
        { value: "add", label: "Add" },
        { value: "added", label: "Added (disabled)" },
        { value: "none", label: "None" },
      ],
      "add",
    ),
    attention: control.boolean("Needs attention (dot)", false),
    attentionLabel: control.text("Attention label", "", {
      help: "Empty: “Needs attention” (screen readers only).",
      when: { attention: [true] },
    }),
    icon: control.select(
      "Icon",
      [
        { value: "recorded", label: "Image" },
        { value: "none", label: "None (generated glyph)" },
        { value: "broken", label: "Image that fails to load" },
      ],
      "recorded",
    ),
    showCount: control.boolean("Count in the heading", true, { when: { layout: ["section"] } }),
    count: control.quantity("Rows", 6, [0, 1, 6, 24]),
    name: control.text("Name", "GitHub"),
    caption: control.text("Caption", "Work with GitHub issues, PRs and repositories"),
    title: control.text("Section title", "Popular"),
  },
  presets: [
    { label: "Section", values: { layout: "section" } },
    { label: "Attention", values: { attention: true, attentionLabel: "Needs sign-in" } },
    {
      label: "Unbreakable name",
      values: { name: text.unbreakable, caption: text.url },
      note: "Before the fix the name was cut with no ellipsis and a URL caption stopped after its first segment.",
    },
    { label: "Long name, narrow", values: { name: text.sentences, caption: text.paragraph }, width: 320 },
    { label: "Compact, long", values: { layout: "compact", name: text.unbreakable, caption: text.url }, width: 420 },
    { label: "Right-to-left", values: { name: shape.rtl, caption: shape.mixed } },
    { label: "Emoji", values: { name: shape.emoji, caption: shape.emojiOnly } },
  ],
  render: (ctx) => <Rows ctx={ctx} />,
})

function Catalog(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const github = useCatalogApp(ids.github)
  const figma = useCatalogApp(ids.figma)
  const notion = useCatalogApp(ids.notion)
  const custom = useCatalogApp(customId(0))
  const source = [github, figma, notion, custom]
  const named = (index: number) => {
    const app = source[index % source.length]!
    const copy = { ...app, id: index < source.length ? app.id : `${app.id}-${index}` }
    return index === 0 && ctx.text("name") ? { ...copy, name: ctx.text("name") } : copy
  }
  const apps = Array.from({ length: ctx.number("count") }, (_unused, index) => named(index))
  if (ctx.is("layout", "row")) return <AppGrid label="Apps">{[<CatalogAppRow key="row" app={named(0)} onAdd={() => undefined} />]}</AppGrid>
  return (
    <CatalogList
      label="Popular"
      heading={ctx.is("layout", "heading")}
      count={ctx.is("layout", "heading") ? apps.length : undefined}
      apps={apps}
      query={ctx.text("query")}
      empty="No apps installed yet"
      more={ctx.on("more")}
      onMore={() => undefined}
      fetching={ctx.on("fetching")}
      onAdd={() => undefined}
    />
  )
}

export const CatalogRow = story({
  title: "Catalog row and list",
  section: "Apps",
  description:
    "The catalog's own row (CatalogAppRow: a dot when one of the app's accounts needs attention, from GET /app-profiles; the name opens /apps/:appId; Add opens the connect dialog) and the list that holds them (CatalogList: its empty and no-match text, a heading with a count, and the loading rows of the next page).",
  source: ["packages/app/src/features/apps/catalog.tsx"],
  dropped: "Account: no role is read.",
  width: 840,
  controls: {
    layout: control.select(
      "Layout",
      [
        { value: "row", label: "One row (CatalogAppRow)" },
        { value: "grid", label: "List without heading (CatalogList)" },
        { value: "heading", label: "List with heading and count" },
      ],
      "row",
    ),
    accounts: control.feature(
      "Accounts",
      [
        { value: "recorded", label: "Recorded (Figma and Notion need sign-in: dots)" },
        { value: "connected", label: "Every account connected (no dots)" },
        { value: "none", label: "No accounts (no dots)" },
      ],
      "recorded",
    ),
    more: control.boolean("More pages to load", false, { when: { layout: ["grid", "heading"] } }),
    fetching: control.boolean("Next page loading (sample rows)", false, { when: { layout: ["grid", "heading"] } }),
    count: control.quantity("Apps", 4, [0, 1, 4, 24]),
    query: control.text("Search text", "", { help: "Only changes the empty text: “Nothing matches …”." }),
    name: control.text("First app's name", "", { help: "Empty: GitHub." }),
  },
  presets: [
    { label: "Empty list", values: { layout: "grid", count: 0 } },
    { label: "Nothing matches", values: { layout: "grid", count: 0, query: "zzz" } },
    { label: "Next page loading", values: { layout: "heading", count: 24, more: true, fetching: true } },
    { label: "Unbreakable name", values: { name: text.unbreakable }, width: 420 },
  ],
  api: (ctx) => ({
    "GET /app-profiles": () => profiles(ctx.get<"recorded" | "connected" | "none">("accounts")),
    ...detailHandlers(),
  }),
  render: (ctx) => <Catalog ctx={ctx} />,
})

const accountApps = { figma: ids.figma, github: ids.github, bundle: special.bundle } as const

function Accounts(props: { ctx: Ctx; profiles: ReadonlyArray<AppProfileInfo> }) {
  const ctx = props.ctx
  const app = useCatalogApp(accountApps[ctx.get<keyof typeof accountApps>("app")])
  const [opened, setOpened] = useState<string>()
  if (ctx.is("part", "pills"))
    return (
      <div className="flex flex-wrap gap-1">
        {props.profiles.slice(0, 1).map((profile) => (
          <SpacePills key={profile.id} profile={profile} />
        ))}
      </div>
    )
  return (
    <div className="flex flex-col gap-3">
      <AccountList
        title={ctx.text("title")}
        app={app}
        actions={
          ctx.on("actions") ? (
            <Button size="sm">
              <IconUserPlus data-icon="inline-start" />
              New account
            </Button>
          ) : undefined
        }
        profiles={props.profiles}
        {...(ctx.text("empty") ? { empty: ctx.text("empty") } : {})}
        {...(ctx.on("note") ? { note: (profile: AppProfileInfo) => (profile.kind === "private" ? "Only you" : null) } : {})}
        from={ctx.on("from") ? { spaceId: ids.engineering, name: "Engineering", members: 5 } : undefined}
        onOpen={(profile) => setOpened(profile.name)}
      />
      {opened ? <p className="text-sm text-muted-foreground">Opened {opened}</p> : null}
    </div>
  )
}

function AccountsLoader(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const app = useCatalogApp(accountApps[ctx.get<keyof typeof accountApps>("app")])
  const list = useAccounts(app, {
    count: ctx.number("count"),
    status: ctx.get<Status>("status"),
    ...(ctx.text("account") ? { name: ctx.text("account") } : {}),
  })
  return <Accounts ctx={ctx} profiles={list.map((profile) => reached(profile, ctx))} />
}

function reached(profile: AppProfileInfo, ctx: Ctx): AppProfileInfo {
  const reach = ctx.get("reach")
  if (reach === "mixed") return profile
  if (reach === "private") return { ...profile, kind: "private", userId: ids.me, allSpaces: false, spaces: [] }
  if (reach === "every") return { ...profile, kind: "shared", allSpaces: true, spaces: [] }
  if (reach === "nowhere") return { ...profile, kind: "shared", allSpaces: false, spaces: [], hiddenSpaces: 0 }
  return {
    ...profile,
    kind: "shared",
    allSpaces: false,
    spaces: [
      { id: ids.engineering, name: "Engineering" },
      { id: ids.growth, name: "Growth" },
      { id: ids.support, name: "Support" },
      { id: ids.factory, name: "Software Factory" },
      { id: ids.general, name: "General Space" },
    ],
    hiddenSpaces: 7,
  }
}

export const AccountLists = story({
  title: "App accounts list",
  section: "Apps",
  description:
    "The accounts of one app (AccountList): a status dot, the account's name (opens it), a caption when it is not connected, the spaces it reaches (SpacePills) and its row menu. It renders on the app page and in the connect dialog; the accounts come from GET /app-profiles.",
  source: ["packages/app/src/components/app-list.tsx"],
  dropped: "Data: the caller passes the accounts (the app page's loading state is in the App page story).",
  width: 720,
  controls: {
    part: control.select(
      "Part",
      [
        { value: "list", label: "Accounts list (AccountList)" },
        { value: "pills", label: "Space pills alone (SpacePills)" },
      ],
      "list",
    ),
    app: control.select(
      "App",
      [
        { value: "figma", label: "Figma" },
        { value: "github", label: "GitHub" },
        { value: "bundle", label: "A bundle" },
      ],
      "figma",
    ),
    status: control.feature(
      "Account status",
      [
        { value: "recorded", label: "As recorded" },
        { value: "connected", label: "Connected" },
        { value: "missing", label: "Not connected" },
        { value: "expired", label: "Needs sign-in again" },
      ],
      "recorded",
    ),
    reach: control.select(
      "Reaches",
      [
        { value: "mixed", label: "Mixed (one space, personal, every space…)" },
        { value: "private", label: "Personal only" },
        { value: "every", label: "Every space" },
        { value: "many", label: "Five spaces and 7 more" },
        { value: "nowhere", label: "No space" },
      ],
      "mixed",
    ),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "menu", label: "First row's menu open" },
      { value: "opened", label: "First account opened (onOpen)" },
    ]),
    actions: control.boolean("New account button", true),
    note: control.boolean("Note after the status (“Only you”)", false),
    from: control.boolean("Opened from a space (menu offers Remove from it)", false),
    count: control.quantity("Accounts", 3, [0, 1, 3, 12]),
    title: control.text("Title", "Accounts"),
    empty: control.text("Empty text", "", { help: "Empty: “No accounts yet”." }),
    account: control.text("First account's name", ""),
  },
  presets: [
    { label: "No accounts", values: { count: 0 } },
    { label: "Many spaces, narrow", values: { reach: "many" }, width: 420 },
    { label: "Long names", values: { account: text.sentences, title: text.typical }, width: 520 },
    { label: "Unbreakable name", values: { account: text.unbreakable } },
    { label: "Right-to-left", values: { account: shape.rtl } },
  ],
  api: () => ({ ...detailHandlers() }),
  render: (ctx) => <AccountsLoader ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "idle") || ctx.is("part", "pills") || ctx.number("count") === 0) return
    if (ctx.is("state", "opened")) return play.click(await play.find("[data-slot=account-open]", 6000))
    await play.click(await play.find('[data-slot=account-row] button[aria-label$=" actions"]', 6000))
  },
})

const sectionApps = {
  figma: ids.figma,
  github: ids.github,
  notion: ids.notion,
  exa: ids.exa,
  apollo: ids.apollo,
  custom: customId(0),
  bundle: special.bundle,
} as const

type SectionApp = keyof typeof sectionApps

function Sections(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const app = useCatalogApp(sectionApps[ctx.get<SectionApp>("app")])
  if (ctx.is("part", "facts")) return <AppFacts app={app} />
  if (ctx.is("part", "sheet"))
    return (
      <AppSheet
        app={ctx.is("state", "closed") ? undefined : app}
        action={
          ctx.on("sheetAction") ? (
            <Button size="sm">
              <IconPlus data-icon="inline-start" />
              Add
            </Button>
          ) : undefined
        }
        onClose={() => undefined}
      >
        {ctx.on("sheetChildren") ? (
          <p className="text-sm text-muted-foreground">Added to Engineering by Priya Raman.</p>
        ) : null}
      </AppSheet>
    )
  return (
    <div className="flex flex-col gap-10">
      <AppSections app={app} facts={ctx.on("facts")} />
    </div>
  )
}

const opener = (title: string) => async (play: { find: (target: string, timeout?: number) => Promise<HTMLElement> }) => {
  await play.find("[data-slot=app-detail-section] h3", 8000)
  const section = [...document.querySelectorAll<HTMLElement>("[data-slot=app-detail-section]")].find(
    (each) => each.querySelector("h3")?.textContent?.startsWith(title) === true,
  )
  const button = section?.querySelector<HTMLElement>("button[aria-haspopup=dialog], button:not([disabled])")
  if (!button) throw new Error(`play: no ${title} card`)
  return button
}

export const Details = story({
  title: "App MCPs, skills and bundled apps",
  section: "Apps",
  description:
    "The sections under an app (AppSections): the apps a bundle adds, its MCP cards (tool count, Ren credits, sign-in) and skill cards, each opening a dialog with the MCP's tools (GET /app-registry/:id/tools, or POST /mcp/inspect for an app made in the organization) or the skill's instructions (GET /apps/:id/skills). Also the light theme's Information facts, the Properties aside (AppFacts) and the app sheet (AppSheet).",
  source: ["packages/app/src/components/app-list.tsx"],
  dropped:
    "Account: no role is read. AppSheet and AppFacts are exported but nothing in the app renders them today; they are here so they are not missed.",
  width: 840,
  controls: {
    part: control.select(
      "Part",
      [
        { value: "sections", label: "Sections (AppSections)" },
        { value: "facts", label: "Properties aside (AppFacts)" },
        { value: "sheet", label: "App sheet (AppSheet)" },
      ],
      "sections",
    ),
    app: control.select(
      "App",
      [
        { value: "figma", label: "Figma (one MCP, 12 skills with instructions)" },
        { value: "github", label: "GitHub (5 skills from GitHub)" },
        { value: "notion", label: "Notion (MCP with 70 listed tools)" },
        { value: "exa", label: "Exa (own key and Ren credits)" },
        { value: "apollo", label: "Apollo (Ren credits only)" },
        { value: "custom", label: "Made in the organization (tools from the server)" },
        { value: "bundle", label: "A bundle (GitHub, Linear, Sentry)" },
      ],
      "figma",
    ),
    facts: control.boolean("Information facts (light theme's layout)", true, { when: { part: ["sections"] } }),
    sheetAction: control.boolean("Sheet action", true, { when: { part: ["sheet"] } }),
    sheetChildren: control.boolean("Sheet extra content", false, { when: { part: ["sheet"] } }),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "mcp", label: "MCP opened (its tools)" },
      { value: "mcpSearch", label: "MCP opened, searching “get”" },
      { value: "mcpNoMatch", label: "MCP opened, search matches nothing" },
      { value: "skill", label: "Skill opened" },
      { value: "dependency", label: "Bundle: open a bundled app" },
      { value: "closed", label: "Sheet closed", note: "Renders nothing: the sheet is closed." },
    ]),
    tools: control.data(
      [
        { value: "loaded", label: "Loaded" },
        { value: "loading", label: "Loading" },
        { value: "failed", label: "Failed (“Couldn’t load …”)" },
      ],
      "loaded",
      { label: "Tools and instructions" },
    ),
    inspect: control.feature(
      "Server (made in the organization)",
      [
        { value: "tools", label: "Lists its tools" },
        { value: "signIn", label: "Needs a sign-in to list them" },
        { value: "none", label: "Lists no tools" },
        { value: "unreachable", label: "Unreachable" },
        { value: "checking", label: "Still checking" },
      ],
      "tools",
    ),
  },
  presets: [
    { label: "Notion tools", values: { app: "notion", state: "mcp" } },
    { label: "Exa credits tooltip and tools", values: { app: "exa", state: "mcp" } },
    { label: "Skill instructions", values: { app: "figma", state: "skill" } },
    { label: "GitHub skill (link out)", values: { app: "github", state: "skill" } },
    { label: "Custom server, no tools", values: { app: "custom", inspect: "none" } },
    { label: "Bundle", values: { app: "bundle" } },
    { label: "Narrow", values: { app: "figma" }, width: 420 },
  ],
  api: (ctx) => {
    const base = detailHandlers({
      tools: ctx.get<"loaded" | "loading" | "failed">("tools"),
      skills: ctx.get<"loaded" | "loading" | "failed">("tools"),
    })
    const inspect = ctx.get("inspect")
    return {
      ...base,
      "POST /mcp/inspect":
        inspect === "checking"
          ? pending
          : inspect === "unreachable"
            ? { ...inspected, reachable: false, tools: null, problem: "Connection refused" }
            : inspect === "signIn"
              ? { ...inspected, auth: { type: "oauth", client: "registration" }, tools: null }
              : inspect === "none"
                ? { ...inspected, tools: [] }
                : inspected,
      "GET /app-profiles": () => profiles("recorded"),
    }
  },
  render: (ctx) => <Sections ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle" || state === "closed" || !ctx.is("part", "sections")) return
    const title =
      state === "skill"
        ? "Skills"
        : state === "dependency"
          ? "Apps"
          : "MCPs"
    const button = await opener(title)(play)
    await play.click(button)
    if (state === "mcpSearch" || state === "mcpNoMatch") {
      const input = await play.find('[role=dialog] input[type=search]', 6000)
      await play.type(state === "mcpSearch" ? "get" : "no tool is called this", input)
    }
  },
})

const toolSamples: ReadonlyArray<AppListingTool> = [
  {
    name: "search_issues",
    description: "Search issues by text, label, assignee or state. Returns the newest first, **50** at most.",
    readOnly: true,
  },
  { name: "get_issue", description: "Read one issue with its comments and linked pull requests.", readOnly: true },
  {
    name: "create_issue",
    description: "Open an issue in a repository.",
    readOnly: false,
    price: { usd: 0.002, unit: "call" },
  },
  { name: "list_repositories", description: "", readOnly: true, price: { usd: 0, unit: "call" } },
  {
    name: "enrich_company",
    description: "Look up a company by domain and return its size, industry and funding.",
    readOnly: true,
    price: { usd: 0.05, unit: "record", note: "Charged only when a company is found." },
  },
]

function Tools(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const count = ctx.number("count")
  const tools = Array.from({ length: count }, (_unused, index): AppListingTool => {
    const sample = toolSamples[index % toolSamples.length]!
    const copy = index < toolSamples.length ? sample : { ...sample, name: `${sample.name}_${index}` }
    if (index !== 0) return copy
    return {
      ...copy,
      ...(ctx.text("tool") ? { name: ctx.text("tool") } : {}),
      ...(ctx.text("toolDescription") ? { description: ctx.text("toolDescription") } : {}),
    }
  })
  return (
    <div className="max-h-[560px] overflow-y-auto">
      <ToolGroup title={ctx.text("title")} tools={tools} />
    </div>
  )
}

export const ToolGroups = story({
  title: "Tool group",
  section: "Apps",
  description:
    "A collapsible group of an MCP's tools (ToolGroup), with a sticky heading, each tool's name, price and Markdown description: in the MCP dialog of an app and in the custom app form's tool preview.",
  source: ["packages/app/src/components/app-list.tsx"],
  dropped: "Data and Account: it takes its tools as props.",
  width: 640,
  controls: {
    state: control.state([
      { value: "open", label: "Open" },
      { value: "collapsed", label: "Collapsed" },
    ]),
    count: control.quantity("Tools", 5, [0, 1, 5, 40]),
    title: control.text("Title", "Read"),
    tool: control.text("First tool's name", ""),
    toolDescription: control.text("First tool's description", "", { multiline: true }),
  },
  presets: [
    { label: "Long description", values: { toolDescription: text.paragraph } },
    { label: "Unbreakable tool name", values: { tool: text.identifier }, width: 360 },
    { label: "Many tools", values: { count: 40 } },
  ],
  render: (ctx) => <Tools ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "collapsed")) await play.click(await play.find("section[aria-label$=' tools'] button"))
  },
})
