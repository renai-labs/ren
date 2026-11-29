import { Search } from "@ren/schema/search"
import { useRef, useState } from "react"
import { cn } from "cn"
import { useQuery } from "@tanstack/react-query"
import { Link, useLocation } from "@tanstack/react-router"
import {
  IconAdjustmentsHorizontal,
  IconArrowLeft,
  IconBrain,
  IconChevronLeft,
  IconChartBar,
  IconCpu,
  IconMessagesFilled,
  IconBuilding,
  IconCreditCard,
  IconKey,
  IconSearch,
  IconServer,
  IconShield,
  IconUsers,
} from "@tabler/icons-react"
import { Kbd } from "@ren/ui/kbd"
import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarInput,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@ren/ui/sidebar"
import { Footer, Header, Section, sidebarMenu, sidebarRow } from "./sidebar-parts.js"
import { canAdministerOptions } from "../lib/auth.js"
import { RouterContext } from "../lib/router-context.js"
import { Keyboard } from "../platform/keyboard.js"
import { DarkUi } from "../lib/dark-ui.js"

export const settingsSections = [
  {
    label: "Personal",
    items: [
      {
        id: "preferences",
        to: "/settings/preferences",
        label: "Preferences",
        icon: IconAdjustmentsHorizontal,
      },
    ],
  },
  {
    label: "Organization",
    items: [
      { id: "general", to: "/settings/general", label: "General", icon: IconBuilding, admin: true },
      { id: "members", to: "/settings/members", label: "Members", icon: IconUsers, admin: true },
      {
        id: "permissions",
        to: "/settings/permissions",
        label: "Permissions",
        icon: IconShield,
        admin: true,
      },
      { id: "memory", to: "/settings/memory", label: "Memory", icon: IconBrain },
      { id: "providers", to: "/settings/providers", label: "Providers", icon: IconServer },
      { id: "credentials", to: "/settings/credentials", label: "Credentials", icon: IconKey },
      { id: "channels", to: "/settings/channels", label: "Channels", icon: IconMessagesFilled },
      { id: "machines", to: "/settings/machines", label: "Machines", icon: IconCpu, admin: true },
      { id: "usage", to: "/settings/usage", label: "Usage", icon: IconChartBar, admin: true },
      { id: "billing", to: "/settings/billing", label: "Billing & plans", icon: IconCreditCard, admin: true },
    ],
  },
] as const

function SettingsMenu(props: {
  items: ReadonlyArray<(typeof settingsSections)[number]["items"][number]>
  section: string | undefined
}) {
  return (
    <SidebarMenu className={sidebarMenu}>
      {props.items.map((item) => (
        <SidebarMenuItem key={item.id}>
          <SidebarMenuButton
            className={sidebarRow}
            isActive={props.section === item.id}
            tooltip={item.label}
            render={<Link to={item.to} />}
          >
            <item.icon />
            <span>{item.label}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  )
}

export function SettingsSidebar(props: { onSearch: () => void }) {
  const { auth } = RouterContext.useRouterContext()
  const admin = useQuery(canAdministerOptions(auth)).data === true
  const section = useLocation({ select: (location) => location.pathname.split("/").at(2) })
  const [query, setQuery] = useState("")
  const search = useRef<HTMLInputElement>(null)
  const deep = DarkUi.useDarkUi()
  Keyboard.useKeyDown((event) => {
    const target = event.target
    const typing = target instanceof HTMLElement && target.closest("input, textarea, [contenteditable=true]")
    if (event.key !== "/" || typing) return
    event.preventDefault()
    search.current?.focus()
  })
  const sections = settingsSections
    .map((group) => ({
      label: group.label,
      items: group.items.filter((item) => (admin || !("admin" in item)) && Search.matches(query, item.label)),
    }))
    .filter((group) => group.items.length > 0)
  return (
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader className="gap-0 p-0">
        <Header onSearch={props.onSearch} />
        <SidebarMenu className={cn(sidebarMenu, "px-0.5")}>
          <SidebarMenuItem>
            <SidebarMenuButton
              className={sidebarRow}
              tooltip="Back to app"
              data-sidebar-part="back"
              render={<Link to="/" />}
            >
              {deep ? <IconChevronLeft /> : <IconArrowLeft />}
              <span>Back to app</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <div data-sidebar-part="settings-search" className="relative mx-0.5 mt-2 group-data-[collapsible=icon]:hidden">
          <IconSearch className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <SidebarInput
            ref={search}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            aria-label="Search settings"
            placeholder="Search settings…"
            className="border-transparent bg-muted pr-8 pl-9 dark:bg-muted"
          />
          <Kbd className="absolute top-1/2 right-2 -translate-y-1/2">/</Kbd>
        </div>
      </SidebarHeader>
      <SidebarContent>
        {sections.length === 0 ? (
          <p className="px-2.75 pt-5 text-sm text-sidebar-foreground group-data-[collapsible=icon]:hidden">
            No settings match “{query.trim()}”
          </p>
        ) : null}
        {sections.map((group) => (
          <Section key={group.label} label={group.label} className="shrink-0">
            <SettingsMenu items={group.items} section={section} />
          </Section>
        ))}
      </SidebarContent>
      <Footer />
      <SidebarRail />
    </Sidebar>
  )
}
