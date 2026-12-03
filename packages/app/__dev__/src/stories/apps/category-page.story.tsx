import { AppCategories } from "../../../../src/features/apps/app-categories.js"
import { fail, offline, pending, type MockRequest } from "../../kit/mock/fetch.js"
import { control, story } from "../../kit/story.js"
import { detailHandlers, profiles, ready, registry, type Accounts } from "./shared.js"

const later = (request: MockRequest) => Number(request.query.get("page") ?? 1) > 1

export default story({
  title: "App category page",
  section: "Apps",
  description:
    "One category of the catalog at /apps?category=…, opened from a featured section's title on the Apps page: the category's hand-picked apps first (GET /app-registry?slugs=…), then every registry app in that category, 30 a page (GET /app-registry?category=…), with its own search.",
  source: ["packages/app/src/features/apps/category-page.tsx"],
  dropped:
    "Account: the page reads no role. Tabs: a category page has none (the route ignores ?tab= while ?category= is set). The connect dialog Add opens is the Profile dialog story.",
  controls: {
    category: control.select(
      "Category",
      [
        ...AppCategories.list.map((category) => ({ value: category.slug, label: category.title })),
        { value: "research", label: "A category with no picks (research: title from the slug, no description)" },
        { value: "made-up-category", label: "An unknown category (nothing in it)" },
      ],
      "engineering",
    ),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Loading (sample rows)" },
      { value: "empty", label: "Nothing in the category" },
      {
        value: "failed",
        label: "The list failed to load",
        note: "No error state: after one retry a failed list reads “No apps in Engineering yet”.",
      },
      { value: "offline", label: "Offline", note: "Same as failed: an empty state, no offline message." },
    ]),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "search", label: "Search with results (“data”)" },
      { value: "noMatch", label: "Search that matches nothing" },
      { value: "more", label: "Scrolled to the end, next page loading" },
      { value: "add", label: "Add on the first row (connect dialog)" },
    ]),
    accounts: control.feature(
      "Accounts",
      [
        { value: "recorded", label: "Recorded (some need sign-in: dots)" },
        { value: "none", label: "No accounts (no dots)" },
        { value: "connected", label: "Every account connected (no dots)" },
      ],
      "recorded",
    ),
    count: control.quantity("Registry apps in the category", 34, [0, 1, 12, 34, 200], {
      help: "Engineering has 34 recorded; the picked apps come first and are not counted.",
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
    { label: "Popular (picks only)", values: { category: "popular" } },
    { label: "Long list", values: { count: 200 } },
    { label: "Long names", values: { names: "long" } },
    { label: "Narrow window", values: {}, width: 760 },
    { label: "Phone width", values: {}, width: 390 },
  ],
  route: (ctx) => `/apps?category=${ctx.get("category")}`,
  api: (ctx) => {
    const handler = registry(ctx, { count: "count", empty: ctx.is("data", "empty") })
    return {
      "GET /app-profiles": () => profiles(ctx.get<Accounts>("accounts")),
      "GET /app-registry": ctx.is("data", "loading")
        ? pending
        : ctx.is("data", "failed")
          ? () => fail(500, "The app catalog is unavailable right now.")
          : ctx.is("data", "offline")
            ? offline
            : (request: MockRequest) => (ctx.is("state", "more") && later(request) ? pending : handler(request)),
      ...detailHandlers(),
    }
  },
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle") return
    if (state === "search" || state === "noMatch") {
      await play.find('input[aria-label="Search apps"]', 8000)
      return play.type(state === "noMatch" ? "no app is called this" : "data", 'input[aria-label="Search apps"]')
    }
    if (state === "add") {
      await ready(play, "[data-app-row] [data-slot=app-open]")
      return play.click('[data-app-row] [aria-label^="Add "][aria-label$=" to a space"]')
    }
    const sentinel = await play.find("div.h-px[aria-hidden]", 8000)
    for (let tries = 0; tries < 8 && !document.querySelector('[role=list][aria-label="Loading apps"]'); tries++) {
      sentinel.scrollIntoView({ block: "end" })
      await play.wait(300)
    }
  },
})
