import { useEffect, useEffectEvent, useRef, useState } from "react"
import { IconFile, IconMessageCircle, IconPlus, IconX, type Icon } from "@tabler/icons-react"
import { useRouter } from "@tanstack/react-router"
import { SessionTitle } from "@ren/chat"
import { IconButton } from "@ren/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@ren/ui/context-menu"
import { useSidebar } from "@ren/ui/sidebar"
import { useCopy } from "../lib/use-copy.js"
import { cn } from "cn"
import { RouterContext } from "../lib/router-context.js"
import { allSpaces, spaceIdOf, tabPage } from "../lib/navigation.js"
import { Tabs } from "../lib/tabs.js"
import { useSpaces } from "../lib/use-spaces.js"
import { ChatDot } from "./status-dot.js"
import type { SessionInfo } from "@ren/client"
import { Keyboard } from "../platform/keyboard.js"

const middleButton = 1

const unknownPage = { icon: IconFile, label: "Page" }

function Label(props: { icon: Icon; label: string; chat?: SessionInfo | undefined }) {
  return (
    <>
      <span className="relative size-(--ui-icon-sm) shrink-0">
        <props.icon aria-hidden className="size-full" />
        {props.chat ? (
          <ChatDot chat={props.chat} className="absolute -end-0.5 -bottom-0.5 ring-1 ring-background" />
        ) : null}
      </span>
      <span className="min-w-0 flex-1 truncate group-data-pinned/tab:sr-only">{props.label}</span>
    </>
  )
}

function ChatLabel(props: { sessionId: string }) {
  const session = RouterContext.useRead((api) => api.session.get, { idOrSlug: props.sessionId })
  return <Label chat={session.data} icon={IconMessageCircle} label={SessionTitle.display(session.data?.title)} />
}

function SpaceLabel(props: { spaceId: string }) {
  return <Label icon={allSpaces.icon} label={useSpaces().spaceName(props.spaceId)} />
}

function tabLabel(href: string, base: string) {
  const chat = Tabs.chatOf(href)
  if (chat) return <ChatLabel sessionId={chat} />
  const path = (href.startsWith(base) ? href.slice(base.length) : href).split(/[?#]/u)[0] || "/"
  const space = spaceIdOf(path)
  if (space) return <SpaceLabel spaceId={space} />
  return <Label {...(tabPage(path) ?? unknownPage)} />
}

const tabClass =
  "group/tab relative flex h-(--ui-ctl) w-56 min-w-0 shrink cursor-pointer items-center gap-(--ui-space-sm) ui-round border border-(--ui-edge) ps-(--ui-gutter) pe-(--ui-space-sm) ui-text-mini leading-[1.5] ui-weight-medium ui-interactive select-none has-[[role=tab]:focus-visible]:outline has-[[role=tab]:focus-visible]:outline-offset-1 has-[[role=tab]:focus-visible]:outline-(--ui-accent) data-pinned:w-(--ui-ctl) data-pinned:shrink-0 data-pinned:justify-center data-pinned:p-0 data-dragging:opacity-50"

export function TabBar() {
  const sidebar = useSidebar()
  const router = useRouter()
  const history = router.history
  const base = router.options.basepath ?? ""
  const home = `${base}/`
  const { platform } = RouterContext.useRouterContext()
  const expected = useRef<string>(undefined)
  const read = () => Tabs.read(platform)
  const write = (state: Tabs.State) => Tabs.write(platform, state)
  const show = (state: Tabs.State, how: "push" | "replace" = "push") => {
    write(state)
    const href = Tabs.hrefOf(Tabs.shownTab(state))
    if (!href || href === history.location.href) return
    expected.current = href
    history[how](href)
  }
  const onMove = useEffectEvent((href: string, move: Tabs.Move) =>
    show(Tabs.navigated(read(), href, move, home), "replace"),
  )
  useEffect(() => {
    onMove(history.location.href, "PUSH")
    return history.subscribe(({ location, action }) => {
      if (expected.current === location.href) expected.current = undefined
      else if (action.type !== "GO") onMove(location.href, action.type)
      else if (!action.index) onMove(location.href, "PUSH")
      else onMove(location.href, action.index < 0 ? "BACK" : "FORWARD")
    })
  }, [history])
  const state = Tabs.useTabs()
  const closed = useRef<Tabs.Closed[]>([])
  const [dragging, setDragging] = useState<number>()
  const copy = useCopy("Could not copy link")
  const closeMatching = (matches: (tab: Tabs.Tab, index: number) => boolean) => {
    const result = Tabs.close(read(), matches, home)
    closed.current = [...closed.current, ...result.closed].slice(-20)
    show(result.state)
  }
  const closeTab = (tab: Tabs.Tab) => closeMatching((each) => each.id === tab.id)
  const reopen = () => {
    const entry = closed.current.pop()
    if (entry) show(Tabs.reopen(read(), entry))
  }
  const newTab = () => show(Tabs.open(read(), home))
  const select = (active: number) => show({ ...read(), active })
  const step = (index: number, delta: number, list?: Element | null) => {
    const count = state.tabs.length
    const target = (index + delta + count) % count
    select(target)
    list?.querySelectorAll<HTMLElement>("[role=tab]")[target]?.focus()
  }
  const shortcut = (event: KeyboardEvent) => {
    const code = event.code
    if (code === "KeyT") return event.shiftKey ? reopen : newTab
    const shown = Tabs.shownTab(state)
    if (code === "KeyW" && !event.shiftKey) return () => shown && closeTab(shown)
    if (code === "BracketLeft" || code === "BracketRight")
      return () => shown && step(state.active, code === "BracketLeft" ? -1 : 1)
    const digit = /^Digit([1-9])$/u.exec(code)?.[1]
    if (!digit) return
    const last = state.tabs.length - 1
    return () => last >= 0 && select(digit === "9" ? last : Math.min(Number(digit) - 1, last))
  }
  Keyboard.useKeyDown((event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || Keyboard.typing(event.target)) return
    const run = shortcut(event)
    if (!run) return
    event.preventDefault()
    run()
  })

  const renderTab = (tab: Tabs.Tab, index: number) => {
    const active = index === state.active
    const close = () => closeTab(tab)
    const href = Tabs.hrefOf(tab)
    const copyUrl = copy && (() => copy(new URL(href, platform.appUrl).href, "Link copied"))
    const closeOthers = () => closeMatching((each, place) => !each.pinned && place !== index)
    const closeRight = () => closeMatching((each, place) => !each.pinned && place > index)
    return (
      <ContextMenu key={tab.id}>
        <ContextMenuTrigger
          draggable
          data-tab-strip="tab"
          data-active={active || undefined}
          data-pinned={tab.pinned || undefined}
          data-dragging={dragging === index || undefined}
          className={cn(
            tabClass,
            active
              ? "bg-(--ui-control-active) ui-ink-primary ui-flat"
              : "bg-(--ui-control) ui-ink-muted ui-contact-shadow hover:bg-(--ui-control-hover) hover:ui-ink-secondary",
          )}
          onMouseDown={(event) => {
            if (event.button === middleButton) event.preventDefault()
          }}
          onAuxClick={(event) => {
            if (event.button === middleButton) close()
          }}
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = "move"
            setDragging(index)
          }}
          onDragOver={(event) => {
            if (dragging !== undefined) event.preventDefault()
          }}
          onDrop={(event) => {
            event.preventDefault()
            if (dragging !== undefined) write(Tabs.move(read(), dragging, index))
            setDragging(undefined)
          }}
          onDragEnd={() => setDragging(undefined)}
        >
          {/* oxlint-disable-next-line react/forbid-elements -- a Button would add its padding and fill to the tab */}
          <button
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            className="flex h-full min-w-0 flex-1 items-center gap-2 ui-round text-left outline-none group-data-pinned/tab:justify-center focus-visible:[outline:none]"
            onMouseDown={(event) => {
              if (event.button === 0) select(index)
            }}
            onClick={(event) => {
              if (event.detail === 0) select(index)
            }}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
              event.preventDefault()
              step(index, event.key === "ArrowLeft" ? -1 : 1, event.currentTarget.closest('[role="tablist"]'))
            }}
          >
            {tabLabel(href, base)}
          </button>
          {tab.pinned ? null : (
            <IconButton
              icon={IconX}
              aria-label="Close tab"
              className="-mr-1 size-(--ui-icon-xl) shrink-0 rounded-(--ui-r-pill) text-muted-foreground opacity-0 group-hover/tab:opacity-100 hover:text-foreground focus-visible:opacity-100"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation()
                close()
              }}
            />
          )}
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onClick={() => show(Tabs.duplicate(read(), index))}>Duplicate tab</ContextMenuItem>
          <ContextMenuItem onClick={() => write(Tabs.pin(read(), index))}>
            {tab.pinned ? "Unpin tab" : "Pin tab"}
          </ContextMenuItem>
          {copyUrl ? <ContextMenuItem onClick={copyUrl}>Copy tab URL</ContextMenuItem> : null}
          <ContextMenuSeparator />
          <ContextMenuItem onClick={close}>Close tab</ContextMenuItem>
          <ContextMenuItem onClick={closeOthers}>Close other tabs</ContextMenuItem>
          <ContextMenuItem onClick={closeRight}>Close tabs to the right</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    )
  }

  return (
    <header
      data-slot="tab-bar"
      className={cn(
        "fixed top-0 right-0 z-20 hidden h-(--ui-header) items-center gap-(--ui-space-xs) pr-2 transition-[left] duration-200 ease-linear md:flex",
        sidebar.state === "expanded"
          ? "left-(--sidebar-width)"
          : "left-[calc(var(--sidebar-width-icon)+(--spacing(6)))]",
      )}
    >
      <div
        role="tablist"
        aria-label="Tabs"
        className="-m-[calc(var(--ui-space-sm)/2)] flex min-w-0 scrollbar-none items-center gap-(--ui-space-xs) overflow-x-auto overscroll-contain p-[calc(var(--ui-space-sm)/2)]"
      >
        {state.tabs.map(renderTab)}
      </div>
      <IconButton
        icon={IconPlus}
        aria-label="New tab"
        className="ml-1 shrink-0 text-muted-foreground"
        onClick={newTab}
      />
    </header>
  )
}
