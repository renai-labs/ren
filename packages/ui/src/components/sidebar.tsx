import { part, usePart } from "../lib/part.js"
import * as React from "react"
import type { useRender } from "@base-ui/react/use-render"
import { cn } from "cn"

import { useIsMobile } from "#hooks/use-mobile"
import { Button } from "#components/button"
import { Input } from "#components/input"
import { usePointerDrag } from "#components/resize-handle"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "#components/sheet"
import { Tooltip, TooltipContent, TooltipTrigger } from "#components/tooltip"
import { IconLayoutSidebar } from "@tabler/icons-react"

const SIDEBAR_WIDTH_MIN = 200
const SIDEBAR_WIDTH_MAX = 420
const SIDEBAR_DRAG_THRESHOLD = 3
const SIDEBAR_COLLAPSE_AT = 120

const sidebarColors =
  "[--sidebar-accent-foreground:var(--ui-text)] [--sidebar-accent:var(--ui-control-hover)] [--sidebar-foreground:var(--ui-text-3)] [--sidebar:var(--ui-page)]"

const SidebarContext = React.createContext<ReturnType<typeof useSidebarState> | null>(null)
const SidebarTooltips = React.createContext(false)

export function useSidebar() {
  const context = React.use(SidebarContext)
  if (!context) throw new Error("useSidebar must be used within a SidebarProvider.")
  return context
}

type SidebarOptions = React.ComponentProps<"div"> & {
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  width?: number | undefined
  onWidthChange?: (width: number | undefined) => void
}

function useSidebarState(options: SidebarOptions) {
  const isMobile = useIsMobile()
  const [uncontrolledWidth, setUncontrolledWidth] = React.useState<number>()
  const [preview, setPreview] = React.useState<number>()
  const [openMobile, setOpenMobile] = React.useState(false)

  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(options.defaultOpen ?? true)
  const open = options.open ?? uncontrolledOpen
  const setOpen = options.onOpenChange ?? setUncontrolledOpen
  const toggleSidebar = () => {
    if (isMobile) setOpenMobile((current) => !current)
    else setOpen(!open)
  }
  const handleKeyDown = React.useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.key !== "b" || !(event.ctrlKey || event.metaKey)) return
    event.preventDefault()
    toggleSidebar()
  })
  React.useEffect(() => {
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [])

  return {
    state: open ? "expanded" : "collapsed",
    open,
    setOpen,
    isMobile,
    openMobile,
    setOpenMobile,
    toggleSidebar,
    width: preview ?? options.width ?? uncontrolledWidth,
    setWidth: options.onWidthChange ?? setUncontrolledWidth,
    resizing: preview !== undefined,
    setPreview,
  } as const
}

export function SidebarProvider(input: SidebarOptions) {
  const sidebar = useSidebarState(input)
  const { defaultOpen, open, onOpenChange, width, onWidthChange, className, style, ...props } = input
  const layout = {
    "--sidebar-width": sidebar.width === undefined ? "var(--ui-sidebar)" : `${sidebar.width}px`,
    ...style,
  }
  return (
    <SidebarContext value={sidebar}>
      <SidebarTooltips value={!sidebar.open && !sidebar.isMobile}>
        <div
          data-slot="sidebar-wrapper"
          style={layout}
          data-resizing={sidebar.resizing ? "" : undefined}
          className={cn(
            "group/sidebar-wrapper flex min-h-svh w-full bg-(--ui-page) data-resizing:cursor-col-resize data-resizing:select-none data-resizing:*:**:transition-none",
            className,
          )}
          {...props}
        />
      </SidebarTooltips>
    </SidebarContext>
  )
}

export function Sidebar({ className, children, dir, ...props }: React.ComponentProps<"div">) {
  const { isMobile, state, openMobile, setOpenMobile } = useSidebar()

  if (isMobile) {
    return (
      <Sheet open={openMobile} onOpenChange={setOpenMobile} {...props}>
        <SheetContent
          dir={dir}
          data-sidebar="sidebar"
          data-slot="sidebar"
          data-mobile="true"
          className={cn(
            "w-(--sidebar-width) bg-sidebar p-0 text-sidebar-foreground [--sidebar-width:18rem] [&>button]:hidden",
            sidebarColors,
          )}
          side="left"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>Navigation</SheetTitle>
            <SheetDescription>Pages, chats and your account.</SheetDescription>
          </SheetHeader>
          <div className="flex size-full flex-col">{children}</div>
        </SheetContent>
      </Sheet>
    )
  }

  return (
    <aside
      aria-label="Navigation"
      className={cn("group peer hidden text-sidebar-foreground md:block", sidebarColors)}
      data-state={state}
      data-collapsible={state === "collapsed" ? "icon" : ""}
      data-slot="sidebar"
    >
      <div
        data-slot="sidebar-gap"
        className="relative w-(--sidebar-width) bg-transparent transition-[width] duration-200 ease-linear group-data-[collapsible=icon]:w-(--sidebar-inset-collapsed)"
      />
      <div
        data-slot="sidebar-container"
        className={cn(
          "fixed inset-y-0 left-0 z-10 hidden h-svh w-(--sidebar-width) p-[8px_12px] transition-[left,right,width] duration-200 ease-linear group-data-[collapsible=icon]:w-[calc(var(--sidebar-inset-collapsed)+2px)] group-data-[collapsible=icon]:px-[8px] md:flex",
          className,
        )}
        {...props}
      >
        <div data-sidebar="sidebar" data-slot="sidebar-inner" className="flex size-full flex-col">
          {children}
        </div>
      </div>
    </aside>
  )
}

export function SidebarTrigger({ className, onClick, ...props }: React.ComponentProps<typeof Button>) {
  const { toggleSidebar, open } = useSidebar()

  return (
    <Button
      data-sidebar="trigger"
      data-slot="sidebar-trigger"
      variant="ghost"
      size="icon-sm"
      className={cn(className)}
      onClick={(event) => {
        onClick?.(event)
        toggleSidebar()
      }}
      {...props}
    >
      <IconLayoutSidebar />
      <span className="sr-only">{open ? "Collapse sidebar" : "Expand sidebar"}</span>
    </Button>
  )
}

// oxlint-disable-next-line ren/no-comments -- Drag the rail to resize the sidebar; a click without a drag collapses or expands it.
export function SidebarRail({ className, ...props }: React.ComponentProps<"button">) {
  const { toggleSidebar, open, setOpen, setWidth, setPreview } = useSidebar()
  const drag = usePointerDrag((event) => {
    const start = event.currentTarget.closest("[data-slot=sidebar-container]")?.getBoundingClientRect().width ?? 0
    let next: number | "collapsed" | undefined
    return {
      move: (delta) => {
        if (!open || next === "collapsed" || (next === undefined && Math.abs(delta) < SIDEBAR_DRAG_THRESHOLD)) return
        const width = start + delta
        if (width < SIDEBAR_COLLAPSE_AT) {
          next = "collapsed"
          setPreview(undefined)
          setWidth(start)
          return setOpen(false)
        }
        next = Math.round(Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, width)))
        setPreview(next)
      },
      end: (event) => {
        setPreview(undefined)
        if (typeof next === "number") setWidth(next)
        else if (next === undefined && event.type === "pointerup") toggleSidebar()
      },
    }
  })

  return (
    <button
      type="button"
      data-sidebar="rail"
      data-slot="sidebar-rail"
      aria-label={open ? "Collapse sidebar" : "Resize sidebar"}
      title="Drag to resize or click to toggle the sidebar"
      tabIndex={-1}
      {...drag}
      className={cn(
        "absolute inset-y-0 z-20 hidden w-4 cursor-col-resize transition-all ease-linear group-data-[state]:-right-4 group-data-[state=collapsed]:cursor-e-resize after:absolute after:inset-y-6 after:inset-s-1/2 after:w-[2px] after:rounded-full hover:after:bg-(--ui-line-3) sm:flex ltr:-translate-x-1/2 rtl:-translate-x-1/2",
        className,
      )}
      {...props}
    />
  )
}

export const SidebarInset = part(
  "main",
  "sidebar-inset",
  "relative flex w-full flex-1 flex-col rounded-(--ui-r-panel) border border-(--ui-line) bg-(--ui-panel) ui-flat! [--tw-inset-ring-shadow:0_0_#0000]! md:m-[var(--ui-gutter)_var(--ui-gutter)_var(--ui-gutter)_0]! md:peer-data-[collapsible=icon]:ms-0! md:group-has-[>[data-slot=tab-bar]]/sidebar-wrapper:mt-[44px]!",
)

function sidebarPart<T extends React.ElementType>(element: T, name: string, classes: string | string[]) {
  return part(element, `sidebar-${name}`, classes, { "data-sidebar": name })
}

export const SidebarInput = sidebarPart(Input, "input", "h-8 w-full bg-background shadow-none")

export const SidebarHeader = sidebarPart("div", "header", "flex flex-col gap-2 p-2")
export const SidebarFooter = sidebarPart("div", "footer", "flex flex-col gap-2 p-2")

export const SidebarContent = sidebarPart(
  "div",
  "content",
  "no-scrollbar flex min-h-0 flex-1 flex-col gap-0 overflow-auto overscroll-contain group-data-[collapsible=icon]:overflow-hidden",
)

export const SidebarGroup = sidebarPart("div", "group", "relative flex w-full min-w-0 flex-col p-2")

export const SidebarGroupContent = sidebarPart("div", "group-content", "w-full text-sm")

export const SidebarMenu = sidebarPart(
  "ul",
  "menu",
  "flex w-full min-w-0 flex-col gap-px group-data-[collapsible=icon]:items-center",
)

export const SidebarMenuItem = sidebarPart("li", "menu-item", "group/menu-item relative")

const menuSizes = { default: "h-8", sm: "h-7 text-xs", lg: "h-12" }

export function SidebarMenuButton({
  render,
  isActive = false,
  size = "default",
  tooltip,
  ...props
}: useRender.ComponentProps<"button"> &
  React.ComponentProps<"button"> & {
    isActive?: boolean
    size?: keyof typeof menuSizes | null | undefined
    tooltip?: string
  }) {
  const comp = usePart(
    "button",
    { slot: "sidebar-menu-button", sidebar: "menu-button", size, active: isActive },
    cn(
      "flex items-center gap-2 overflow-hidden rounded-md ring-sidebar-ring outline-hidden hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-active:bg-sidebar-accent data-active:text-sidebar-accent-foreground [&>span:last-child]:truncate",
      "peer/menu-button group/menu-button w-full p-2 text-left text-sm transition-[width,height,padding] group-data-[collapsible=icon]:size-9! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0! data-open:hover:bg-sidebar-accent data-open:hover:text-sidebar-accent-foreground data-active:font-medium [&_svg]:size-4 [&_svg]:shrink-0 group-data-[collapsible=icon]:[&>span:last-child]:hidden",
      size && menuSizes[size],
    ),
    { ...props, render: !tooltip ? render : <TooltipTrigger render={render} /> },
  )

  if (!tooltip) return comp

  const visible = React.use(SidebarTooltips)

  return (
    <Tooltip>
      {comp}
      <TooltipContent side="right" align="center" hidden={!visible}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

export const SidebarMenuBadge = sidebarPart("div", "menu-badge", [
  "absolute right-1 flex items-center justify-center rounded-md text-sidebar-foreground group-data-[collapsible=icon]:hidden peer-hover/menu-button:text-sidebar-accent-foreground peer-data-[size=default]/menu-button:top-1.5 peer-data-[size=lg]/menu-button:top-2.5 peer-data-[size=sm]/menu-button:top-1",
  "pointer-events-none h-5 min-w-5 px-1 text-xs font-medium tabular-nums select-none peer-data-active/menu-button:text-sidebar-accent-foreground",
])
