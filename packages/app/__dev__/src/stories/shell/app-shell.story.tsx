import { account } from "../../kit/account.js"
import { fail, offline, pending, recorded } from "../../kit/mock/fetch.js"
import { control, story } from "../../kit/story.js"
import { ids, organizationsHandler } from "./mock.js"

const paths = {
  home: "/",
  tasks: "/tasks",
  space: `/spaces/${ids.engineering}`,
  settings: "/settings/preferences",
  chat: `/sessions/${ids.chat}`,
  unknown: "/no-such-page",
} as const

interface Me {
  user: { id: string; email: string }
  organization: unknown
}

export default story({
  title: "App shell",
  section: "Shell",
  description:
    "The frame every signed-in page renders in (AppShell, the component of the _shell route inside _authed, inside the App providers, Theme.Provider and the root route): the sidebar that fits the path (app, space or settings), the inset page, the optional tab bar, and the Search and New task dialogs on Ctrl+K and C. _authed checks the session (GET /auth/get-session) and you (GET /me) before anything renders, and redirects when you are signed out or have no organization.",
  source: [
    "packages/app/src/components/app-shell.tsx",
    "packages/app/src/app.tsx",
    "packages/app/src/components/theme.tsx",
    "packages/app/src/routes/__root.tsx",
    "packages/app/src/routes/_authed.tsx",
    "packages/app/src/routes/_authed/_shell.tsx",
    "packages/app/src/routes/_authed/_shell/$.tsx",
  ],
  dropped:
    "Quantity and Content: the shell shows the page's own lists (see each page's story) and the sidebars' (App sidebar story). The theme 'system' option follows the browser's own setting, not the panel's theme.",
  controls: {
    where: control.select(
      "Page",
      [
        { value: "home", label: "New chat: app sidebar" },
        { value: "tasks", label: "Tasks: app sidebar" },
        { value: "space", label: "A space: space sidebar" },
        { value: "settings", label: "Settings: settings sidebar" },
        { value: "chat", label: "A chat" },
        { value: "unknown", label: "An unknown path: redirects to New chat" },
      ],
      "tasks",
    ),
    layout: control.select(
      "Layout",
      [
        { value: "sidebar", label: "Sidebar" },
        { value: "tabs", label: "Tabs (tab bar over the page)" },
      ],
      "sidebar",
      { group: "Preferences" },
    ),
    sidebarOpen: control.boolean("Sidebar open", true, { group: "Preferences" }),
    sidebarWidth: control.select(
      "Sidebar width",
      [
        { value: "default", label: "Default" },
        { value: "200", label: "Narrowest (200px)" },
        { value: "420", label: "Widest (420px)" },
      ],
      "default",
      { group: "Preferences" },
    ),
    theme: control.select(
      "Theme preference",
      [
        { value: "panel", label: "The panel's theme" },
        { value: "system", label: "System" },
      ],
      "panel",
      { group: "Preferences" },
    ),
    state: control.state([
      { value: "idle", label: "Nothing open" },
      { value: "search", label: "Search open (Ctrl+K)" },
      { value: "new-task", label: "New task open (C)" },
      { value: "phone-sidebar", label: "Phone: sidebar sheet open (needs a width under 768)" },
    ]),
    account: control.account([
      { value: "member", label: "Signed in" },
      { value: "signed-out", label: "Signed out: redirects to log in" },
      { value: "no-organization", label: "No organization: redirects to create one" },
      { value: "invited", label: "No organization, an invitation waiting: redirects to accept it" },
    ]),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "booting", label: "Booting: session still loading" },
      { value: "failed", label: "Loading you failed (GET /me)" },
      { value: "offline", label: "Offline while booting" },
    ]),
  },
  presets: [
    { label: "Phone, sidebar open", values: { state: "phone-sidebar" }, width: 390 },
    { label: "Phone, page only", values: {}, width: 390 },
    { label: "Tabs, collapsed sidebar", values: { layout: "tabs", sidebarOpen: false } },
    { label: "Widest sidebar in a space", values: { where: "space", sidebarWidth: "420" } },
  ],
  route: (ctx) => paths[ctx.get<keyof typeof paths>("where")],
  storage: (ctx) => ({
    "appearance.layout.v1": ctx.get("layout"),
    "sidebar.open.v1": ctx.on("sidebarOpen"),
    "sidebar.width.v1": ctx.is("sidebarWidth", "default") ? null : Number(ctx.get("sidebarWidth")),
    ...(ctx.is("theme", "system") ? { "theme.v1": "system" } : {}),
  }),
  api: (ctx) => ({
    "GET /auth/organization/list": organizationsHandler({ count: 1 }),
    ...(ctx.is("account", "signed-out") ? account.signedOut : {}),
    ...(ctx.is("account", "no-organization") ? account.noOrganization : {}),
    ...(ctx.is("account", "invited")
      ? {
          "GET /me": async () => ({ ...(await recorded<Me>("GET /me")), organization: null }),
          "GET /auth/organization/list-user-invitations": [
            {
              id: "inv_01M8BC7HW2VRKKK5M6B7GX3715",
              organizationId: ids.organization,
              email: "qa-main-1126@example.com",
              role: "member",
              status: "pending",
              expiresAt: "2026-12-03T07:30:59.074Z",
              createdAt: "2026-11-26T07:30:59.074Z",
              inviterId: "usr_01M8BC64GW3R9WMDT9BRAX7X2Z",
            },
          ],
          "GET /invitations/:id/preview": {
            state: "pending",
            organization: { id: ids.organization, name: "Example", logo: "tabler:IconHexagon:green" },
            inviter: { name: "Priya Raman", email: "priya.raman@example.com" },
          },
        }
      : {}),
    ...(ctx.is("data", "booting") ? { "GET /auth/get-session": pending } : {}),
    ...(ctx.is("data", "failed") ? { "GET /me": () => fail(500, "The server could not load your account.") } : {}),
    ...(ctx.is("data", "offline") ? { "GET /me": offline } : {}),
  }),
  play: async (ctx, play) => {
    if (ctx.is("state", "search") || ctx.is("state", "new-task")) {
      await play.find("[data-slot=sidebar-inset]")
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: ctx.is("state", "search") ? "k" : "c",
          ctrlKey: ctx.is("state", "search"),
          bubbles: true,
          cancelable: true,
        }),
      )
      await play.wait(200)
      return
    }
    if (ctx.is("state", "phone-sidebar")) await play.click("[data-slot=sidebar-inset] [data-sidebar=trigger]")
  },
})
