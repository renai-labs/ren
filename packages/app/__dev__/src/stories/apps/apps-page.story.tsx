import { fail, offline, pending, type MockRequest } from "../../kit/mock/fetch.js"
import { control, story, type Ctx } from "../../kit/story.js"
import {
  connectedApps,
  customApps,
  detailHandlers,
  ownApps,
  profiles,
  ready,
  registry,
  type Accounts,
} from "./shared.js"

const searches = { all: "git", managed: "search", organization: "release", installed: "git" } as const

type Tab = keyof typeof searches

function tabOf(ctx: Ctx): Tab {
  const tab = ctx.get<Tab>("tab")
  if (ctx.is("state", "collapsed", "create")) return "organization"
  if (ctx.is("state", "more") && tab === "managed") return "all"
  return tab
}

function routeOf(ctx: Ctx) {
  const tab = tabOf(ctx)
  if (ctx.is("entry", "marketplace")) return "/marketplace"
  if (ctx.is("entry", "deepLink")) return "/apps?app=github"
  return tab === "all" ? "/apps" : `/apps?tab=${tab}`
}

const later = (request: MockRequest) => Number(request.query.get("page") ?? 1) > 1

export default story({
  title: "Apps page",
  section: "Apps",
  description:
    "The app catalog at /apps: featured categories from Ren's registry (GET /app-registry?slugs=…), a search over the whole registry, and tabs for apps managed by Ren, apps made in the organization (GET /apps, grouped by owner space, with Create app) and apps installed in a space (GET /apps?connected=true). Each row opens the app's page; Add opens the connect dialog; a dot marks an app whose account needs attention (GET /app-profiles).",
  source: [
    "packages/app/src/routes/_authed/_shell/apps/index.tsx",
    "packages/app/src/routes/_authed/_shell/marketplace/index.tsx",
    "packages/app/src/features/apps/apps-page.tsx",
    "packages/app/src/features/apps/catalog.tsx",
    "packages/app/src/features/apps/use-catalog.tsx",
  ],
  dropped:
    "Account: the page reads no role or permission, so an admin and a member see the same catalog and both may Create app. A category (?category=…) is the Category page story. The connect dialog Add opens is the Profile dialog story; Create app opens the Custom app dialog story.",
  controls: {
    entry: control.select(
      "Opened from",
      [
        { value: "apps", label: "/apps (the sidebar)" },
        { value: "marketplace", label: "/marketplace (old link, redirects to /apps)" },
        { value: "deepLink", label: "/apps?app=github (old link, redirects to the app page)" },
      ],
      "apps",
    ),
    tab: control.select(
      "Tab",
      [
        { value: "all", label: "All (featured)" },
        { value: "managed", label: "Managed" },
        { value: "organization", label: "Organization" },
        { value: "installed", label: "Installed" },
      ],
      "all",
    ),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Loading (sample rows)" },
      { value: "empty", label: "Nothing to list" },
      {
        value: "failed",
        label: "The list failed to load",
        note: "No error state: after one retry a failed list reads as empty (“No apps yet”, “No apps installed yet”…). On All, a failed featured list falls back to the whole registry, which fails too.",
      },
      { value: "offline", label: "Offline", note: "Same as failed: an empty state, no offline message." },
    ]),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "search", label: "Search with results (All: “git”, Managed: “search”, Organization: “release”)" },
      { value: "noMatch", label: "Search that matches nothing" },
      { value: "add", label: "Add on the first row (connect dialog)" },
      { value: "more", label: "Scrolled to the end, next page loading (All and Managed: search “a”; own apps: 250)" },
      { value: "collapsed", label: "Organization: first space collapsed" },
      { value: "create", label: "Organization: Create app dialog" },
    ]),
    accounts: control.feature(
      "Accounts",
      [
        { value: "recorded", label: "Recorded (most need sign-in: dots)" },
        { value: "none", label: "No accounts (no dots)" },
        { value: "connected", label: "Every account connected (no dots)" },
        { value: "expired", label: "Every account needs sign-in again" },
      ],
      "recorded",
    ),
    count: control.quantity("Apps in the list", 10, [0, 1, 10, 60, 250], {
      help: "Organization and Installed: how many own apps. Managed: how many managed apps. All (featured): 0 empties it.",
    }),
    names: control.select(
      "App names",
      [
        { value: "recorded", label: "Recorded" },
        { value: "long", label: "Long and unbreakable" },
        { value: "scripts", label: "Right-to-left, CJK, emoji" },
      ],
      "recorded",
      { group: "Content" },
    ),
  },
  presets: [
    { label: "Organization", values: { tab: "organization" } },
    { label: "Organization, empty", values: { tab: "organization", data: "empty" } },
    { label: "Installed", values: { tab: "installed" } },
    { label: "Managed", values: { tab: "managed", count: 160 } },
    { label: "Search results", values: { state: "search" } },
    { label: "Long names", values: { names: "long" } },
    { label: "Long names, organization", values: { names: "long", tab: "organization" } },
    { label: "Narrow window", values: {}, width: 760, note: "Below 768px the catalog drops to one column." },
    { label: "Phone width", values: { tab: "organization" }, width: 390 },
  ],
  route: routeOf,
  api: (ctx) => {
    const tab = tabOf(ctx)
    const loading = ctx.is("data", "loading")
    const broken = ctx.is("data", "failed")
    const down = ctx.is("data", "offline")
    const empty = ctx.is("data", "empty")
    const count = ctx.is("state", "more") ? Math.max(ctx.number("count"), 250) : ctx.number("count")
    const featuredCount = tab === "all" && count === 0
    const list = (handler: (request: MockRequest) => unknown) =>
      loading
        ? pending
        : broken
          ? () => fail(500, "The app catalog is unavailable right now.")
          : down
            ? offline
            : (request: MockRequest) => (ctx.is("state", "more") && later(request) ? pending : handler(request))
    const own = (connected: boolean) =>
      ownApps(async () =>
        empty ? [] : connected ? connectedApps(count, ctx) : customApps(tab === "organization" ? count : 3, ctx),
      )
    return {
      "GET /app-profiles": () => profiles(ctx.get<Accounts>("accounts")),
      "GET /app-registry": list(
        registry(ctx, {
          ...(tab === "managed" ? { count: "count" } : {}),
          managed: tab === "managed",
          empty: empty || featuredCount,
        }),
      ),
      "GET /apps?connected=true": list(own(true)),
      "GET /apps": list(own(false)),
      ...detailHandlers(),
    }
  },
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle" || !ctx.is("entry", "apps")) return
    const tab = tabOf(ctx)
    if (state === "create") return play.click(await play.find("text=Create app", 8000))
    if (state === "search" || state === "noMatch" || (state === "more" && tab === "all")) {
      await play.find('input[aria-label="Search apps"]', 8000)
      const query = state === "noMatch" ? "no app is called this" : state === "more" && tab === "all" ? "a" : searches[tab]
      await play.type(query, 'input[aria-label="Search apps"]')
      if (state !== "more") return
    }
    if (state !== "more") await ready(play, "[data-app-row] [data-slot=app-open]")
    if (state === "collapsed") return play.click('section[aria-label] h2 button[aria-expanded="true"]')
    if (state === "add") return play.click('[aria-label^="Add "][aria-label$=" to a space"]')
    if (state === "more") {
      const sentinel = await play.find("div.h-px[aria-hidden]", 8000)
      for (let tries = 0; tries < 8 && !document.querySelector('[role=list][aria-label="Loading apps"]'); tries++) {
        sentinel.scrollIntoView({ block: "end" })
        await play.wait(300)
      }
    }
  },
})
