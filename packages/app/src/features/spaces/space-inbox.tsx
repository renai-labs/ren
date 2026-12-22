import { SessionTitle } from "@ren/chat"
import { SessionPages } from "@ren/client/react"
import type { SessionInfo } from "@ren/client"
import {
  IconArrowLeft,
  IconArrowsDiagonal,
  IconCircle,
  IconHandStop,
  IconInbox,
  IconPlus,
  IconProgress,
  IconX,
  type Icon,
} from "@tabler/icons-react"
import { useInfiniteQuery, useSuspenseQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import { useId, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react"
import { IconButton, buttonVariants } from "@ren/ui/button"
import { Tip } from "@ren/ui/tooltip"
import { formatDateTime } from "@ren/ui/time"
import { Size } from "@ren/ui/size"
import { NextPage } from "../../components/load-more.js"
import { RetryLoad } from "../../components/empty-state.js"
import { ViewTabs, SectionLoading } from "../../components/page.js"
import { AgentAvatar } from "../../components/resource-avatar.js"
import { PersonAvatar } from "../../components/person-avatar.js"
import { resourcePages } from "../../components/resource-table.js"
import { SessionSheetBody } from "../../components/session-sheet.js"
import { Agents } from "../../lib/agents.js"
import { useChatAttention } from "../../lib/chat.js"
import { errorStatus } from "../../lib/errors.js"
import { plural } from "../../lib/format.js"
import { chatLink } from "../../lib/navigation.js"
import { RouterContext } from "../../lib/router-context.js"
import { origins } from "../../lib/sessions.js"
import { useMe } from "../../lib/use-me.js"
import { useMembers } from "../../lib/use-members.js"
import { useNow } from "../../lib/use-now.js"
import { Keyboard } from "../../platform/keyboard.js"
import { useSpace } from "./use-space.js"

const attentionLabels = {
  asking: { label: "Needs input", icon: IconHandStop, className: "text-chart-3" },
  running: { label: "Working", icon: IconProgress, className: "text-chart-2" },
  idle: { label: "Idle", icon: IconCircle, className: "text-muted-foreground" },
} as const

export function AttentionLabel(props: { icon: Icon; className: string; label: string }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <props.icon className={cn("size-3.5", props.className)} />
      {props.label}
    </span>
  )
}

export function ChatState(props: { chat: SessionInfo }) {
  return <AttentionLabel {...attentionLabels[useChatAttention(props.chat)]} />
}

const linkClass = buttonVariants({ variant: "ghost", size: "icon" })
const pane = "flex min-h-0 min-w-0 flex-col"
const line = "flex min-w-0 items-center gap-(--ui-gutter)"
const caption = "ui-caption ui-leading-compact font-normal"
const bar =
  "box-border flex h-(--ui-header) flex-none items-center gap-(--ui-space-xs) border-b border-(--ui-line) p-(--shell-bar-pad)"
const heading =
  "ui-label ui-ink-secondary ui-leading-tight m-0 min-w-0 flex-1 truncate px-(--ui-gutter) tracking-normal [[data-slot=button]+&]:ps-(--ui-space-2xs)"
const row =
  "group/row mx-(--ui-gutter) box-border flex min-h-(--inbox-row) cursor-default items-center gap-(--ui-space-xl) rounded-(--ui-r) outline-none select-none [-webkit-tap-highlight-color:transparent] transition-[background-color] duration-100 ease-out focus-visible:ui-focus-inset aria-selected:bg-(--ui-selected) aria-selected:[--inbox-ring:var(--inbox-ring-selected)]"
const looks = {
  "inbox-mark":
    "ui-ink-secondary ui-round grid size-(--inbox-avatar) place-items-center bg-(--ui-chip) ui-understated-edge [&>svg]:size-(--ui-icon)",
  "inbox-badge":
    "ui-ink-secondary ui-round absolute box-border grid size-(--inbox-badge) place-items-center border-2 border-(--inbox-ring) bg-(--ui-chip) transition-[border-color] duration-100 ease-out",
}

const idleText = (list: ReturnType<typeof useChats>["list"]) => {
  if (list.isLoadingError) return "Chats unavailable"
  const total = list.data?.total
  if (total === undefined) return "Loading chats"
  return total ? plural(total, "chat") : "New chats in this space land here"
}

const idle = (text: string, icon?: ReactNode) => (
  <div
    data-slot="inbox-idle"
    className="flex flex-1 flex-col items-center justify-center gap-(--ui-space-3xl) pb-(--ui-header)"
  >
    {icon}
    <p className="m-0 ui-body ui-ink-muted tabular-nums">{text}</p>
  </div>
)

const ages = [
  { suffix: "y", ms: 365 * 86_400_000 },
  { suffix: "mo", ms: 30 * 86_400_000 },
  { suffix: "w", ms: 7 * 86_400_000 },
  { suffix: "d", ms: 86_400_000 },
  { suffix: "h", ms: 3_600_000 },
  { suffix: "m", ms: 60_000 },
] as const

const age = (value: string, now: number) => {
  const elapsed = Math.max(0, now - new Date(value).getTime())
  const found = ages.find((each) => elapsed >= each.ms)
  return found ? `${Math.floor(elapsed / found.ms)}${found.suffix}` : "now"
}

function Preview(props: { title: string; context: string; avatar: ReactNode; state?: ReactNode; time?: ReactNode }) {
  const heading =
    "ui-label ui-leading-tight ui-ink-muted group-focus-visible/row:wrap-anywhere group-focus-visible/row:whitespace-normal group-aria-selected/row:ui-ink-primary group-data-[attention=asking]/row:ui-ink-primary"
  const detail = (text: string, style: string, end: ReactNode, align?: string) => (
    <span data-slot="inbox-line" className={cn(line, align)}>
      <span className={cn("min-w-0 flex-1 truncate", style)} title={text}>
        {text}
      </span>
      {end}
    </span>
  )
  return (
    <>
      <span
        data-slot="inbox-avatar"
        className="relative grid size-(--inbox-avatar) flex-none place-items-center [&>[data-slot=avatar]]:size-(--inbox-avatar)"
        aria-hidden
      >
        {props.avatar}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-(--ui-space-2xs)">
        {detail(props.title, heading, props.state, "group-focus-visible/row:items-start")}
        {detail(props.context, caption, props.time)}
      </span>
    </>
  )
}

const sample = Array.from({ length: 8 }, (_, index) => index)

type InboxProps = {
  mine: boolean
  onMineChange: (mine: boolean) => void
  session: string | undefined
  onSessionChange: (session: string | undefined, options: { replace: boolean }) => void
}

type AgentLookup = {
  agentName: (agentId: string | null) => string
  agentIcon: (agentId: string | null) => string | null | undefined
}

function useChats(props: InboxProps, spaceId: string) {
  const { client } = RouterContext.useRouterContext()
  const pages = (filter: SessionPages.Filter = {}) => ({
    ...SessionPages.options(client, { spaceId: [spaceId], ...filter }),
    select: resourcePages<SessionInfo>,
  })
  const all = useInfiniteQuery(pages())
  const own = useInfiniteQuery(pages(SessionPages.own(useMe().user.id)))
  const list = props.mine ? own : all
  const chats = list.data?.items
  const selected = chats?.find((chat) => chat.id === props.session)
  const enabled = props.session !== undefined && chats !== undefined && selected === undefined
  const fetched = RouterContext.useRead((api) => api.session.get, { idOrSlug: props.session ?? "" }, { enabled })
  const info = selected ?? fetched.data
  const missing = !info && [403, 404].includes(errorStatus(fetched.error ?? fetched.failureReason))
  const title = missing ? "Chat not found" : SessionTitle.display(info?.title)
  const tab = (label: string, query: typeof list) => [label, query.data?.total] as const
  return { list, chats, selected, info, missing, title, tabs: { all: tab("All", all), mine: tab("Mine", own) } }
}

function useNavigation(props: InboxProps, data: ReturnType<typeof useChats>) {
  const { narrow, ref } = Size.useNarrow(1100)
  const ids = useId()
  const chats = data.chats
  const rows = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<string>()
  const reader = useRef<HTMLElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const entering = useRef(false)
  const optionId = (chatId: string) => `${ids}-${chatId}`
  const focusRow = (id: string) => rows.current?.querySelector<HTMLElement>(`#${CSS.escape(optionId(id))}`)?.focus()
  const current = chats?.find((chat) => chat.id === active) ?? data.selected ?? chats?.[0]
  const preview = (id?: string) => props.onSessionChange(id, { replace: true })
  const open = (id: string, { clicked = false } = {}) => {
    if (clicked) setActive(id)
    props.onSessionChange(id, { replace: false })
    if (clicked && !narrow) return
    requestAnimationFrame(() => {
      if (narrow) return back.current?.focus()
      entering.current = true
      const target = reader.current?.querySelector("textarea") ?? reader.current?.querySelector("button")
      target?.focus()
    })
  }
  const close = () => {
    const chatId = props.session
    props.onSessionChange(undefined, { replace: false })
    if (chatId) requestAnimationFrame(() => focusRow(chatId))
  }
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.currentTarget !== event.target || !chats || !current) return
    const keys: Readonly<Record<string, (() => void) | undefined>> = {
      Enter: () => open(current.id),
      " ": () => preview(current.id),
      Escape: props.session && !narrow ? () => preview() : undefined,
    }
    const target =
      keys[event.key] ?? Keyboard.destination(event.key, chats.indexOf(current), chats.length - 1, "vertical")
    if (target === undefined) return
    event.preventDefault()
    if (typeof target === "function") return target()
    const next = chats[target]
    if (!next) return
    setActive(next.id)
    focusRow(next.id)
    if (!narrow) preview(next.id)
  }
  const readerProps = {
    ref: reader,
    onPointerDownCapture: () => {
      entering.current = true
    },
    onFocusCapture: (event: FocusEvent) => {
      const from = event.relatedTarget
      const bounce = !entering.current && from instanceof HTMLElement && from.getAttribute("role") === "option"
      entering.current = false
      if (bounce) from.focus()
    },
  }
  const option = { id: optionId, active: current?.id, selected: props.session, open, move }
  return { ids, rows, option, close, readerProps, back, narrow, ref }
}

type Navigation = ReturnType<typeof useNavigation>

function ChatList(props: InboxProps & { nav: Navigation; data: ReturnType<typeof useChats>; agents: AgentLookup }) {
  const now = useNow()
  const { member } = useMembers()
  const agents = props.agents
  const { ids, rows, option } = props.nav
  const { list, chats } = props.data
  if (list.isLoadingError) return <RetryLoad resource="chats" query={list} />
  if (!chats)
    return (
      <SectionLoading resource="chats">
        <div className="flex flex-col">
          {sample.map((index) => (
            <div key={index} data-slot="inbox-row" className={row}>
              <Preview
                title="Loading chat title"
                context="Agent · Person · Source"
                avatar={<span data-slot="inbox-mark" className={looks["inbox-mark"]} />}
              />
            </div>
          ))}
        </div>
      </SectionLoading>
    )
  if (!chats.length)
    return (
      <p className="m-auto max-w-[28ch] px-(--ui-space-2xl) py-(--ui-space-4xl) text-center ui-body ui-leading-normal text-balance ui-ink-muted">
        {props.mine ? "You haven’t started a chat in this space yet." : "No chats in this space yet."}
      </p>
    )
  return (
    <div
      ref={rows}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- rich chat options use roving focus and preview independently of selection
      role="listbox"
      tabIndex={-1}
      aria-labelledby={ids}
      className="flex flex-col"
      onKeyDown={option.move}
    >
      {chats.map((chat) => (
        <InboxRow key={chat.id} {...{ chat, now, option, member, agents }} />
      ))}
    </div>
  )
}

export function SpaceInbox(props: InboxProps) {
  const space = useSpace()
  const { api } = RouterContext.useRouterContext()
  const byId = new Map(useSuspenseQuery(Agents.listOptions(api, space.id)).data.items.map((agent) => [agent.id, agent]))
  const agents = {
    agentName: (id: string | null) => (id === null ? "Ren" : (byId.get(id)?.name ?? "Archived agent")),
    agentIcon: (id: string | null) => (id === null ? undefined : byId.get(id)?.icon),
  }
  const data = useChats(props, space.id)
  const nav = useNavigation(props, data)
  const { info, missing, title } = data
  const { narrow, ref, close, ids, back, readerProps } = nav
  return (
    <div
      ref={ref}
      data-slot="inbox"
      data-page-fill=""
      data-narrow={narrow ? "" : undefined}
      data-reading={props.session ? "" : undefined}
      className="grid min-h-0 flex-1 grid-cols-[var(--inbox-list)_minmax(0,1fr)] data-narrow:grid-cols-[minmax(0,1fr)] data-narrow:data-reading:[&>[data-slot=inbox-list]]:hidden data-narrow:not-data-reading:[&>[data-slot=inbox-reader]]:hidden"
    >
      <section
        data-slot="inbox-list"
        className={cn(pane, !narrow && "border-e border-(--ui-line)")}
        aria-labelledby={ids}
      >
        <header className={bar}>
          <h1 id={ids} className={heading}>
            Inbox
          </h1>
          <Link to="/" search={{ spaceId: space.id }} className={buttonVariants({ size: "sm" })}>
            <IconPlus data-icon="inline-start" aria-hidden />
            New chat
          </Link>
        </header>
        <div className="flex h-(--ui-header) flex-none items-center px-(--ui-gutter)">
          <ViewTabs
            value={props.mine ? "mine" : "all"}
            onChange={(value) => props.onMineChange(value === "mine")}
            items={data.tabs}
          />
        </div>
        <div className="flex min-h-0 flex-1 scrollbar-thin [scrollbar-color:var(--ui-line-3)_transparent] flex-col overflow-y-auto overscroll-contain pb-(--ui-gutter)">
          <ChatList {...props} nav={nav} data={data} agents={agents} />
          <NextPage list={data.list} />
        </div>
      </section>
      <section data-slot="inbox-reader" className={pane} {...readerProps} aria-label={props.session ? title : "Reader"}>
        {props.session ? (
          <>
            <header className={bar}>
              {narrow ? (
                <IconButton ref={back} size="icon" aria-label="Back to inbox" onClick={close} icon={IconArrowLeft} />
              ) : null}
              <h2 className={heading} title={title}>
                {title}
              </h2>
              {missing ? null : (
                <Tip label="Open full page">
                  <Link {...chatLink(props.session)} className={linkClass} aria-label="Open full page">
                    <IconArrowsDiagonal aria-hidden />
                  </Link>
                </Tip>
              )}
              {narrow ? null : (
                <Tip label="Close">
                  <IconButton size="icon" aria-label="Close chat" onClick={close} icon={IconX} />
                </Tip>
              )}
            </header>
            {info ? <SessionSheetBody sessionId={props.session} /> : null}
            {missing ? idle("This chat was deleted, or it isn’t shared with you.") : null}
          </>
        ) : (
          idle(idleText(data.list), <IconInbox aria-hidden stroke={1} className="ui-ink-muted" />)
        )}
      </section>
    </div>
  )
}

function InboxRow(props: {
  option: Navigation["option"]
  chat: SessionInfo
  now: number
  agents: AgentLookup
  member: ReturnType<typeof useMembers>["member"]
}) {
  const chat = props.chat
  const attention = useChatAttention(chat)
  const state = attentionLabels[attention]
  const origin = origins.find((each) => each.value === chat.origin)
  const author = props.member(chat.createdBy) ?? { name: "Former member", image: undefined }
  const source = origin?.value ?? "chat"
  const slot = source !== "chat" && source !== "task" ? "inbox-mark" : "inbox-badge"
  const avatar = (
    <>
      {source === "task" ? <AgentAvatar icon={props.agents.agentIcon(chat.agentId)} /> : null}
      {source === "chat" ? <PersonAvatar name={author.name} image={author.image} size={8} /> : null}
      {origin ? (
        <span data-slot={slot} className={looks[slot]}>
          <origin.icon aria-hidden />
        </span>
      ) : null}
    </>
  )
  return (
    <div
      id={props.option.id(chat.id)}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a native option cannot show the two-line chat preview and avatar
      role="option"
      aria-selected={props.option.selected === chat.id}
      tabIndex={props.option.active === chat.id ? 0 : -1}
      data-slot="inbox-row"
      className={cn(
        row,
        "hover:not-aria-selected:bg-(--ui-hover) hover:not-aria-selected:[--inbox-ring:var(--inbox-ring-hover)]",
      )}
      data-attention={attention}
      onClick={() => props.option.open(chat.id, { clicked: true })}
      onKeyDown={props.option.move}
    >
      <Preview
        title={SessionTitle.display(chat.title)}
        context={[props.agents.agentName(chat.agentId), author.name, origin?.label].filter(Boolean).join(" · ")}
        avatar={avatar}
        state={
          <span
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the chat status is a labeled SVG glyph
            role="img"
            aria-label={state.label}
            title={state.label}
            className="grid size-(--ui-icon) flex-none place-items-center group-focus-visible/row:mt-(--ui-space-2xs)"
          >
            <state.icon aria-hidden className={cn("size-(--ui-icon-sm)", state.className)} />
          </span>
        }
        time={
          <time
            className={cn(caption, "min-w-(--ui-space-2xl) flex-none text-end tabular-nums")}
            dateTime={chat.updatedAt}
            title={formatDateTime(chat.updatedAt)}
          >
            {age(chat.updatedAt, props.now)}
          </time>
        }
      />
    </div>
  )
}
