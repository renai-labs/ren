import { SidebarInset, SidebarProvider } from "@ren/ui/sidebar"
import { SettingsSidebar, settingsSections } from "../../../../src/components/settings-sidebar.js"
import { account } from "../../kit/account.js"
import { pending } from "../../kit/mock/fetch.js"
import { control, story } from "../../kit/story.js"

const inset = "h-svh overflow-hidden md:h-[calc(100svh-1rem)] md:shadow-none md:inset-ring md:inset-ring-border"

export default story({
  title: "Settings sidebar",
  section: "Shell",
  description:
    "The sidebar on every /settings page (SettingsSidebar): brand Header, Back to app, a search field (focused with /) that filters the rows, then the Personal and Organization Sections from settingsSections and the shared Footer. Admin-only rows depend on POST /auth/organization/has-permission.",
  source: ["packages/app/src/components/settings-sidebar.tsx"],
  dropped:
    "Quantity and Content: the rows and their labels are fixed in code. The Footer's menus are in the App sidebar story.",
  overlay: true,
  width: 1024,
  height: 800,
  at: (ctx) => `/settings/${ctx.get("current")}`,
  controls: {
    current: control.select(
      "Current page",
      settingsSections.flatMap((group) => group.items.map((item) => ({ value: item.id, label: item.label }))),
      "preferences",
    ),
    account: control.account([
      { value: "admin", label: "Admin: every row" },
      { value: "member", label: "Member: no admin rows" },
      {
        value: "checking",
        label: "Permission still loading",
        note: "Until the permission check answers, the admin rows are hidden, then appear: the list grows under the pointer.",
      },
    ]),
    sidebar: control.select("Sidebar", ["expanded", { value: "collapsed", label: "Collapsed to icons" }], "expanded"),
    state: control.state([
      { value: "idle", label: "Not searching" },
      { value: "search", label: "Search matches some rows ('me')" },
      { value: "no-match", label: "Search matches nothing" },
      { value: "focused", label: "Search focused with /" },
    ]),
  },
  presets: [
    { label: "Member searching", values: { account: "member", state: "search" } },
    { label: "Collapsed on Billing", values: { sidebar: "collapsed", current: "billing" } },
  ],
  api: (ctx) => ({
    ...(ctx.is("account", "member") ? account.member : {}),
    ...(ctx.is("account", "checking") ? { "POST /auth/organization/has-permission": pending } : {}),
  }),
  render: (ctx) => (
    <SidebarProvider defaultOpen={!ctx.is("sidebar", "collapsed")}>
      <SettingsSidebar onSearch={() => undefined} />
      <SidebarInset className={inset} />
    </SidebarProvider>
  ),
  play: async (ctx, play) => {
    const field = 'input[aria-label="Search settings"]'
    if (ctx.is("state", "search")) await play.type("me", field)
    if (ctx.is("state", "no-match")) await play.type("zzzz", field)
    if (ctx.is("state", "focused")) {
      await play.find(field)
      document.body.focus()
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true }))
      await play.wait(100)
    }
  },
})
