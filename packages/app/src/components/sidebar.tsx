import { Record } from "effect"
import { SessionTitle } from "@ren/chat"
import type { SpaceInfo } from "@ren/client"
import { ChatFilters } from "@ren/client/react"
import { Search } from "@ren/schema/search"
import {
  useRef,
  useState,
  type ComponentType,
  type PointerEventHandler,
  type ReactElement,
  type ReactNode,
} from "react"
import { ProgressRing } from "./progress-ring.js"
import { useOnboarding } from "../lib/use-onboarding.js"
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { Link, useLocation, useNavigate } from "@tanstack/react-router"
import { cn } from "cn"
import {
  IconCircleDot,
  IconCalendar,
  IconCalendarEvent,
  IconCalendarMonth,
  IconCalendarWeek,
  IconCaretDownFilled,
  IconChevronLeft,
  IconCircle,
  IconCube,
  IconHelpCircle,
  IconLogout,
  IconPlus,
  IconRocket,
  IconX,
  IconProgress,
  IconArrowFork,
  IconSearch,
  IconSelector,
} from "@tabler/icons-react"
import { Button, buttonVariants, IconButton } from "@ren/ui/button"
import { Dialog } from "@ren/ui/dialog"
import { Dropdown, DropdownActions, DropdownChoices, DropdownMenuSeparator } from "@ren/ui/dropdown-menu"
import { Kbd } from "@ren/ui/kbd"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInput,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarTrigger,
} from "@ren/ui/sidebar"
import { toast } from "@ren/ui/sonner"
import { Loading } from "@ren/ui/loading"
import { Tip } from "@ren/ui/tooltip"
import { InputField, textInput } from "./action-form.js"
import { useConfirmation } from "./confirm-dialog.js"
import { CreateOrganizationDialog } from "./create-organization-dialog.js"
import {
  FilterMenu,
  sameFilters,
  sidebarAction,
  spaceOptions,
  type FilterProperty,
  type Filters,
} from "./filter-menu.js"
import { FormDialogContent } from "./form-dialog-content.js"
import { NextPage } from "./load-more.js"
import { NewSpaceDialog } from "./new-space-dialog.js"
import { PersonAvatar } from "./person-avatar.js"
import { SpaceAvatar } from "./resource-avatar.js"
import { SpaceMenu, type SpaceActions } from "./space-menu.js"
import { Logomark } from "../icons/logomark.js"
import { sidebarIcons } from "../icons/sidebar.js"
import { canAdministerOptions, organizationsOptions } from "../lib/auth.js"
import { ChatQueries } from "../lib/chat-queries.js"
import { resetSession } from "../lib/chat.js"
import { allSpaces, chatLink, helpLinks, iconOnly, navItems, pages, settings, spaceLink } from "../lib/navigation.js"
import { settingsPages, spacePages } from "../lib/page-layout.js"
import { Preference } from "../lib/preference.js"
import { RouterContext } from "../lib/router-context.js"
import { ChatDot } from "./status-dot.js"
import { origins } from "../lib/sessions.js"
import { SidebarPreferences } from "../lib/sidebar-preferences.js"
import { usePinnedSpaces } from "../lib/use-pinned-spaces.js"
import { useMe } from "../lib/use-me.js"
import { useSignOut } from "../lib/use-sign-out.js"
import { isJoined, useSpaces, useSpaceUpdate } from "../lib/use-spaces.js"
import { Keyboard } from "../platform/keyboard.js"
import { Platform } from "../platform/platform.js"

const menuButton =
  "h-(--ui-row) gap-(--ui-space-sm) px-(--ui-gutter) py-0 ui-label ui-leading-tight text-sidebar-foreground not-in-data-[collapsible=icon]:ui-interactive not-data-active:hover:bg-(--ui-hover) not-data-active:hover:text-(--ui-text-2) not-data-active:active:bg-(--ui-hover) not-data-active:active:text-(--ui-text-2)"

const focusRing = "focus-visible:ring-0 focus-visible:ui-focus-inset"

const sidebarRow = cn(
  menuButton,
  focusRing,
  "group-data-[collapsible=icon]:not-data-active:text-sidebar-foreground/75 group-has-[[data-sidebar=menu-badge]:not(:empty)]/menu-item:pe-(--ui-space-5xl) [&_svg]:size-(--ui-icon-sm) group-data-[collapsible=icon]:[&_svg]:size-5",
)

const menuBadge =
  "empty:hidden right-(--ui-gutter) h-(--ui-icon-xl) -translate-y-1/2 ui-text-mini ui-weight-normal peer-hover/menu-button:text-sidebar-foreground peer-data-[size=default]/menu-button:top-1/2 peer-data-active/menu-button:text-sidebar-foreground"

const iconButton =
  "size-8 active:not-aria-[haspopup]:scale-100 group-data-[collapsible=icon]:size-9 group-data-[collapsible=icon]:[&_svg]:size-5 [&_svg]:size-4.5"

const footerButton = cn(
  iconButton,
  "border-0 transition-[background-color,color] [--button-open-ink:var(--ui-text-2)] [--button-open:var(--ui-hover)]",
)

const searchTip = (
  <>
    Search <Kbd>{/Mac|iPhone|iPad/u.test(navigator.userAgent) ? "⌘K" : "Ctrl+K"}</Kbd>
  </>
)

const switchChoice = (item: { id: string; name: string }, icon: ReactElement) => ({
  value: item.id,
  label: item.name,
  icon,
})

function OnboardingRow() {
  const onboarding = useOnboarding()
  const dismiss = RouterContext.useAction((api) => api.onboarding.dismiss)
  const here = useLocation({ select: (location) => location.pathname === "/settings/onboarding" })
  const progress = onboarding?.shown
  return !here && onboarding?.info.personal.dismissedAt === null && progress && progress.done < progress.total ? (
    <SidebarMenuItem className="flex items-center">
      <SidebarMenuButton className={sidebarRow} tooltip="Onboarding" render={<Link to="/settings/onboarding" />}>
        <ProgressRing done={progress.done} total={progress.total} className="size-4" />
        <span>Onboarding</span>
        <span className="ml-auto tabular-nums">
          {progress.done}/{progress.total}
        </span>
      </SidebarMenuButton>
      <IconButton
        icon={IconX}
        aria-label="Hide onboarding"
        className="group-data-[collapsible=icon]:hidden"
        disabled={dismiss.isPending}
        onClick={() =>
          dismiss.mutate(
            { checklist: "personal" },
            {
              onSuccess: () =>
                toast.success("Onboarding hidden", { description: "Open it any time from your account menu." }),
              onError: () => toast.error("Couldn’t hide onboarding", { duration: Infinity }),
            },
          )
        }
      />
    </SidebarMenuItem>
  ) : null
}

function SidebarFrame(props: {
  onSearch: () => void
  back?: { to: "/" | "/spaces"; label: string }
  switcher?: ReactNode
  search?: ReactNode
  children: ReactNode
}) {
  const back = props.back
  const { auth, queryClient } = RouterContext.useRouterContext()
  const platform = Platform.usePlatform()
  const navigate = useNavigate()
  const signOut = useSignOut()
  const { user, organization } = useMe()
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [logOut, logOutDialog] = useConfirmation(() => ({
    confirmation: { title: "Log out?", description: "You’ll need to sign in again to access Ren.", action: "Log out" },
    onConfirm: signOut,
  }))
  const listed = useQuery({ ...organizationsOptions(auth), enabled: switcherOpen }).data ?? []
  const organizations = listed.some((org) => org.id === organization.id) ? listed : [organization, ...listed]
  const userName = user.name || user.email
  const switchTo = async (organizationId: string) => {
    if (organizationId === organization.id) return
    const result = await auth.organization.setActive({ organizationId })
    if (result.error !== null)
      return void toast.error("Couldn’t switch organization", { description: result.error.message ?? undefined })
    resetSession(queryClient)
    await navigate({ to: "/" })
  }
  const account = (
    <SidebarMenuButton
      size="lg"
      data-sidebar-part="account"
      className={cn(
        menuButton,
        focusRing,
        "group/user h-(--ui-toolbar) min-w-0 flex-1 ps-(--ui-space-sm) pe-(--ui-gutter) group-data-[collapsible=icon]:justify-center data-popup-open:bg-(--ui-hover) group-data-[collapsible=icon]:data-popup-open:bg-sidebar-accent hover:data-popup-open:bg-(--ui-hover) not-in-data-[collapsible=icon]:[&_[data-slot=avatar]]:size-(--ui-icon-xl) [&>svg]:size-(--ui-icon-sm) [&>svg]:text-sidebar-foreground",
      )}
      tooltip={`${userName} · ${organization.name}`}
      aria-label={`Switch organization (current: ${organization.name})`}
    >
      <PersonAvatar name={userName} image={user.image} size={7} />
      <span className="flex min-w-0 flex-1 flex-col text-start leading-tight group-data-[collapsible=icon]:hidden">
        <span className="truncate ui-label ui-leading-tight tracking-normal ui-ink-secondary">{userName}</span>
        <span className="truncate ui-caption ui-leading-tight ui-weight-normal">{organization.name}</span>
      </span>
      <IconSelector className="text-sidebar-foreground opacity-0 transition-opacity group-hover/user:opacity-100 group-focus-visible/user:opacity-100 group-data-popup-open/user:opacity-100 group-data-[collapsible=icon]:hidden" />
    </SidebarMenuButton>
  )
  const help = (
    <Dropdown
      trigger={<IconButton size="icon" className={footerButton} aria-label="Help" icon={IconHelpCircle} />}
      side="top"
      align="end"
      className="w-48"
    >
      <DropdownActions
        items={helpLinks.map((link) => ({
          label: link.label,
          icon: <link.icon />,
          onClick: () => platform.openExternal(link.url),
        }))}
      />
    </Dropdown>
  )
  return (
    <Sidebar>
      <SidebarHeader className={back ? "gap-0 p-0" : "p-0"}>
        <div className="mb-(--ui-gutter) flex h-(--ui-header) items-center gap-(--ui-space-xs) ps-(--ui-space-2xs) group-data-[collapsible=icon]:mt-1 group-data-[collapsible=icon]:mb-3.5 group-data-[collapsible=icon]:h-auto group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:gap-1 group-data-[collapsible=icon]:px-0.5">
          <span
            aria-hidden
            className="flex h-(--ui-ctl) w-(--ui-ctl-sm) shrink-0 items-center justify-center ui-ink-primary group-data-[collapsible=icon]:size-9 group-data-[collapsible=icon]:text-sidebar-foreground"
          >
            <Logomark className="size-(--ui-icon) group-data-[collapsible=icon]:size-4.5" />
          </span>
          <span className="flex-1 ui-text-small font-semibold tracking-normal ui-ink-primary group-data-[collapsible=icon]:hidden">
            Ren
          </span>
          <span data-sidebar-part="search" className="group-data-[collapsible=icon]:hidden">
            <Tip label={searchTip}>
              <Button
                variant="ghost"
                size="icon"
                className="border-0 transition-[background-color,color]"
                aria-label="Search"
                onClick={props.onSearch}
              >
                <IconSearch data-weight="heavy" />
              </Button>
            </Tip>
          </span>
          <Tip label="Toggle sidebar">
            <SidebarTrigger className={cn(iconButton, "hidden group-data-[collapsible=icon]:flex")} />
          </Tip>
        </div>
        {back ? (
          <SidebarMenu>
            <NavRow
              {...back}
              icon={IconChevronLeft}
              className="not-in-data-[collapsible=icon]:[&_svg]:text-sidebar-foreground"
            />
            {props.switcher ? (
              <SidebarMenuItem className="group-data-[collapsible=icon]:hidden">{props.switcher}</SidebarMenuItem>
            ) : null}
          </SidebarMenu>
        ) : null}
        {props.search}
      </SidebarHeader>
      <SidebarContent className={props.search ? undefined : "scrollbar-thin overflow-y-auto overscroll-contain"}>
        {props.children}
      </SidebarContent>
      <SidebarFooter data-sidebar-part="footer" className="gap-1 p-0 pt-(--ui-space-xs)">
        <SidebarMenu>
          <OnboardingRow />
          <NavRow {...settings} className={iconOnly} />
          <SidebarMenuItem className="flex items-center gap-0.5">
            <Dropdown
              root={{ open: switcherOpen, onOpenChange: setSwitcherOpen }}
              trigger={account}
              side="top"
              className="w-60"
            >
              <DropdownChoices
                heading="Organizations"
                value={organization.id}
                onChange={(id) => void switchTo(id)}
                choices={organizations.map((org) =>
                  switchChoice(org, <PersonAvatar name={org.name} image={org.logo} />),
                )}
              />
              <DropdownMenuSeparator />
              <DropdownActions
                items={[
                  {
                    label: "Onboarding",
                    icon: <IconRocket />,
                    onClick: () => void navigate({ to: "/settings/onboarding" }),
                  },
                  { label: "Create organization", icon: <IconPlus />, onClick: () => setCreating(true) },
                  { label: "Log out", icon: <IconLogout />, onClick: () => logOut(true) },
                ]}
              />
            </Dropdown>
            <CreateOrganizationDialog open={creating} onOpenChange={setCreating} />
            {logOutDialog}
            <div
              data-sidebar-part="help-settings"
              className="flex shrink-0 gap-(--ui-space-2xs) group-data-[collapsible=icon]:hidden"
            >
              {help}
              <Link
                to={settings.to}
                aria-label={settings.label}
                className={buttonVariants({ variant: "ghost", size: "icon", className: footerButton })}
              >
                <settings.icon />
              </Link>
            </div>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}

type NavItem = {
  label: string
  icon?: ComponentType
  onPointerEnter?: PointerEventHandler<HTMLElement>
  active?: boolean
  className?: string | undefined
  badge?: ReactElement | undefined
} & ({ to: string } | { render?: ReactElement; onClick?: () => void })

function NavRow(props: NavItem) {
  return (
    <SidebarMenuItem className={props.className}>
      <SidebarMenuButton
        {...(props.icon ? { tooltip: props.label } : {})}
        className={sidebarRow}
        render={"to" in props ? <Link to={props.to} /> : props.render}
        onPointerEnter={props.onPointerEnter}
        onClick={"to" in props ? undefined : props.onClick}
        isActive={props.active ?? false}
      >
        {props.icon ? <props.icon /> : null}
        <span>{props.label}</span>
      </SidebarMenuButton>
      {props.badge}
    </SidebarMenuItem>
  )
}

function useSections<T extends Record.ReadonlyRecord<string, boolean>>(preference: Preference.Info<T>) {
  const [open, setOpen] = Preference.useSetting(preference)
  return (id: keyof T & string) => ({
    label: id.charAt(0).toUpperCase() + id.slice(1),
    open: open[id],
    onToggle: () => setOpen({ ...open, [id]: !open[id] }),
  })
}

type SectionProps = {
  label: string
  open?: boolean | undefined
  onToggle?: (() => void) | undefined
  actions?: ReactNode
  className?: string | undefined
} & ({ children: ReactNode } | { items: readonly (NavItem & { id: string })[]; current: string | undefined })

function Section(props: SectionProps) {
  const rows = "items" in props
  const content = rows ? (
    <SidebarMenu aria-label={props.onToggle ? props.label : undefined}>
      {props.items.map((item) => {
        const active = item.id === props.current
        const className = props.open === false && !active ? iconOnly : item.className
        return <NavRow key={item.id} {...item} active={active} className={className} />
      })}
    </SidebarMenu>
  ) : (
    props.open !== false && props.children
  )
  return (
    <SidebarGroup
      className={cn(
        "px-0.5 pt-(--sidebar-section-gap) pb-0 group-not-data-mobile:px-0",
        rows && "shrink-0",
        props.className,
      )}
    >
      <div
        data-sidebar-part="section-head"
        className="mb-px flex h-(--ui-row) shrink-0 items-center pr-(--ui-space-xs) group-data-[collapsible=icon]:hidden"
      >
        {props.onToggle ? (
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={props.open}
            onClick={props.onToggle}
            className="h-auto justify-start p-0 active:not-aria-[haspopup]:scale-100"
          >
            {props.label}
            <IconCaretDownFilled
              aria-hidden
              data-sidebar-part="caret"
              className="-rotate-90 transition-transform duration-150 ease-out group-aria-expanded/button:rotate-0 motion-reduce:transition-none"
            />
          </Button>
        ) : (
          <span className="inline-flex items-center">{props.label}</span>
        )}
        <span className="ml-auto flex items-center">{props.actions}</span>
      </div>
      {content}
    </SidebarGroup>
  )
}

const spaceAction =
  "text-sidebar-foreground hover:bg-transparent hover:text-sidebar-foreground focus-visible:border-transparent focus-visible:ring-0 active:not-aria-[haspopup]:scale-100 aria-expanded:bg-transparent"

function SpaceEntry(props: SpaceActions & { path: string }) {
  const navigate = useNavigate()
  const [renaming, setRenaming] = useState(false)
  const space = props.space
  const update = useSpaceUpdate(space.id)
  const rename = (name: string) =>
    update.save({ name }, { onSaved: () => setRenaming(false), failure: "Could not rename the space" })
  const active = props.path.startsWith(`/spaces/${space.id}`)
  const destination = spaceLink(space.id)
  const sidebar = {
    className: spaceAction,
    rename: () => setRenaming(true),
    settings: () => navigate({ to: "/spaces/$spaceId/settings", params: destination.params }),
  }
  return (
    <SidebarMenuItem>
      <div
        data-active={active || undefined}
        className="group/space relative flex items-center rounded-md not-data-active:hover:bg-(--ui-hover) has-focus-visible:ui-focus-inset data-active:bg-sidebar-accent"
      >
        <SidebarMenuButton
          className={cn(
            menuButton,
            "min-w-0 flex-1 group-focus-within/space:pe-16 group-hover/space:pe-16 focus-visible:ring-0 pointer-coarse:pe-16 group-has-[[data-popup-open]]/space:pe-16 data-active:bg-transparent data-active:hover:bg-transparent data-active:active:bg-transparent [&_svg]:size-(--ui-icon-sm)",
          )}
          isActive={active}
          render={<Link {...destination} />}
        >
          <SpaceAvatar space={space} inline className="size-(--ui-icon-sm) shrink-0 rounded-sm" />
          <span className="min-w-0 flex-1 truncate">{space.name}</span>
        </SidebarMenuButton>
        <span className="absolute inset-y-0 right-0 flex items-center pr-1 transition-opacity duration-150 ease-out pointer-fine:opacity-0 pointer-fine:group-focus-within/space:opacity-100 pointer-fine:group-hover/space:opacity-100 pointer-fine:has-data-popup-open:opacity-100">
          {isJoined(space) ? (
            <Link
              to="/"
              search={destination.params}
              aria-label={`New chat in ${space.name}`}
              className={buttonVariants({ variant: "ghost", size: "icon-sm", className: spaceAction })}
            >
              <IconPlus data-weight="heavy" />
            </Link>
          ) : null}
          <SpaceMenu {...props} sidebar={sidebar} />
        </span>
      </div>
      <Dialog open={renaming} onOpenChange={setRenaming}>
        <FormDialogContent
          title="Rename space"
          description={`Change the name of ${space.name}.`}
          submit="Save name"
          pending={update.pending}
          onSubmit={(_, read) => rename(read("name"))}
        >
          <InputField label="Name" id="rename-space-name" name="name" defaultValue={space.name} required />
        </FormDialogContent>
      </Dialog>
    </SidebarMenuItem>
  )
}

const rangeIcons = { today: IconCalendarEvent, week: IconCalendarWeek, month: IconCalendarMonth } as const

const chatProperties: FilterProperty[] = [
  {
    key: "status",
    label: "Status",
    any: "Any",
    icon: IconCircleDot,
    options: ChatFilters.statuses.map((status) => ({
      ...status,
      icon: status.value === "busy" ? IconProgress : IconCircle,
    })),
  },
  { key: "origin", label: "Started from", any: "Anywhere", icon: IconArrowFork, options: [...origins] },
  {
    key: "updated",
    label: "Updated",
    any: "Any time",
    icon: IconCalendar,
    single: true,
    options: ChatFilters.updated.map((range) => ({
      value: range.value,
      label: range.label,
      icon: rangeIcons[range.value],
    })),
  },
]

export function useChatOptions(filters: Filters = {}) {
  const { client } = RouterContext.useRouterContext()
  return ChatQueries.sidebar(client, useMe().user.id, filters)
}

function ChatsList(props: { path: string; filters: Filters; filtered: boolean }) {
  const chatPages = useInfiniteQuery({ ...useChatOptions(props.filters), placeholderData: keepPreviousData })
  const chats = chatPages.data?.pages.flatMap((page) => page.items) ?? []
  const empty = props.filtered ? "No chats match these filters" : "No chats yet"
  const status = chatPages.isError ? "Couldn’t load chats" : empty
  return (
    <SidebarGroupContent className="pb-2">
      <SidebarMenu>
        {!chats.length ? (
          <li className="flex h-8 items-center pl-2.25 text-sm text-sidebar-foreground">
            {chatPages.isPending ? <Loading label="Loading chats">Recent conversation</Loading> : status}
          </li>
        ) : null}
        {chats.map((chat) => (
          <NavRow
            key={chat.id}
            label={SessionTitle.display(chat.title)}
            active={props.path === `/sessions/${chat.id}`}
            render={<Link {...chatLink(chat.id)} />}
            badge={
              <SidebarMenuBadge className={menuBadge}>
                <ChatDot chat={chat} />
              </SidebarMenuBadge>
            }
          />
        ))}
      </SidebarMenu>
      <NextPage list={chatPages} />
    </SidebarGroupContent>
  )
}

export function AppSidebar(props: { onSearch: () => void }) {
  const path = useLocation({ select: (location) => location.pathname })
  const section = useSections(SidebarPreferences.sections)
  const spaces = useSpaces().joined
  const pins = usePinnedSpaces()
  const [creating, setCreating] = useState(false)
  const [defaults, save] = Preference.useSetting(SidebarPreferences.chatFilters)
  const [filters, setFilters] = useState<Filters>(defaults)
  const filterMenu = (
    <FilterMenu
      label="Filter chats"
      trigger="sidebar"
      properties={[
        { key: "space", label: "Space", any: "All spaces", icon: IconCube, options: spaceOptions(spaces) },
        ...chatProperties,
      ]}
      value={filters}
      onChange={setFilters}
      defaults={defaults}
      onSaveDefaults={() => save(filters)}
    />
  )
  return (
    <SidebarFrame {...props}>
      <SidebarGroup className="shrink-0 px-0.5 py-0 group-not-data-mobile:px-0">
        <SidebarMenu>
          {pages.map((page) => (
            <NavRow
              key={page.to}
              to={page.to}
              label={page.label}
              {...sidebarIcons[page.to]}
              active={page.to === "/" ? path === "/" : path.startsWith(page.to)}
            />
          ))}
        </SidebarMenu>
      </SidebarGroup>
      <Section
        actions={
          <Tip label="Add space">
            <IconButton
              icon={IconPlus}
              aria-label="Add space"
              className={sidebarAction}
              onClick={() => setCreating(true)}
            />
          </Tip>
        }
        {...section("spaces")}
        className="shrink-0 group-data-[collapsible=icon]:hidden"
      >
        <section aria-label="Sidebar spaces">
          <SidebarMenu>
            {pins.visible().map((space) => (
              <SpaceEntry
                key={space.id}
                space={space}
                path={path}
                pinned={pins.isPinned(space.id)}
                onPin={(on) => pins.pin([space], { on })}
              />
            ))}
          </SidebarMenu>
        </section>
      </Section>
      <NewSpaceDialog open={creating} onOpenChange={setCreating} />
      <Section
        actions={filterMenu}
        {...section("chats")}
        className="min-h-0 flex-1 group-data-[collapsible=icon]:hidden"
      >
        <div className="min-h-0 flex-1 scrollbar-thin overflow-y-auto overscroll-contain mask-b-from-95%">
          <ChatsList path={path} filters={filters} filtered={!sameFilters(filters, defaults)} />
        </div>
      </Section>
    </SidebarFrame>
  )
}

type Page = keyof typeof spacePages
const route = (id: Page) => (id === "inbox" ? ("/spaces/$spaceId" as const) : (`/spaces/$spaceId/${id}` as const))
const spaceItem = navItems(spacePages)
const spaceGroups = Record.toEntries({
  work: ["inbox", "tasks", "drive", "automations"],
  agents: ["agents", "factory", "instructions", "memory", "permissions"],
  connections: ["apps", "channels", "credentials", "repositories"],
  space: ["usage", "members", "settings"],
} as const)
const spacePageIds = Record.keys(spacePages)

const shows = (id: Page, space: SpaceInfo | undefined) => id !== "members" || space?.kind !== "private"

export function SpaceSidebar(props: { spaceId: string; onSearch: () => void }) {
  const navigate = useNavigate()
  const spaces = useSpaces()
  const value = useLocation({ select: (location) => location.pathname.split("/").at(3) })
  const space = useQuery(RouterContext.useDetail((api) => api.space, props.spaceId)).data
  const current = spacePageIds.find((page) => page === value) ?? "inbox"
  const section = useSections(SidebarPreferences.spaceGroups)
  const params = { spaceId: props.spaceId }
  const name = space?.name ?? "Space"
  const switcher = (
    <Dropdown
      trigger={
        <SidebarMenuButton
          className={cn(sidebarRow, "[&>svg:first-child]:m-0 [&>svg:first-child]:text-sidebar-accent-foreground")}
          tooltip={space?.name ?? "Switch space"}
          data-sidebar-part="space-switcher"
          aria-label={`Switch space (current: ${name})`}
        >
          <SpaceAvatar
            space={space ?? { kind: "shared", icon: null }}
            inline
            className="mx-1.25 my-0.75 size-4.5 rounded-sm"
          />
          <span className="flex-1 truncate">{name}</span>
          <IconSelector className="text-sidebar-foreground group-data-[collapsible=icon]:hidden" />
        </SidebarMenuButton>
      }
      className="w-(--anchor-width) min-w-56"
    >
      <DropdownChoices
        heading="Spaces"
        value={props.spaceId}
        onChange={(spaceId) => {
          const to = route(shows(current, spaces.space(spaceId)) ? current : "inbox")
          void navigate({ to, params: { spaceId } })
        }}
        choices={spaces.joined.map((each) =>
          switchChoice(each, <SpaceAvatar space={each} inline className="size-4 rounded-sm" />),
        )}
      />
    </Dropdown>
  )
  return (
    <SidebarFrame onSearch={props.onSearch} back={allSpaces} switcher={switcher}>
      {spaceGroups.map(([group, ids]) => (
        <Section
          key={group}
          {...section(group)}
          current={current}
          items={ids
            .filter((id) => shows(id, space))
            .map((id) =>
              spaceItem(id, {
                render: <Link to={route(id)} params={params} />,
                badge:
                  id === "members" && space ? (
                    <SidebarMenuBadge className={menuBadge}>{space.memberCount}</SidebarMenuBadge>
                  ) : undefined,
              }),
            )}
        />
      ))}
    </SidebarFrame>
  )
}

const setting = navItems(settingsPages)
const links = (...ids: Parameters<typeof setting>[0][]) => ids.map((id) => setting(id, { to: `/settings/${id}` }))
const sharedSettings = [
  { label: "Personal", items: links("preferences", "onboarding") },
  { label: "Organization", items: links("memory", "providers", "credentials", "channels") },
]
const adminSettings = [
  ...sharedSettings,
  { label: "Administration", items: links("general", "members", "permissions", "usage", "billing") },
]

export function useSettingsSections(query: string) {
  const { auth } = RouterContext.useRouterContext()
  const sections = useQuery(canAdministerOptions(auth)).data ? adminSettings : sharedSettings
  if (!query) return sections
  return sections.flatMap(({ label, items }) => {
    const shown = items.filter((item) => Search.matches(query, item.label))
    return shown.length ? [{ label, items: shown }] : []
  })
}

export function SettingsSidebar(props: { onSearch: () => void }) {
  const section = useLocation({ select: (location) => location.pathname.split("/").at(2) })
  const [query, setQuery] = useState("")
  const search = useRef<HTMLInputElement>(null)
  Keyboard.useKeyDown((event) => {
    if (event.key !== "/" || Keyboard.typing(event.target) || event.defaultPrevented || event.isComposing) return
    event.preventDefault()
    search.current?.focus()
  })
  const sections = useSettingsSections(query)
  return (
    <SidebarFrame
      onSearch={props.onSearch}
      back={{ to: "/", label: "Back to app" }}
      search={
        <div className="relative mt-(--ui-gutter) mb-(--ui-space-xs) group-data-[collapsible=icon]:hidden">
          <IconSearch className="absolute top-1/2 left-(--ui-space-lg) size-(--ui-icon-sm) -translate-y-1/2 text-sidebar-foreground" />
          <SidebarInput
            ref={search}
            {...textInput("Search settings", query, setQuery)}
            placeholder="Search settings…"
            className="h-(--ui-ctl-lg) rounded-(--ui-r) border-(--ui-line-3) bg-(--ui-control) px-(--ui-space-5xl) text-(length:--ui-small) font-medium ui-ink-primary placeholder:text-sidebar-foreground focus-visible:border-(--ui-accent) md:text-(length:--ui-small) dark:bg-(--ui-control)"
          />
          <Kbd className="absolute top-1/2 right-2 -translate-y-1/2">/</Kbd>
        </div>
      }
    >
      {sections.length === 0 ? (
        <p className="px-2.75 pt-5 text-sm text-sidebar-foreground group-data-[collapsible=icon]:hidden">
          No settings match “{query.trim()}”
        </p>
      ) : null}
      {sections.map((group) => (
        <Section key={group.label} {...group} current={section} />
      ))}
    </SidebarFrame>
  )
}
