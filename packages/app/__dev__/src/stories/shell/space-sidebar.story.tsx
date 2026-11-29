import type { SpaceInfo } from "@ren/client"
import { SidebarInset, SidebarProvider } from "@ren/ui/sidebar"
import { SpaceSidebar } from "../../../../src/components/space-sidebar.js"
import { fail, pending, recorded } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"
import { ids, spacesOf } from "./mock.js"

const inset = "h-svh overflow-hidden md:h-[calc(100svh-1rem)] md:shadow-none md:inset-ring md:inset-ring-border"
const sections = [
  "inbox",
  "overview",
  "tasks",
  "drive",
  "automations",
  "agents",
  "factory",
  "instructions",
  "memory",
  "permissions",
  "apps",
  "channels",
  "credentials",
  "repositories",
  "compute",
  "usage",
  "members",
  "settings",
] as const

const spaceOf = (ctx: { get: (key: string) => string }) =>
  ctx.get("space") === "personal"
    ? ids.personal
    : ctx.get("space") === "missing"
      ? "spc_01M8BC4QA84ZWS2AFJ95WW8ZZZ"
      : ids.engineering

export default story({
  title: "Space sidebar",
  section: "Shell",
  description:
    "The sidebar inside a space (SpaceSidebar): brand Header, All spaces, the space switcher, then the Work, Agents, Connections and Space groups as collapsible Sections, and the shared Footer. The space comes from GET /spaces/:id, seeded from the GET /spaces list; the open groups are a saved preference.",
  source: ["packages/app/src/components/space-sidebar.tsx"],
  dropped:
    "Switching from Members to a personal space lands on Inbox: a navigation, visible on the next page, not here. The Footer's menus are in the App sidebar story.",
  overlay: true,
  width: 1024,
  height: 800,
  at: (ctx) => {
    const section = ctx.get("current")
    return `/spaces/${spaceOf(ctx)}${section === "inbox" ? "" : `/${section}`}`
  },
  controls: {
    current: control.select("Current page", sections, "inbox"),
    space: control.select(
      "Space",
      [
        { value: "shared", label: "Engineering (shared)" },
        { value: "personal", label: "Personal space: no Members" },
        {
          value: "missing",
          label: "Not in the list yet, still loading",
          note: "The switcher shows the generic cube and 'Space' until the space loads; the Members row has no count.",
        },
      ],
      "shared",
    ),
    sidebar: control.select("Sidebar", ["expanded", { value: "collapsed", label: "Collapsed to icons" }], "expanded"),
    work: control.boolean("Work group open", true, { group: "Preferences" }),
    agents: control.boolean("Agents group open", false, { group: "Preferences" }),
    connections: control.boolean("Connections group open", false, { group: "Preferences" }),
    spaceGroup: control.boolean("Space group open", false, { group: "Preferences" }),
    state: control.state([
      { value: "idle", label: "Nothing open" },
      { value: "switcher", label: "Space switcher open" },
    ]),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      {
        value: "failed",
        label: "Spaces failed to load",
        throws: true,
        note: "The switcher reads the space list as a suspense query: a failure throws to the shell's error screen.",
      },
    ]),
    spaces: control.quantity("Spaces in the switcher", 6, [1, 6, 40]),
    members: control.quantity("Members", 5, [1, 5, 120, 9999]),
    name: control.text("Space name", "Engineering"),
  },
  presets: [
    {
      label: "Every group open, Members",
      values: { agents: true, connections: true, spaceGroup: true, current: "members" },
    },
    {
      label: "Groups closed, current page inside one",
      values: { work: false, current: "repositories" },
    },
    { label: "Long name, switcher", values: { name: text.unbreakable, state: "switcher", spaces: 40 } },
    { label: "Right-to-left name", values: { name: shape.rtl } },
    { label: "Collapsed", values: { sidebar: "collapsed", current: "agents" } },
  ],
  storage: (ctx) => ({
    "sidebar.space-groups.v1": {
      work: ctx.on("work"),
      agents: ctx.on("agents"),
      connections: ctx.on("connections"),
      space: ctx.on("spaceGroup"),
    },
  }),
  api: (ctx) => {
    const edit = (space: SpaceInfo) =>
      space.id === ids.engineering ? { ...space, name: ctx.text("name"), memberCount: ctx.number("members") } : space
    return {
      "GET /spaces/:id": ctx.is("space", "missing")
        ? pending
        : async (request: { params: Readonly<Record<string, string>> }) =>
            edit(await recorded<SpaceInfo>(`GET /spaces/${request.params["id"] ?? ids.engineering}`)),
      "GET /spaces": ctx.is("data", "failed")
        ? () => fail(500, "Spaces are unavailable right now.")
        : async () => {
            const body = await spacesOf({ joined: ctx.number("spaces") })
            return { ...body, items: body.items.map(edit) }
          },
    }
  },
  render: (ctx) => (
    <SidebarProvider defaultOpen={!ctx.is("sidebar", "collapsed")}>
      <SpaceSidebar spaceId={spaceOf(ctx)} onSearch={() => undefined} />
      <SidebarInset className={inset} />
    </SidebarProvider>
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "switcher")) await play.click("[data-sidebar-part=space-switcher]")
  },
})
