import type { SessionInfo } from "@ren/client"
import { SidebarInset, SidebarProvider } from "@ren/ui/sidebar"
import { TabBar } from "../../../../src/components/tab-strip.js"
import { pending, recorded } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { ids } from "./mock.js"

const inset = "h-svh overflow-hidden md:h-[calc(100svh-(--spacing(12)))] md:mt-10 md:inset-ring md:inset-ring-border"

const hrefs = [
  `/sessions/${ids.chat}`,
  "/tasks",
  `/spaces/${ids.engineering}/agents`,
  "/settings/preferences",
  "/drive",
  "/",
  "/automations",
  "/apps",
  "/spaces",
  "/organizations/new",
] as const

const tabsOf = (ctx: Ctx) => {
  const count = ctx.number("tabs")
  const tabs = Array.from({ length: count }, (_unused, index) => ({
    id: `tab-${index}`,
    ...(index < Math.max(ctx.number("pinned"), ctx.is("state", "pinned-menu") ? 1 : 0) ? { pinned: true } : {}),
    stack: { entries: [hrefs[index % hrefs.length] ?? "/"], index: 0 },
  }))
  return { tabs, active: Math.min(ctx.number("active"), Math.max(0, count - 1)) }
}

export default story({
  title: "Tab bar",
  section: "Shell",
  description:
    "The browser-like tab strip over the page when Preferences > Layout is Tabs (TabBar): one tab per page with its icon and title (a chat's title from GET /sessions/:id, a space's name from GET /spaces), pinned tabs as icons, a close button on hover, a context menu, drag to reorder and Alt+T / Alt+W / Alt+1–9. Tabs are kept per window in local storage.",
  source: ["packages/app/src/components/tab-strip.tsx"],
  dropped:
    "Hidden under 768px (md): the bar is not drawn on phones. The 'Link copied' and 'Could not copy link' toasts: the clipboard does not answer inside the workbench, so neither shows.",
  overlay: true,
  width: 1280,
  height: 360,
  at: (ctx) => tabsOf(ctx).tabs[tabsOf(ctx).active]?.stack.entries[0] ?? "/",
  controls: {
    tabs: control.quantity("Tabs", 6, [1, 6, 10, 30]),
    pinned: control.number("Pinned tabs", 0, { min: 0, max: 10, presets: [0, 1, 3] }),
    active: control.number("Active tab (from 0)", 1, { min: 0, max: 29, presets: [0, 1, 5] }),
    sidebar: control.select("Sidebar", ["expanded", { value: "collapsed", label: "Collapsed to icons" }], "expanded"),
    state: control.state([
      { value: "idle", label: "Nothing open" },
      { value: "menu", label: "Context menu on a tab" },
      { value: "pinned-menu", label: "Context menu on a pinned tab" },
      { value: "dragging", label: "Dragging a tab" },
    ]),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Chat title still loading: 'New chat'" },
    ]),
    title: control.text("Chat title", "Branch name slugify function with tests"),
    space: control.text("Space name", "Engineering"),
  },
  presets: [
    {
      label: "Thirty tabs",
      values: { tabs: 30, active: 20 },
      note: "Every tab shrinks to its icon: no title is readable, and the only way to tell two chats apart is to hover them.",
    },
    { label: "Long titles", values: { title: text.sentences, space: text.unbreakable } },
    { label: "Right-to-left", values: { title: shape.rtl, space: shape.mixed } },
    { label: "Pinned and collapsed", values: { pinned: 3, sidebar: "collapsed", state: "pinned-menu" } },
  ],
  storage: (ctx) => ({ "shell.window-tabs.last.v1": tabsOf(ctx) }),
  api: (ctx) => ({
    "GET /sessions/:id": ctx.is("data", "loading")
      ? pending
      : async () => ({ ...(await recorded<SessionInfo>(`GET /sessions/${ids.chat}`)), title: ctx.text("title") }),
    "GET /spaces": async () => {
      const body = await recorded<{ items: Array<{ id: string; name: string }> }>("GET /spaces?page=1&pageSize=100")
      return {
        ...body,
        items: body.items.map((space) =>
          space.id === ids.engineering ? { ...space, name: ctx.text("space") } : space,
        ),
      }
    },
  }),
  render: (ctx) => (
    <SidebarProvider defaultOpen={!ctx.is("sidebar", "collapsed")}>
      <TabBar />
      <SidebarInset className={inset} />
    </SidebarProvider>
  ),
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle") return
    const tabs = [...document.querySelectorAll<HTMLElement>("[data-tab-strip=tab]")]
    await play.find("[data-tab-strip=tab]")
    const all = tabs.length > 0 ? tabs : [...document.querySelectorAll<HTMLElement>("[data-tab-strip=tab]")]
    const target =
      state === "pinned-menu"
        ? all.find((tab) => tab.dataset["pinned"] !== undefined)
        : all.find((tab) => tab.dataset["pinned"] === undefined)
    if (!target) throw new Error("play: no matching tab")
    if (state === "dragging") {
      target.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: new DataTransfer() }))
      await play.wait(100)
      return
    }
    const box = target.getBoundingClientRect()
    target.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: box.left + 20,
        clientY: box.top + 10,
      }),
    )
    await play.wait(150)
  },
})
