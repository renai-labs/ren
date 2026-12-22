import { Spinner } from "@ren/ui/spinner"
import { SessionTitle } from "@ren/chat"
import { Search } from "@ren/schema/search"
import { Debounce } from "@ren/client/react"
import { Automations } from "../lib/automations.js"
import { RelativeTime } from "@ren/util/relative-time"
import { useState } from "react"
import { useInfiniteQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { IconAlertCircle, IconMessage } from "@tabler/icons-react"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandInput,
  CommandList,
  CommandShortcut,
  defaultFilter,
} from "@ren/ui/command"
import { spaceOptions } from "./filter-menu.js"
import { Picker } from "./picker.js"
import { useChatOptions, useSettingsSections } from "./sidebar.js"
import { spacePicker } from "../lib/use-spaces.js"
import { chatLink, searchActions, spaceLink } from "../lib/navigation.js"
import { RouterContext } from "../lib/router-context.js"
import { Platform } from "../platform/platform.js"
import { Kbd } from "@ren/ui/kbd"

const searchLimit = 200
const hints = { Move: ["↑", "↓"], Open: ["↵"], Close: ["Esc"] }
const filter = (value: string, search: string, keywords?: string[]) => {
  const needle = search.trim()
  if (!needle) return 1
  return defaultFilter(keywords?.length ? keywords.join(" ") : value, needle)
}

function useChatResults(current: string) {
  const needle = Debounce.useValue(current, 150)
  const recent = useInfiniteQuery(useChatOptions())
  const found = RouterContext.useRead(
    (api) => api.session.list,
    { search: needle, origin: [...Automations.chatOrigins], page: 1, pageSize: 20 },
    { enabled: needle !== "" && needle === current },
  )
  const waiting = current !== "" && needle !== current
  const failed = current ? !waiting && found.isError : recent.isError
  const loading = waiting || (current ? found.isFetching : recent.isPending)
  const chats = recent.data?.pages.flatMap((page) => page.items) ?? []
  const items = () => {
    if (!current) return chats.slice(0, 8)
    if (!waiting && found.data) return found.data.items
    return chats.filter((chat) => Search.matches(current, SessionTitle.display(chat.title))).slice(0, 20)
  }
  const failure = failed ? (
    <output className="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground">
      <IconAlertCircle className="size-4" />
      {current ? "Chats could not be searched." : "Recent chats could not be loaded."}
    </output>
  ) : null
  return { items: items(), failure, loading }
}

type Result = Picker.Choice & { run: () => void }
type Destination =
  | (typeof searchActions)[number]
  | ReturnType<typeof useSettingsSections>[number]["items"][number]
  | ReturnType<typeof spaceOptions>[number]

export function SearchDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <CommandDialog {...props} title="Search" description="Search chats, spaces, actions and settings.">
      <SearchContent onClose={() => props.onOpenChange(false)} />
    </CommandDialog>
  )
}

function SearchContent(props: { onClose: () => void }) {
  const platform = Platform.usePlatform()
  const sections = useSettingsSections("")
  const navigate = useNavigate()
  const [query, setQuery] = useState("")
  const current = query.trim().slice(0, searchLimit)
  const typed = current !== ""
  const chats = useChatResults(current)
  const spaces = RouterContext.useRead((api) => api.space.list, spacePicker).data?.items ?? []
  const select = (choice: Result) => {
    choice.run()
    props.onClose()
  }
  const group = (heading: string, choices: Result[]) =>
    choices.length ? <Picker.Group heading={heading} choices={choices} onSelect={select} /> : null
  const links = (items: readonly Destination[], section?: string) =>
    items.map((item): Result => {
      const choice = { name: item.label, icon: <item.icon /> }
      if ("value" in item)
        return { ...choice, id: `space ${item.value}`, run: () => void navigate(spaceLink(item.value)) }
      return {
        ...choice,
        id: `${section ? "setting" : "action"} ${item.label}`,
        keywords: [],
        detail: section ? <CommandShortcut className="tracking-normal">{section}</CommandShortcut> : null,
        run: () => ("url" in item ? platform.openExternal(item.url) : void navigate({ to: item.to })),
      }
    })
  const actions = group("Actions", links(typed ? searchActions : searchActions.slice(0, 2)))
  const names = new Map(spaces.map((space) => [space.id, space.name]))
  const conversations = chats.items.map((chat) => {
    const label = SessionTitle.display(chat.title)
    const space = names.get(chat.spaceId) ?? "Space"
    return {
      id: `chat ${chat.id}`,
      name: label,
      icon: <IconMessage />,
      run: () => void navigate(chatLink(chat.id)),
      keywords: typed ? [label, space, current] : [label, space],
      content: <span className="truncate">{label}</span>,
      detail: (
        <CommandShortcut className="flex shrink-0 gap-2 tracking-normal">
          <span className="max-w-16 truncate sm:max-w-40">{space}</span>
          <span className="tabular-nums">{RelativeTime.format(chat.updatedAt)}</span>
        </CommandShortcut>
      ),
    }
  })
  return (
    <>
      <Command label="Search" filter={filter} className="rounded-none bg-transparent">
        <CommandInput
          value={query}
          onValueChange={setQuery}
          maxLength={searchLimit}
          placeholder="Search chats, spaces and settings…"
        />
        <CommandList className="min-h-36">
          {chats.loading || chats.failure ? null : <CommandEmpty>Nothing matches “{query.trim()}”.</CommandEmpty>}
          {typed ? null : actions}
          {group(typed ? "Chats" : "Recent", conversations)}
          {typed && group("Spaces", links(spaceOptions(spaces)))}
          {typed ? actions : null}
          {typed &&
            group(
              "Settings",
              sections.flatMap((section) => links(section.items, section.label)),
            )}
          {chats.failure}
        </CommandList>
      </Command>
      <SearchHints loading={chats.loading} typed={typed} />
    </>
  )
}

function SearchHints({ loading, typed }: { loading: boolean; typed: boolean }) {
  return (
    <div className="flex min-h-(--ui-space-6xl) items-center gap-(--ui-gutter) border-t border-(--ov-sep) px-(--ui-gutter) ui-caption ui-weight-normal *:inline-flex *:items-center *:gap-(--ui-space-sm) sm:gap-(--ui-space-2xl) sm:px-(--ui-space-2xl)">
      {Object.entries(hints).map(([label, keys]) => (
        <span aria-hidden key={label}>
          {keys.map((key) => (
            <Kbd key={key}>{key}</Kbd>
          ))}
          {label}
        </span>
      ))}
      {loading ? <Spinner className="ms-auto" aria-label={typed ? "Searching chats" : "Loading chats"} /> : null}
    </div>
  )
}
