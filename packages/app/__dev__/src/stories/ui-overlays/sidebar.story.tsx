import {
  IconCheckbox,
  IconDots,
  IconFolder,
  IconInbox,
  IconPlus,
  IconRobot,
  IconSearch,
  IconSettings,
  IconStack2,
} from "@tabler/icons-react"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  SidebarTrigger,
} from "@ren/ui/sidebar"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const pages = [
  { label: "Inbox", icon: IconInbox, badge: "3" },
  { label: "Tasks", icon: IconCheckbox, badge: "" },
  { label: "Agents", icon: IconRobot, badge: "" },
  { label: "Automations", icon: IconStack2, badge: "" },
] as const

const spaces = ["General", "Growth", "Support", "Software Factory", "QA personal"] as const

const chats = [
  "Retry webhook deliveries that fail with a 5xx",
  "Plan the Q3 billing migration",
  "Why is the brain reconnect loop dropping messages?",
  "Draft release notes for 1.7",
  "Review PR #663",
  "Summarise yesterday’s support tickets",
] as const

export default story({
  title: "Sidebar",
  section: "Shell",
  description:
    "The shell's left column (app, space and settings sidebars) built from SidebarProvider, Sidebar, SidebarHeader, SidebarInput, SidebarContent, SidebarGroup, SidebarGroupLabel, SidebarGroupAction, SidebarGroupContent, SidebarMenu, SidebarMenuItem, SidebarMenuButton, SidebarMenuAction, SidebarMenuBadge, SidebarMenuSub, SidebarMenuSubItem, SidebarMenuSubButton, SidebarSeparator, SidebarFooter, SidebarRail, SidebarInset and SidebarTrigger. Below 768px it becomes a sheet.",
  source: ["packages/ui/src/components/sidebar.tsx"],
  dropped:
    "Data and Account (the app's sidebars feed it; they have their own stories). Dragging the rail to resize is a pointer gesture the panel cannot hold; the width is a control instead.",
  overlay: true,
  width: 1280,
  height: 800,
  controls: {
    state: control.state([
      { value: "expanded", label: "Expanded" },
      { value: "collapsed", label: "Collapsed" },
      { value: "tooltip", label: "Collapsed, a row's tooltip showing" },
      { value: "mobile", label: "Mobile sheet open (needs a width under 768)" },
    ]),
    variant: control.select("Variant", ["inset", "sidebar", "floating"], "inset"),
    collapsible: control.select("Collapsible", ["icon", "offcanvas", "none"], "icon"),
    side: control.select("Side", ["left", "right"], "left"),
    width: control.select(
      "Width",
      [
        { value: "default", label: "Default (16rem)" },
        { value: "200", label: "Dragged to the minimum (200px)" },
        { value: "420", label: "Dragged to the maximum (420px)" },
      ],
      "default",
    ),
    search: control.boolean("Search field (SidebarInput)", false),
    groupAction: control.boolean("Group action (+)", true),
    badges: control.boolean("Badges", true),
    menuAction: control.boolean("Row action on hover (⋯)", true),
    sub: control.boolean("Sub-menu under the active space", true),
    footer: control.boolean("Footer", true),
    space: control.text("Active space name", "Engineering"),
    chat: control.text("First chat title", chats[0]),
    count: control.quantity("Chats", 6, [0, 1, 6, 60]),
  },
  presets: [
    { label: "App sidebar (inset, icon)", values: {} },
    { label: "Settings sidebar (with search)", values: { search: true, sub: false, badges: false } },
    { label: "Collapsed to icons", values: { state: "collapsed" } },
    { label: "Floating", values: { variant: "floating" } },
    { label: "Many chats", values: { count: 60 } },
    { label: "Long names", values: { space: text.sentences, chat: text.unbreakable } },
    { label: "Right-to-left names", values: { space: shape.rtl, chat: shape.mixed } },
    { label: "Phone", values: { state: "mobile" }, width: 390, height: 760 },
  ],
  render: (ctx) => {
    const collapsed = ctx.is("state", "collapsed", "tooltip")
    const width = ctx.get("width")
    const count = ctx.number("count")
    return (
      <SidebarProvider defaultOpen={!collapsed} width={width === "default" ? undefined : Number(width)}>
        <Sidebar
          variant={ctx.get<"inset" | "sidebar" | "floating">("variant")}
          collapsible={ctx.get<"icon" | "offcanvas" | "none">("collapsible")}
          side={ctx.get<"left" | "right">("side")}
        >
          <SidebarHeader>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton size="lg" tooltip="Example">
                  <span className="flex size-8 items-center justify-center rounded-md bg-muted">E</span>
                  <span>Example</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
            {ctx.on("search") ? <SidebarInput placeholder="Search settings" aria-label="Search settings" /> : null}
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupContent>
                <SidebarMenu>
                  {pages.map((page, index) => (
                    <SidebarMenuItem key={page.label}>
                      <SidebarMenuButton isActive={index === 1} tooltip={page.label}>
                        <page.icon />
                        <span>{page.label}</span>
                      </SidebarMenuButton>
                      {ctx.on("badges") && page.badge ? <SidebarMenuBadge>{page.badge}</SidebarMenuBadge> : null}
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
            <SidebarSeparator />
            <SidebarGroup>
              <SidebarGroupLabel>Spaces</SidebarGroupLabel>
              {ctx.on("groupAction") ? (
                <SidebarGroupAction aria-label="New space">
                  <IconPlus />
                </SidebarGroupAction>
              ) : null}
              <SidebarGroupContent>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton tooltip={ctx.text("space")}>
                      <IconFolder />
                      <span>{ctx.text("space")}</span>
                    </SidebarMenuButton>
                    {ctx.on("menuAction") ? (
                      <SidebarMenuAction showOnHover aria-label="Space actions">
                        <IconDots />
                      </SidebarMenuAction>
                    ) : null}
                    {ctx.on("sub") ? (
                      <SidebarMenuSub>
                        {Array.from({ length: Math.min(count, 3) }, (_unused, index) => (
                          <SidebarMenuSubItem key={chats[index]}>
                            <SidebarMenuSubButton href="#" isActive={index === 0}>
                              <span>{index === 0 ? ctx.text("chat") : chats[index]}</span>
                            </SidebarMenuSubButton>
                          </SidebarMenuSubItem>
                        ))}
                      </SidebarMenuSub>
                    ) : null}
                  </SidebarMenuItem>
                  {spaces.map((space) => (
                    <SidebarMenuItem key={space}>
                      <SidebarMenuButton tooltip={space}>
                        <IconFolder />
                        <span>{space}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
            <SidebarGroup>
              <SidebarGroupLabel>Chats</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {Array.from({ length: count }, (_unused, index) => (
                    <SidebarMenuItem key={`chat-${index}`}>
                      <SidebarMenuButton size="sm">
                        <span>
                          {index === 0
                            ? ctx.text("chat")
                            : index < chats.length
                              ? chats[index]
                              : `${chats[index % chats.length]} (${Math.floor(index / chats.length) + 1})`}
                        </span>
                      </SidebarMenuButton>
                      {ctx.on("badges") && index === 1 ? (
                        <SidebarMenuBadge>
                          <span className="size-2 rounded-full bg-chart-3" aria-label="Needs your input" />
                        </SidebarMenuBadge>
                      ) : null}
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
          {ctx.on("footer") ? (
            <SidebarFooter>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton tooltip="Settings">
                    <IconSettings />
                    <span>Settings</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton size="lg" tooltip="Priya Raman">
                    <span className="flex size-8 items-center justify-center rounded-full bg-muted">PR</span>
                    <span>Priya Raman</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarFooter>
          ) : null}
          <SidebarRail />
        </Sidebar>
        <SidebarInset>
          <header className="flex h-12 items-center gap-2 border-b px-3">
            <SidebarTrigger />
            <IconSearch className="size-4 text-muted-foreground" />
            <span className="text-sm text-muted-foreground">Tasks</span>
          </header>
        </SidebarInset>
      </SidebarProvider>
    )
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "mobile")) await play.click("[data-sidebar=trigger]")
    if (ctx.is("state", "tooltip")) await play.hover("[data-sidebar=menu-button][data-active]")
  },
})
