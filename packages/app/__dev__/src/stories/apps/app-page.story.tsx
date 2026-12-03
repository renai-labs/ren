import type { AppInfo, AppRegistryInfo } from "@ren/client"
import { after, fail, offline, pending, type MockRequest } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import {
  accountsFor,
  appInfo,
  customId,
  detailHandlers,
  holdToast,
  ids,
  profilesWith,
  registryApp,
  special,
  type Status,
} from "./shared.js"

const apps = {
  figma: ids.figma,
  github: ids.github,
  notion: ids.notion,
  exa: ids.exa,
  apollo: ids.apollo,
  custom: customId(0),
  elsewhere: special.elsewhere,
  bundle: special.bundle,
} as const

type AppKey = keyof typeof apps

const ownerStates = [
  "ownerMenu",
  "edit",
  "owner",
  "ownerClash",
  "ownerSaving",
  "ownerFailed",
  "archive",
  "archiving",
  "archived",
  "archiveFailed",
] as const

const withMcps: ReadonlyArray<AppKey> = ["figma", "notion", "exa", "apollo", "custom", "elsewhere"]
const withSkills: ReadonlyArray<AppKey> = ["figma", "github"]

function appOf(ctx: Ctx): AppKey {
  const chosen = ctx.get<AppKey>("app")
  const state = ctx.get("state")
  if ((ownerStates as ReadonlyArray<string>).includes(state)) return "custom"
  if (state === "mcp" && !withMcps.includes(chosen)) return "notion"
  if (state === "skill" && !withSkills.includes(chosen)) return "figma"
  if (state === "readMore" && !["figma", "github", "notion", "exa", "apollo"].includes(chosen)) return "figma"
  if (state === "startChat" && !["figma", "github", "notion", "apollo"].includes(chosen)) return "figma"
  return chosen
}

const idOf = (ctx: Ctx) => (ctx.is("data", "notFound") ? ids.missing : apps[appOf(ctx)])

function routeOf(ctx: Ctx) {
  const id = idOf(ctx)
  if (ctx.is("entry", "marketplace")) return `/marketplace/${id}`
  if (ctx.is("state", "connectLink")) return `/apps/${id}?connect=${profileId(ctx)}`
  if (ctx.is("state", "shareLink")) return `/apps/${id}?account=${profileId(ctx)}&space=growth`
  return `/apps/${id}`
}

const recordedProfiles: Partial<Record<AppKey, string>> = {
  figma: "apf_01M8BCWT9SFP6VPXQTG04CJQXS",
  github: "apf_01M8BCWDJFSD33Q1ZS0SVRCBVS",
  notion: "apf_01M8BCWT3YDQPYWS4K3C126DT9",
}

const profileId = (ctx: Ctx) => recordedProfiles[appOf(ctx)] ?? "apf_01M8DCVSTPRF00000000000000"

const prompts = {
  recorded: undefined,
  none: [],
  long: [text.sentences, text.unbreakable, text.url, shape.rtl, shape.cjk, text.paragraph],
} as const

const bodies = {
  recorded: undefined,
  none: "",
  long: [text.paragraph, text.paragraph, text.sentences].join("\n\n"),
} as const

function status(ctx: Ctx): Status {
  if (ctx.is("state", "startChat")) return "connected"
  return ctx.get<Status>("status")
}

function named<App extends { name: string; description: string }>(app: App, ctx: Ctx): App {
  return {
    ...app,
    ...(ctx.text("name") ? { name: ctx.text("name") } : {}),
    ...(ctx.text("description") ? { description: ctx.text("description") } : {}),
    ...(ctx.is("state", "ownerClash") ? { name: "General Space" } : {}),
  }
}

function listed(app: AppRegistryInfo, ctx: Ctx): AppRegistryInfo {
  const examples = prompts[ctx.get<keyof typeof prompts>("prompts")]
  const body = bodies[ctx.get<keyof typeof bodies>("body")]
  return {
    ...named(app, ctx),
    listing: {
      ...app.listing,
      ...(examples ? { examplePrompts: [...examples] } : {}),
      ...(body === undefined ? {} : { body: body || named(app, ctx).description }),
    },
  }
}

export default story({
  title: "App page",
  section: "Apps",
  description:
    "One app at /apps/:appId, opened from a catalog row, a mention or a link: its header with Open in chat / Add to space, the about text, Try it prompts, the app's accounts (GET /app-profiles) and its MCPs, skills and bundled apps. The app comes from GET /apps/:id, its listing from GET /app-registry/:id; an app made in the organization adds an owner menu (Edit, Change owner, Archive).",
  source: [
    "packages/app/src/routes/_authed/_shell/apps/$appId/index.tsx",
    "packages/app/src/routes/_authed/_shell/marketplace/$appId/index.tsx",
    "packages/app/src/features/apps/app-page.tsx",
    "packages/app/src/components/app-detail.tsx",
  ],
  dropped:
    "Account: the page reads no role; whether the owner menu shows depends on being in the owner space (the “Owned by a space you are not in” app). A share link's dialog is reachable here (?account=…&space=…) and has its own Share request story. Edit opens the Custom app dialog and New account opens the Profile dialog, which have their own stories. The light theme's mesh-gradient prompts and Information facts render only in light mode (switch the theme).",
  controls: {
    app: control.select(
      "App",
      [
        { value: "figma", label: "Figma (sign-in, skills with instructions)" },
        { value: "github", label: "GitHub (connected, GitHub skills)" },
        { value: "notion", label: "Notion (70 listed tools)" },
        { value: "exa", label: "Exa (Ren credits beside your own key)" },
        { value: "apollo", label: "Apollo (Ren credits only)" },
        { value: "custom", label: "Made in Engineering (owner menu)" },
        { value: "elsewhere", label: "Made in a space you are not in (no owner menu)" },
        { value: "bundle", label: "A bundle of other apps" },
      ],
      "figma",
    ),
    entry: control.select(
      "Opened from",
      [
        { value: "apps", label: "/apps/:appId" },
        { value: "marketplace", label: "/marketplace/:appId (old link, redirects)" },
      ],
      "apps",
    ),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Loading (whole page sample)" },
      { value: "details", label: "App loaded, registry listing still loading" },
      { value: "notFound", label: "Not found" },
      {
        value: "failed",
        label: "Failed to load",
        note: "No error state: a failed load reads “App not found” after one retry.",
      },
      { value: "offline", label: "Offline", note: "Same as failed: “App not found”." },
    ]),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "menu", label: "Open in chat / Add to space menu" },
      { value: "readMore", label: "About text expanded (Read more)" },
      { value: "startChat", label: "A Try it prompt clicked (opens a chat with the draft)" },
      { value: "newAccount", label: "New account (connect dialog)" },
      { value: "openAccount", label: "An account opened (connect dialog, editing)" },
      { value: "accountMenu", label: "An account's row menu" },
      { value: "mcp", label: "An MCP opened (its tools)" },
      { value: "skill", label: "A skill opened" },
      { value: "connectLink", label: "Opened from a connect link (?connect=…)" },
      { value: "shareLink", label: "Opened from a share request link (?account=…&space=…)" },
      { value: "ownerMenu", label: "Owner menu open (made in Engineering)" },
      { value: "edit", label: "Owner menu: Edit (custom app dialog)" },
      { value: "owner", label: "Owner menu: Change owner" },
      { value: "ownerClash", label: "Change owner: the space has the app's name" },
      { value: "ownerSaving", label: "Change owner: saving" },
      { value: "ownerFailed", label: "Change owner: failed" },
      { value: "archive", label: "Owner menu: Archive (confirmation)" },
      { value: "archiving", label: "Archive: still archiving" },
      { value: "archived", label: "Archived (toast, back to Organization apps)" },
      { value: "archiveFailed", label: "Archive failed (toast)" },
    ]),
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
    accounts: control.quantity("Accounts of this app", 1, [0, 1, 3, 5, 24]),
    prompts: control.select(
      "Try it prompts",
      [
        { value: "recorded", label: "Recorded" },
        { value: "none", label: "None (section hidden)" },
        { value: "long", label: "Six, long and mixed scripts" },
      ],
      "recorded",
      { group: "Content" },
    ),
    body: control.select(
      "About text",
      [
        { value: "recorded", label: "Recorded" },
        { value: "none", label: "Same as the description (hidden)" },
        { value: "long", label: "Several paragraphs" },
      ],
      "recorded",
      { group: "Content" },
    ),
    name: control.text("App name", "", { help: "Empty: the app's own name." }),
    description: control.text("Description", "", { help: "Empty: the app's own description." }),
    account: control.text("First account's name", "", { help: "Empty: its own name." }),
  },
  presets: [
    { label: "Not connected anywhere", values: { status: "missing", accounts: 0 } },
    { label: "Many accounts", values: { accounts: 24, status: "connected" } },
    {
      label: "Long name and description",
      values: { name: text.sentences, description: text.paragraph, account: text.unbreakable },
    },
    { label: "Unbreakable name", values: { name: text.unbreakable, description: text.url } },
    { label: "Right-to-left", values: { name: shape.rtl, description: shape.mixed, account: shape.rtl } },
    { label: "Narrow window", values: {}, width: 760 },
    { label: "Phone width", values: {}, width: 390 },
  ],
  route: routeOf,
  api: (ctx) => {
    const id = idOf(ctx)
    const loading = ctx.is("data", "loading")
    const failed = ctx.is("data", "failed")
    const down = ctx.is("data", "offline")
    const base = detailHandlers()
    const app = async (request: MockRequest) => {
      const found = await appInfo(request.params["idOrSlug"] ?? "")
      if (!found) return fail("NotFoundError", "No such app.")
      return found.id === id ? named<AppInfo>(found, ctx) : found
    }
    const listing = async (request: MockRequest) => {
      const found = await registryApp(request.params["idOrSlug"] ?? "")
      if (!found) return fail("NotFoundError", "No such app.")
      return found.id === id ? listed(found, ctx) : found
    }
    const guard = (handler: (request: MockRequest) => unknown, options: { details?: boolean } = {}) =>
      loading || (options.details && ctx.is("data", "details"))
        ? pending
        : failed
          ? () => fail(500, "Apps are unavailable right now.")
          : down
            ? offline
            : handler
    return {
      "GET /app-profiles": async () => {
        const found = await appInfo(id)
        if (!found) return profilesWith([], id)
        const accounts = await accountsFor(named(found, ctx), {
          count: ctx.number("accounts"),
          status: status(ctx),
          ...(ctx.text("account") ? { name: ctx.text("account") } : {}),
        })
        return profilesWith(accounts, id)
      },
      "GET /app-registry/:idOrSlug/tools": base["GET /app-registry/:idOrSlug/tools"],
      "GET /app-registry/:idOrSlug": guard(listing, { details: true }),
      "GET /apps/:idOrSlug/skills": base["GET /apps/:idOrSlug/skills"],
      "GET /apps/:idOrSlug": guard(app),
      "POST /mcp/inspect": base["POST /mcp/inspect"],
      "POST /apps/:id/transferOwnership": ctx.is("state", "ownerSaving")
        ? pending
        : ctx.is("state", "ownerFailed")
          ? () => fail("ConflictError", "Growth already has an app called Incident runbooks.")
          : async () => appInfo(id),
      "DELETE /apps/:id": ctx.is("state", "archiving")
        ? pending
        : ctx.is("state", "archiveFailed")
          ? () => fail("ConflictError", "A running chat still uses this app.")
          : async () => after(300, await appInfo(id)),
    }
  },
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle" || state === "connectLink" || state === "shareLink" || !ctx.is("data", "loaded")) return
    await play.find("[data-slot=app-sections]", 8000)
    if (state === "menu") {
      const trigger = [...document.querySelectorAll<HTMLElement>("[data-slot=app-header] button")].find((button) =>
        ["Open in chat", "Add to space"].includes((button.textContent ?? "").trim()),
      )
      if (!trigger) throw new Error("play: no Open in chat button")
      return play.click(trigger)
    }
    if (state === "readMore") return play.click("text=Read more")
    if (state === "startChat") {
      const prompt = await play.find("button[data-slot=app-prompt], [data-slot=app-prompts] li button")
      return play.click(prompt)
    }
    if (state === "newAccount") return play.click("text=New account")
    if (state === "openAccount") return play.click("[data-slot=account-open]")
    if (state === "accountMenu") return play.click('[data-slot=account-row] button[aria-label$=" actions"]')
    if (state === "mcp") {
      const section = [...document.querySelectorAll<HTMLElement>("[data-slot=app-detail-section]")].find(
        (each) => each.querySelector("h3")?.textContent === "MCPs",
      )
      const button = section?.querySelector<HTMLElement>("button[aria-haspopup=dialog]")
      if (!button) throw new Error("play: no MCP card")
      return play.click(button)
    }
    if (state === "skill") {
      const section = [...document.querySelectorAll<HTMLElement>("[data-slot=app-detail-section]")].find(
        (each) => each.querySelector("h3")?.textContent === "Skills",
      )
      const button = section?.querySelector<HTMLElement>("button[aria-haspopup=dialog]")
      if (!button) throw new Error("play: no skill card")
      return play.click(button)
    }
    await play.click(await play.find('button[aria-label^="More for "]'))
    if (state === "ownerMenu") return
    const item = state === "edit" ? "Edit" : state.startsWith("archiv") || state === "archive" ? "Archive app" : "Change owner"
    await play.click(await play.find(`text=${item}`))
    if (state === "edit" || state === "owner" || state === "ownerClash" || state === "archive") return
    if (state.startsWith("owner")) {
      const submit = [...document.querySelectorAll<HTMLElement>("[role=dialog] button[type=submit]")].at(0)
      if (!submit) throw new Error("play: no Change owner button")
      await play.click(submit)
      if (state === "ownerFailed") await play.find("[role=dialog] [data-slot=field-error]")
      return
    }
    const confirm = await play.find("[data-dialog=confirm] [data-slot=dialog-footer] button:last-of-type")
    await play.click(confirm)
    if (state === "archived" || state === "archiveFailed") await holdToast(play)
  },
})
