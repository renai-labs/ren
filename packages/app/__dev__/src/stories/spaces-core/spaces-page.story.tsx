import type { SpaceInfo } from "@ren/client"
import { after, fail, offline, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { many, paged, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { chooseInMenu, clickWhere, fakeId, holdToast, ids, recordedSpaces, withAccess } from "./shape.js"

const others: ReadonlyArray<{ name: string; description: string; access: "join" | "ask" | "requested" | "closed" }> = [
  { name: "Design", description: "Product design reviews, the component library and brand work.", access: "join" },
  { name: "Finance", description: "Close, payroll runs and the vendor contracts tracker.", access: "ask" },
  { name: "Security", description: "Pen-test findings, vendor reviews and the incident runbooks.", access: "requested" },
  { name: "Leadership", description: "Board prep and quarterly planning.", access: "closed" },
]

const pinnedSets = {
  none: [],
  one: [ids.engineering],
  full: [ids.growth, ids.support, ids.factory],
} as const

async function spacesOf(ctx: Ctx) {
  const body = await recordedSpaces()
  const personal = body.items.filter((space) => space.id === ids.personal)
  const shared = body.items.filter((space) => space.kind === "shared" && space.membershipId !== null)
  const strangers = body.items.filter((space) => space.membershipId === null)
  const named = shared.map((space) =>
    space.id === ids.engineering ? { ...space, name: ctx.text("name"), description: ctx.text("description") } : space,
  )
  const joined = ctx.is("data", "empty") ? [] : many(named, Math.max(0, ctx.number("count") - 1))
  const outside = ctx.on("others")
    ? others.map((each, index) =>
        withAccess(
          { ...shared[index % shared.length]!, id: fakeId("spc", index + 1), name: each.name, description: each.description },
          each.access,
        ),
      )
    : []
  const items: SpaceInfo[] = [...personal, ...joined, ...(ctx.is("data", "empty") ? [] : outside), ...strangers]
  return {
    body,
    items: ctx.is("account", "member") ? items.map((space) => ({ ...space, canArchive: false })) : items,
  }
}

const allTab = ["joining", "joinFailed", "ask"]

export default story({
  title: "Spaces page",
  section: "Spaces",
  description:
    "The organization's spaces at /spaces (SpacesPage): Your spaces and All spaces tabs, search, a visibility filter, New space, and the SpacesTable with each space's icon, pin, description, member avatars and a row menu (Pin, Archive). In All spaces a space you are not in shows Join, Ask to join (AskToJoin) or Requested. The list is GET /spaces (seeded from the sidebar's list when it holds every space); the avatars are GET /space-members per row; pins are a saved preference.",
  source: [
    "packages/app/src/routes/_authed/_shell/spaces/index.tsx",
    "packages/app/src/features/spaces/spaces-page.tsx",
    "packages/app/src/features/spaces/spaces-table.tsx",
  ],
  dropped:
    "Account by organization role: the page reads none; what differs is each space's canArchive from the server (the Account control). The next-page spinner is the Load more story. The New space dialog's own states are in its story.",
  route: (ctx) => (ctx.is("tab", "all") || ctx.is("state", ...allTab) ? "/spaces?tab=all" : "/spaces"),
  controls: {
    tab: control.select(
      "Tab",
      [
        { value: "your", label: "Your spaces" },
        { value: "all", label: "All spaces (shared, joined or not)" },
      ],
      "your",
    ),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      {
        value: "loading",
        label: "Loading (more spaces than the sidebar holds)",
        help: "The page draws from the sidebar's list when that list holds every space, so it only waits when there are more than 100.",
      },
      {
        value: "empty",
        label: "Only private spaces",
        help: "Your personal space stays on Your spaces; All spaces says no shared spaces yet.",
      },
      { value: "avatars", label: "Member avatars still loading" },
      {
        value: "failed",
        label: "Failed to load",
        throws: true,
        note: "No inline state: the sidebar and the page read the same list, and a failed first load throws to the shell's error screen.",
      },
      { value: "offline", label: "Offline", throws: true },
    ]),
    account: control.account([
      { value: "admin", label: "Owner or admin (can archive)" },
      { value: "member", label: "Member (no Archive in the row menu)" },
    ]),
    others: control.boolean("Shared spaces you are not in", true, {
      group: "Data",
      help: "Design (Join), Finance (Ask to join), Security (Requested) and Leadership (closed). They show only on All spaces.",
    }),
    pinned: control.select(
      "Pinned spaces",
      [
        { value: "none", label: "None" },
        { value: "one", label: "Engineering" },
        { value: "full", label: "Three (the limit)" },
      ],
      "none",
      { group: "Preferences" },
    ),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "search", label: "Search with results (“eng”)" },
      { value: "noMatch", label: "Search that matches nothing" },
      { value: "filter", label: "Filter menu open" },
      { value: "private", label: "Filtered to private spaces" },
      { value: "menu", label: "Engineering row menu open" },
      { value: "archive", label: "Archive: confirmation" },
      { value: "archived", label: "Archived (toast)" },
      { value: "archiveFailed", label: "Archive failed (toast)" },
      { value: "pinLimit", label: "Pin a fourth space (limit toast)" },
      { value: "joining", label: "All spaces: Join sent, waiting" },
      { value: "joinFailed", label: "All spaces: Join failed (toast)" },
      { value: "ask", label: "All spaces: Ask to join dialog" },
      { value: "newSpace", label: "New space dialog" },
    ]),
    count: control.quantity("Spaces you are in", 6, [1, 2, 6, 30, 120, 500], {
      help: "Past 100 the sidebar can't hold them all, so the page loads its own pages of 25.",
    }),
    name: control.text("Engineering's name", "Engineering"),
    description: control.text(
      "Engineering's description",
      "Agent runtime, brains, hands and the web app. Weekly cycles, ship on Thursdays.",
    ),
  },
  presets: [
    { label: "All spaces", values: { tab: "all" } },
    { label: "All spaces, none shared", values: { tab: "all", data: "empty" } },
    { label: "Pinned at the top", values: { pinned: "full" } },
    { label: "Long name and description", values: { name: text.sentences, description: text.paragraph } },
    {
      label: "Unbreakable name, narrow window",
      values: { name: text.unbreakable, description: text.url },
      width: 760,
    },
    { label: "Five hundred spaces", values: { count: 500 } },
  ],
  storage: (ctx) => ({
    "sidebar.pinned.v1": pinnedSets[ctx.is("state", "pinLimit") ? "full" : ctx.get<keyof typeof pinnedSets>("pinned")],
  }),
  api: (ctx) => {
    const list = async (request: MockRequest) => {
      const shaped = await spacesOf(ctx)
      const answer = paged(request, shaped.body, shaped.items)
      return ctx.is("data", "loading") && request.query.get("pageSize") === "100"
        ? { ...answer, total: Math.max(answer.total, 101) }
        : answer
    }
    return {
      "GET /spaces?pageSize=25": ctx.is("data", "loading") ? pending : list,
      "GET /spaces": ctx.is("data", "failed")
        ? () => fail(500, "Spaces are unavailable right now.")
        : ctx.is("data", "offline")
          ? offline
          : list,
      "GET /space-members": ctx.is("data", "avatars")
        ? pending
        : async (request: MockRequest) => {
            const spaceId = request.query.get("spaceId") ?? ids.engineering
            return recorded(
              `GET /space-members?page=1&pageSize=3&spaceId=${spaceId.startsWith("spc_01M8CS") ? ids.engineering : spaceId}&status=active`,
            )
          },
      "DELETE /spaces/:id": ctx.is("state", "archiveFailed")
        ? () => after(500, fail("ConflictError", "The space still has running chats. Stop them, then archive it."))
        : async (request: MockRequest) => after(500, (await recordedSpaces()).items.find((each) => each.id === request.params["id"])),
      "POST /space-members": ctx.is("state", "joinFailed")
        ? () => after(400, fail("ForbiddenError", "This space no longer accepts new members."))
        : pending,
    }
  },
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle") return
    await play.find('input[aria-label="Search spaces"]', 10_000)
    if (state === "search") return play.type("eng", 'input[aria-label="Search spaces"]')
    if (state === "noMatch") return play.type("no space is called this", 'input[aria-label="Search spaces"]')
    if (state === "newSpace") return clickWhere(play, "button", "New space")
    if (state === "filter" || state === "private") {
      await play.click('[aria-label^="Filter spaces"]')
      if (state === "filter") return
      const sub = await play.find("[data-slot=dropdown-menu-sub-trigger]")
      await play.wait(300)
      await play.focus(sub)
      await play.press("ArrowRight")
      await play.find("[data-slot=dropdown-menu-sub-content]", 1500).catch(async () => {
        await play.hover(sub)
        await play.click(sub)
      })
      await chooseInMenu(play, "Private")
      return play.press("Escape")
    }
    if (state === "joining" || state === "joinFailed") {
      await clickWhere(play, "[data-slot=table-row] button", "Join")
      if (state === "joinFailed") await holdToast(play)
      return
    }
    if (state === "ask") return clickWhere(play, "[data-slot=table-row] button", "Ask to join")
    await clickWhere(play, "[data-slot=table-row] button", `${ctx.text("name")} actions`)
    if (state === "menu") return
    if (state === "pinLimit") {
      await chooseInMenu(play, "Pin")
      return holdToast(play)
    }
    await chooseInMenu(play, "Archive space")
    if (state === "archive") return
    await play.find("[data-dialog=confirm]")
    await play.click("[data-dialog=confirm] [data-slot=dialog-footer] button:last-of-type")
    await holdToast(play)
  },
})
