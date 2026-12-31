import { Fragment, useRef, useState, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { WorkspaceTabs } from "@ren/chat"
import {
  IconArrowBackUp,
  IconPin,
  IconChevronLeft,
  IconChevronRight,
  IconDots,
  IconPlus,
  IconX,
  type Icon,
} from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@ren/ui/context-menu"
import { Separator } from "@ren/ui/separator"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@ren/ui/sheet"
import { TabsList, TabsTrigger } from "@ren/ui/tabs"
import { cn } from "cn"
import { useScrolledIntoView } from "../../lib/use-scrolled-into-view.js"

export interface TabFace {
  readonly label: string
  readonly title?: string | undefined
  readonly icon: ReactNode
}

interface TabAction {
  readonly label: string
  readonly icon?: Icon
  readonly hint?: string
  readonly disabled?: boolean
  readonly run: () => void
}

const middleButton = 1

const selectedTab = '[role="tab"][aria-selected="true"]'

function tabActions(
  state: WorkspaceTabs.State,
  tab: WorkspaceTabs.Tab,
  onChange: (next: WorkspaceTabs.State) => void,
): ReadonlyArray<ReadonlyArray<TabAction>> {
  const others = WorkspaceTabs.others(state, tab.id)
  const right = WorkspaceTabs.toRight(state, tab.id)
  const hasOthers = others.length > 0
  const isOnlyNew = !hasOthers && tab.kind === "new"
  const all = state.tabs.map((each) => each.id)
  const closing = (label: string, ids: ReadonlyArray<string>): TabAction => ({
    label,
    run: () => onChange(WorkspaceTabs.close(state, ids)),
  })
  const moving = (label: string, icon: Icon, step: 1 | -1): TabAction => ({
    label,
    icon,
    disabled: state.tabs.at(step === 1 ? -1 : 0)?.id === tab.id,
    run: () => onChange(WorkspaceTabs.moveBy(state, tab.id, step)),
  })
  return [
    tab.isTemporary
      ? [{ label: "Keep open", icon: IconPin, run: () => onChange(WorkspaceTabs.keep(state, tab.id)) }]
      : [],
    hasOthers ? [moving("Move left", IconChevronLeft, -1), moving("Move right", IconChevronRight, 1)] : [],
    [
      ...(isOnlyNew ? [] : [{ ...closing("Close tab", [tab.id]), icon: IconX, hint: "Middle-click" }]),
      ...(hasOthers ? [closing("Close others", others)] : []),
      ...(hasOthers && right.length > 0 ? [closing("Close tabs to the right", right)] : []),
      ...(hasOthers ? [closing("Close all", all)] : []),
    ],
    WorkspaceTabs.canReopen(state)
      ? [{ label: "Reopen closed tab", icon: IconArrowBackUp, run: () => onChange(WorkspaceTabs.reopen(state)) }]
      : [],
  ].filter((group) => group.length > 0)
}

function MenuItems(props: { groups: ReadonlyArray<ReadonlyArray<TabAction>> }) {
  return props.groups.map((group, index) => (
    <Fragment key={group.at(0)?.label}>
      {index > 0 ? <ContextMenuSeparator /> : null}
      {group.map((action) => (
        <ContextMenuItem key={action.label} disabled={action.disabled === true} onClick={action.run}>
          {action.icon ? <action.icon /> : null}
          {action.label}
          {action.hint ? <span className="ml-auto pl-6 text-xs text-muted-foreground">{action.hint}</span> : null}
        </ContextMenuItem>
      ))}
    </Fragment>
  ))
}

function TabSheet(props: {
  title: string | undefined
  groups: ReadonlyArray<ReadonlyArray<TabAction>>
  onClose: () => void
}) {
  return (
    <Sheet open={props.title !== undefined} onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className="gap-1 rounded-t-2xl bg-popover px-2 pb-[max(--spacing(3),env(safe-area-inset-bottom))]"
      >
        <SheetHeader className="px-2">
          <SheetTitle className="text-xs font-normal text-muted-foreground">{props.title}</SheetTitle>
        </SheetHeader>
        {props.groups.map((group, index) => (
          <div key={group.at(0)?.label} className="flex flex-col">
            {index > 0 ? <Separator className="my-1" /> : null}
            {group.map((action) => (
              <Button
                key={action.label}
                variant="ghost"
                disabled={action.disabled === true}
                className="h-11 justify-start gap-2 px-2 font-normal [&_svg]:text-muted-foreground"
                onClick={() => {
                  props.onClose()
                  action.run()
                }}
              >
                {action.icon ? <action.icon /> : null}
                {action.label}
              </Button>
            ))}
          </div>
        ))}
      </SheetContent>
    </Sheet>
  )
}

export function WorkspaceTabBar(props: {
  state: WorkspaceTabs.State
  faceOf: (tab: WorkspaceTabs.Tab) => TabFace
  narrow: boolean
  shown: boolean
  onChange: (next: WorkspaceTabs.State) => void
  children?: ReactNode
}) {
  const { state, narrow: isNarrow, onChange } = props
  const list = useRef<HTMLDivElement>(null)
  const activeTab = useScrolledIntoView<HTMLButtonElement>(
    props.shown ? `${state.active}:${isNarrow ? "narrow" : "wide"}` : undefined,
  )
  const [dragging, setDragging] = useState<string>()
  const [sheetTab, setSheetTab] = useState<string>()
  const current = WorkspaceTabs.active(state)
  const held = state.tabs.find((tab) => tab.id === sheetTab)
  const selected = () => list.current?.querySelector<HTMLElement>(selectedTab)
  const close = (id: string) => {
    const hadFocus = list.current?.contains(document.activeElement) === true
    flushSync(() => onChange(WorkspaceTabs.close(state, [id])))
    if (hadFocus) selected()?.focus()
  }
  return (
    <div className={cn("flex h-10 shrink-0 items-center gap-1 px-2", isNarrow && "h-12")}>
      <TabsList
        ref={list}
        aria-label="Workspace tabs"
        className={cn(
          "h-7 min-w-0 shrink scrollbar-none justify-start gap-0.5 overflow-x-auto overscroll-contain bg-transparent p-0",
          isNarrow && "group-data-horizontal/tabs:h-11",
        )}
      >
        {state.tabs.map((tab, index) => {
          const isActive = tab.id === state.active
          const face = props.faceOf(tab)
          const groups = tabActions(state, tab, onChange)
          return (
            <ContextMenu
              key={tab.id}
              {...(isNarrow && {
                open: false,
                onOpenChange: (open: boolean) => setSheetTab(open ? tab.id : undefined),
              })}
              disabled={groups.length === 0}
            >
              <ContextMenuTrigger
                draggable={!isNarrow}
                data-dragging={dragging === tab.id ? "" : undefined}
                className="group/tab relative flex shrink-0 select-none data-dragging:opacity-50"
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move"
                  setDragging(tab.id)
                }}
                onDragOver={(event) => {
                  if (dragging) event.preventDefault()
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  if (dragging) onChange(WorkspaceTabs.move(state, dragging, index))
                  setDragging(undefined)
                }}
                onDragEnd={() => setDragging(undefined)}
              >
                <TabsTrigger
                  ref={isActive ? activeTab : undefined}
                  value={tab.id}
                  title={face.title}
                  onDoubleClick={() => onChange(WorkspaceTabs.keep(state, tab.id))}
                  onMouseDown={(event) => {
                    if (event.button === middleButton) event.preventDefault()
                  }}
                  onAuxClick={(event) => {
                    if (event.button === middleButton) close(tab.id)
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Delete") return
                    event.preventDefault()
                    close(tab.id)
                  }}
                  className={cn(
                    "h-7 max-w-48 flex-none gap-1.5 rounded-md px-2 text-xs font-normal text-muted-foreground data-active:bg-secondary data-active:text-foreground data-active:shadow-none dark:data-active:border-transparent dark:data-active:bg-secondary [&_svg]:text-muted-foreground",
                    isActive && "pr-7",
                    tab.isTemporary && "italic",
                    isNarrow && "h-11 rounded-lg px-3 text-sm",
                  )}
                >
                  {face.icon}
                  <span className="truncate">{face.label}</span>
                  {tab.isTemporary ? <span className="sr-only">, temporary</span> : null}
                </TabsTrigger>
                {isNarrow ? null : (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    tabIndex={-1}
                    aria-label={`Close ${face.label}`}
                    onClick={() => close(tab.id)}
                    className={cn(
                      "absolute top-1/2 right-1 size-5 -translate-y-1/2 rounded-sm text-muted-foreground transition-[color,background-color,opacity] [&_svg:not([class*='size-'])]:size-3.5",
                      !isActive && "bg-background opacity-0 group-hover/tab:opacity-100",
                    )}
                  >
                    <IconX />
                  </Button>
                )}
              </ContextMenuTrigger>
              <ContextMenuContent className="w-56" finalFocus={() => selected() ?? true}>
                <MenuItems groups={groups} />
              </ContextMenuContent>
            </ContextMenu>
          )
        })}
      </TabsList>
      <Button
        variant="ghost"
        size={isNarrow ? "icon" : "icon-sm"}
        className={cn("shrink-0 text-muted-foreground", isNarrow && "size-11")}
        aria-label="New tab"
        onClick={() => onChange(WorkspaceTabs.open(state, { kind: "new" }))}
      >
        <IconPlus />
      </Button>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {isNarrow ? (
          <Button
            variant="ghost"
            size="icon"
            className="size-11 text-muted-foreground"
            aria-label="Tab actions"
            onClick={() => setSheetTab(current?.id)}
          >
            <IconDots />
          </Button>
        ) : null}
        {props.children}
      </div>
      <TabSheet
        title={held && props.faceOf(held).label}
        groups={held ? tabActions(state, held, onChange) : []}
        onClose={() => setSheetTab(undefined)}
      />
    </div>
  )
}
