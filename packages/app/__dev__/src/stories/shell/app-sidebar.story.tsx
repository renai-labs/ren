import { SidebarInset, SidebarProvider } from "@ren/ui/sidebar"
import { AppSidebar } from "../../../../src/components/app-sidebar.js"
import { after, fail, pending } from "../../kit/mock/fetch.js"
import { people, shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"
import { ids, meHandler, organizationsHandler, sessionsHandler, spacesOf } from "./mock.js"

const inset = "h-svh overflow-hidden md:h-[calc(100svh-1rem)] md:shadow-none md:inset-ring md:inset-ring-border"
const spaceMenu = 'section[aria-label="Sidebar spaces"] li:nth-child(3) button[aria-haspopup="menu"]'
const confirm = "[data-dialog=confirm] [data-slot=dialog-footer] button:last-of-type"

export default story({
  title: "App sidebar",
  section: "Shell",
  description:
    "The sidebar beside every page outside a space and outside settings (AppSidebar): the brand Header with search, a NavRow per page, the Spaces Section (SpacesList, one SpaceEntry per joined space, pinned and personal first) and the Chats Section (ChatsList with the filter from useChatFilters), then the Footer with the account switcher, help and settings. Spaces come from GET /spaces, chats from GET /sessions (your own, started from chat), the account from GET /me.",
  source: [
    "packages/app/src/components/app-sidebar.tsx",
    "packages/app/src/components/sidebar-spaces.tsx",
    "packages/app/src/components/sidebar-parts.tsx",
  ],
  dropped:
    "The amber 'needs your input' dot on a chat: it comes from a live chat's state, not from the list. The pin-limit toast: with three pins every pinned space is already shown, so no unpinned space in the sidebar offers Pin. A space row marked active: a space's own pages show the space sidebar instead. Phone width: the sidebar is a closed sheet there (App shell story).",
  overlay: true,
  width: 1024,
  height: 800,
  at: (ctx) => ctx.get("where"),
  controls: {
    where: control.select(
      "Current page",
      [
        { value: "/", label: "New chat" },
        { value: "/tasks", label: "Tasks" },
        { value: "/automations", label: "Automations" },
        { value: "/drive", label: "Drive" },
        { value: "/apps", label: "Apps" },
        { value: "/spaces", label: "All spaces" },
        { value: `/sessions/${ids.chat}`, label: "A chat in the list" },
      ],
      "/",
    ),
    sidebar: control.select("Sidebar", ["expanded", { value: "collapsed", label: "Collapsed to icons" }], "expanded"),
    spacesOpen: control.boolean("Spaces section open", true, { group: "Preferences" }),
    chatsOpen: control.boolean("Chats section open", true, { group: "Preferences" }),
    pinned: control.number("Pinned spaces", 0, { min: 0, max: 3, group: "Preferences", presets: [0, 1, 3] }),
    state: control.state([
      { value: "idle", label: "Nothing open" },
      { value: "space-menu", label: "Space row menu open" },
      { value: "rename", label: "Rename space dialog" },
      { value: "rename-saving", label: "Rename space: saving" },
      { value: "rename-failed", label: "Rename space: failed (toast)" },
      { value: "archive", label: "Archive space: confirm" },
      { value: "archive-failed", label: "Archive space: failed (toast)" },
      { value: "filter-menu", label: "Chat filter menu open" },
      { value: "filtered-empty", label: "Chats filtered to nothing" },
      { value: "account-menu", label: "Account and organization menu open" },
      { value: "switch-failed", label: "Switching organization failed (toast, gone after 4 s)" },
      { value: "create-org", label: "Create organization dialog" },
      { value: "log-out", label: "Log out: confirm" },
      { value: "help-menu", label: "Help menu open" },
      { value: "add-space", label: "No spaces: New space dialog from Add space" },
    ]),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      {
        value: "chats-loading",
        label: "Chats still loading",
        note: "The loading indicator stays visible until the first page arrives.",
      },
      { value: "chats-empty", label: "No chats yet" },
      { value: "chats-failed", label: "Chats failed to load" },
      { value: "chats-offline", label: "Offline" },
      {
        value: "spaces-failed",
        label: "Spaces failed to load",
        throws: true,
        note: "The space list is a suspense query: a failure throws to the shell's error screen and takes the whole app with it.",
      },
    ]),
    spaceRole: control.select(
      "Your role in the spaces",
      [
        { value: "admin", label: "Can rename and archive" },
        { value: "member", label: "Member: Pin and Settings only" },
      ],
      "admin",
      { group: "Account" },
    ),
    working: control.boolean("Two chats are working", false, { group: "Data" }),
    spaces: control.quantity("Joined spaces", 6, [0, 1, 3, 6, 40]),
    chats: control.quantity("Chats", 14, [0, 1, 14, 200]),
    organizations: control.quantity("Organizations", 3, [1, 3, 12]),
    spaceName: control.text("Space name (third row)", "Engineering"),
    chatTitle: control.text("Chat title (every third)", "", { help: "Empty: the recorded titles." }),
    userName: control.text("Your name", "QA main-1126"),
    organization: control.text("Organization name", "Example"),
  },
  presets: [
    {
      label: "Long names everywhere",
      values: {
        spaceName: text.sentences,
        chatTitle: text.unbreakable,
        userName: people[5].name,
        organization: text.typical,
      },
      note: "Names truncate with an ellipsis on one line; the account row keeps the avatar and the help and settings buttons.",
    },
    { label: "Right-to-left", values: { spaceName: shape.rtl, chatTitle: shape.mixed, userName: shape.rtl } },
    { label: "Collapsed, account menu", values: { sidebar: "collapsed", state: "account-menu" } },
    { label: "Many spaces pinned", values: { pinned: 3, spaces: 40 } },
    { label: "Sections closed", values: { spacesOpen: false, chatsOpen: false } },
  ],
  storage: (ctx) => ({
    "sidebar.sections.v1": { spaces: ctx.on("spacesOpen"), chats: ctx.on("chatsOpen") },
    "sidebar.pinned.v1": [ids.engineering, ids.growth, ids.support, ids.factory]
      .slice(0, ctx.number("pinned"))
      .reverse(),
  }),
  api: (ctx) => {
    const data = ctx.get("data")
    const chats = data === "chats-empty" ? 0 : ctx.number("chats")
    return {
      "GET /me": meHandler({ name: ctx.text("userName"), organization: ctx.text("organization") }),
      "GET /auth/organization/list": organizationsHandler({
        count: ctx.number("organizations"),
        organization: ctx.text("organization"),
      }),
      "POST /auth/organization/set-active": ctx.is("state", "switch-failed")
        ? () => fail("ForbiddenError", "You are no longer a member of this organization.")
        : pending,
      "GET /spaces": ctx.is("data", "spaces-failed")
        ? fail(500, "Spaces are unavailable right now.")
        : () =>
            spacesOf({
              joined: ctx.is("state", "add-space") ? 0 : ctx.number("spaces"),
              name: ctx.text("spaceName"),
              others: ctx.is("spaceRole", "member") ? { canUpdate: false, canArchive: false } : undefined,
            }),
      "PATCH /spaces/:id": ctx.is("state", "rename-failed")
        ? fail("ConflictError", "Another space in this organization already has that name.")
        : ctx.is("state", "rename-saving")
          ? pending
          : (request: { body: unknown }) => after(400, request.body),
      "DELETE /spaces/:id": ctx.is("state", "archive-failed")
        ? fail("ConflictError", "The space still has running chats.")
        : pending,
      "GET /sessions": sessionsHandler({
        data:
          data === "chats-loading"
            ? "loading"
            : data === "chats-failed"
              ? "failed"
              : data === "chats-offline"
                ? "offline"
                : "loaded",
        count: chats,
        title: ctx.text("chatTitle") || undefined,
        busy: ctx.on("working"),
      }),
    }
  },
  render: (ctx) => (
    <SidebarProvider defaultOpen={!ctx.is("sidebar", "collapsed")}>
      <AppSidebar onSearch={() => undefined} />
      <SidebarInset className={inset} />
    </SidebarProvider>
  ),
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle") return
    if (["space-menu", "rename", "rename-saving", "rename-failed", "archive", "archive-failed"].includes(state)) {
      await play.click(spaceMenu)
      if (state === "space-menu") return
      if (state.startsWith("rename")) {
        await play.click("text=Rename")
        if (state === "rename") return
        await play.click("text=Save name")
        return
      }
      await play.click("text=Archive space")
      if (state === "archive") return
      await play.click(confirm)
      return
    }
    if (state === "filter-menu" || state === "filtered-empty") {
      await play.click('[aria-label="Filter chats"]')
      if (state === "filter-menu") return
      await play.focus("text=StatusAny")
      await play.press("ArrowRight")
      await play.click("text=Working")
      await play.press("Escape")
      await play.press("Escape")
      return
    }
    if (state === "help-menu") return play.click('[aria-label="Help"]')
    if (state === "add-space") return play.click("text=Add space")
    await play.click("[data-sidebar-part=account]")
    if (state === "create-org") return play.click("text=Create organization")
    if (state === "log-out") return play.click("text=Log out")
    if (state === "switch-failed") await play.click('[role="menuitemradio"]:not([aria-checked="true"])')
  },
})
