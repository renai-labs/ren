import { useState, type ReactNode } from "react"
import { IconChecklist } from "@tabler/icons-react"
import { SidebarMenu, SidebarProvider } from "@ren/ui/sidebar"
import type { SpaceInfo } from "@ren/client"
import {
  Header,
  NavRow,
  Section,
  SpaceEntry,
  ChatsList,
  Footer,
  useChatFilters,
} from "../../../../src/components/sidebar-parts.js"
import { SearchDialog } from "../../../../src/components/search-dialog.js"
import { SpacesList } from "../../../../src/components/sidebar-spaces.js"
import { useRecorded } from "../../kit/data.js"
import { fail, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { ids, meHandler, organizationsHandler, sessionsHandler, spacesOf } from "./mock.js"
const source = ["packages/app/src/components/sidebar-parts.tsx"],
  base = { section: "Shell", at: "/tasks", width: 264, source } as const
function Surface({ children }: { children: ReactNode }) {
  return (
    <SidebarProvider className="min-h-0">
      <div data-slot="sidebar-inner" className="w-full bg-sidebar p-2 text-sidebar-foreground">
        {children}
      </div>
    </SidebarProvider>
  )
}
function Brand({ ctx }: { ctx: Ctx }) {
  const [search, setSearch] = useState(false)
  return (
    <Surface>
      <Header onSearch={ctx.on("search") ? () => setSearch(true) : undefined} />
      <SearchDialog open={search} onOpenChange={setSearch} />
    </Surface>
  )
}
export const brand = story({
  ...base,
  title: "Sidebar brand header",
  controls: { search: control.boolean("Show search", true) },
  render: (ctx) => <Brand ctx={ctx} />,
})
export const nav = story({
  ...base,
  title: "Sidebar navigation row",
  controls: { active: control.boolean("Active route", true), label: control.text("Label", "Tasks") },
  render: (ctx) => (
    <Surface>
      <SidebarMenu>
        <NavRow to="/tasks" label={ctx.text("label")} icon={IconChecklist} active={ctx.on("active")} />
      </SidebarMenu>
    </Surface>
  ),
})
function Group({ ctx }: { ctx: Ctx }) {
  const [open, set] = useState(ctx.on("open"))
  return (
    <Surface>
      <Section label={ctx.text("label")} open={open} onToggle={ctx.on("toggle") ? () => set((v) => !v) : undefined}>
        <SidebarMenu>
          <NavRow to="/tasks" label="Tasks" icon={IconChecklist} active={false} />
        </SidebarMenu>
      </Section>
    </Surface>
  )
}
export const group = story({
  ...base,
  title: "Sidebar section header",
  controls: {
    label: control.text("Section title", "Work"),
    toggle: control.boolean("Collapsible", true),
    open: control.boolean("Expanded", true),
  },
  render: (ctx) => <Group ctx={ctx} />,
})
const name = control.text("Space name", "Engineering"),
  side = control.select("Permissions", ["admin", "member", "not-joined", "personal"])
function Entry({ ctx, admin = ctx.is("access", "admin") }: { ctx: Ctx; admin?: boolean }) {
  const [pin, set] = useState(ctx.on("pinned"))
  const rec = useRecorded<SpaceInfo>(`GET /spaces/${ctx.is("access", "personal") ? ids.personal : ids.engineering}`)
  const space = {
    ...rec,
    name: ctx.text("name"),
    canUpdate: admin,
    canArchive: admin,
    membershipId: ctx.is("access", "not-joined") ? null : rec.membershipId,
  }
  return (
    <Surface>
      <SidebarMenu>
        <SpaceEntry space={space} pinned={pin} onPin={set} path={ctx.on("active") ? `/spaces/${space.id}` : "/tasks"} />
      </SidebarMenu>
    </Surface>
  )
}
const row = {
  ...base,
  controls: {
    name,
    access: side,
    pinned: control.boolean("Pinned"),
    active: control.boolean("Active route"),
    state: control.state(["idle", "menu"]),
  },
  render: (ctx: Ctx) => <Entry ctx={ctx} />,
}
export const entry = story({
  ...row,
  title: "Sidebar space entry",
  play: async (ctx, play) => {
    if (ctx.is("state", "menu")) await play.click(`text=${ctx.text("name")} actions`)
  },
})
const overlay = {
  ...base,
  overlay: true,
  width: 780,
  height: 520,
  controls: { name, state: control.state(["open", "saving", "failed", "done"]) },
  render: (ctx: Ctx) => (
    <div className="w-64">
      <Entry ctx={ctx} admin />
    </div>
  ),
}
const write = (ctx: Ctx) =>
  ctx.is("state", "saving")
    ? pending
    : ctx.is("state", "failed")
      ? fail("ConflictError", "The space has changed.")
      : async (req: MockRequest) => ({
          ...(await recorded<SpaceInfo>(`GET /spaces/${ids.engineering}`)),
          ...(req.body && typeof req.body === "object" ? req.body : {}),
        })
export const rename = story({
  ...overlay,
  title: "Rename sidebar space dialog",
  api: (ctx) => ({ "PATCH /spaces/:id": write(ctx) }),
  play: async (ctx, play) => {
    await play.click(`text=${ctx.text("name")} actions`)
    await play.click("text=Rename")
    if (!ctx.is("state", "open")) {
      await play.type("Engineering review", "#rename-space-name")
      await play.click("text=Save name")
    }
  },
})
export const archive = story({
  ...overlay,
  title: "Archive sidebar space dialog",
  api: (ctx) => ({ "DELETE /spaces/:id": write(ctx) }),
  play: async (ctx, play) => {
    await play.click(`text=${ctx.text("name")} actions`)
    await play.click("text=Archive space")
    if (!ctx.is("state", "open")) await play.click("[data-dialog=confirm] button[data-variant=destructive]")
  },
})
export const spaces = story({
  ...base,
  title: "Sidebar spaces list",
  source: ["packages/app/src/components/sidebar-spaces.tsx"],
  controls: {
    count: control.quantity("Joined spaces", 4, [0, 1, 3, 6]),
    pinned: control.boolean("Pin Engineering"),
    name,
  },
  api: (ctx) => ({ "GET /spaces": () => spacesOf({ joined: ctx.number("count"), name: ctx.text("name") }) }),
  storage: (ctx) => ({ "sidebar.pinned.v1": ctx.on("pinned") ? [ids.engineering] : [] }),
  render: () => (
    <Surface>
      <SpacesList path="/tasks" />
    </Surface>
  ),
})
function Chats({ ctx }: { ctx: Ctx }) {
  const { filters } = useChatFilters()
  return (
    <Surface>
      <ChatsList
        path={ctx.on("selected") ? `/sessions/${ids.chat}` : "/tasks"}
        filters={filters}
        filtered={ctx.on("filtered")}
      />
    </Surface>
  )
}
export const chats = story({
  ...base,
  title: "Sidebar chats list",
  controls: {
    count: control.quantity("Chats", 4, [0, 1, 4, 33]),
    data: control.data(["loaded", "loading", "failed", "offline"]),
    selected: control.boolean("In a chat"),
    filtered: control.boolean("Filter applied"),
    busy: control.boolean("Working"),
    title: control.text("Chat title", "Release notes"),
  },
  api: (ctx) => ({
    "GET /sessions": sessionsHandler({
      data: ctx.get<"loaded" | "loading" | "failed" | "offline">("data"),
      count: ctx.number("count"),
      title: ctx.text("title"),
      busy: ctx.on("busy"),
    }),
  }),
  render: (ctx) => <Chats ctx={ctx} />,
})
export const footer = story({
  ...base,
  title: "Sidebar account footer",
  controls: {
    person: control.text("Name", "Maya Chen"),
    org: control.text("Organization", "Example"),
    count: control.quantity("Organizations", 2, [1, 2, 8]),
    state: control.state(["view", "account", "help", "log-out"]),
  },
  api: (ctx) => ({
    "GET /me": meHandler({ name: ctx.text("person"), organization: ctx.text("org") }),
    "GET /auth/organization/list": organizationsHandler({ count: ctx.number("count"), organization: ctx.text("org") }),
  }),
  render: () => (
    <Surface>
      <Footer />
    </Surface>
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "view")) return
    if (ctx.is("state", "help")) return play.click("[aria-label=Help]")
    await play.click("[data-sidebar-part=account]")
    if (ctx.is("state", "log-out")) await play.click("text=Log out")
  },
})
