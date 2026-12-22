import { useState, type KeyboardEvent } from "react"
import { ClientCommand, Composer, Mentions, SessionTitle } from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { FileName } from "@ren/util/file-name"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Debounce, MentionSources } from "@ren/client/react"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import type { MentionMark } from "@ren/ui/mention-overlay"
import { mentionIcons } from "../../components/mention-icon.js"
import { mentionColor } from "../../lib/apps.js"
import { Artifacts } from "../../lib/artifacts.js"
import { Agents } from "../../lib/agents.js"
import { spacePicker } from "../../lib/use-spaces.js"
import { Preference } from "../../lib/preference.js"
import { RouterContext } from "../../lib/router-context.js"
import { useMe } from "../../lib/use-me.js"

const makeGroup = <Name extends string>(category: Name, label: string, description?: string) => ({
  category,
  label,
  description,
  kind: "category" as const,
  value: `category:${category}`,
  drill: `@${category}:`,
})
const groups = [
  makeGroup("tasks", "Tasks"),
  makeGroup("chats", "Chats"),
  makeGroup("apps", "Apps", "Apps the agent can use"),
  makeGroup("agents", "Agents", "Agents in this space"),
  makeGroup("files", "Files", "Files on this chat’s computer and in the space’s drive"),
  makeGroup("repos", "Repositories", "Repositories the agent can read"),
]
type Prefix = (typeof groups)[number]["category"]
const withoutFiles = groups.filter((each) => each.category !== "files")
const scopeOf = (typed: string | undefined) => {
  const input = `@${typed ?? ""}`
  const group = groups.find((each) => input.startsWith(each.drill))
  const query = group ? input.slice(group.drill.length) : typed
  return { group, query, wants: (prefix: Prefix) => (group ? group.category === prefix : Boolean(query)) }
}
type Scope = ReturnType<typeof scopeOf>

const searchSize = 20
const recentSize = 20
const searchDelay = 200
const groupSize = 5
const recentShown = 3

interface Entry extends Schema.Schema.Type<typeof Entry> {}
const Entry = Schema.Struct({
  item: Mentions.Item,
  app: Schema.optional(Composer.MentionedApp),
  file: Schema.optional(SessionMessage.DriveFile),
  root: Schema.optional(Schema.String),
})

const Recent = Schema.Array(Entry)

const key = (entry: Entry) => (entry.root ? `${entry.root}:${Mentions.key(entry.item)}` : Mentions.key(entry.item))

const escaped = (title: string) => title.replaceAll(/[[\]\\]/gu, "\\$&")

const origins = Session.Origin.literals.filter((origin) => origin !== "task")

const searching = (query: { isFetching: boolean; isPlaceholderData: boolean; isPending: boolean }) =>
  query.isFetching && (query.isPlaceholderData || query.isPending)

const searchOptions = (enabled: boolean) => ({ enabled, placeholderData: keepPreviousData })

function useConversations(scope: Scope, root: Session.ID | undefined) {
  const { platform } = RouterContext.useRouterContext()
  const page = { page: 1, pageSize: searchSize, ...(scope.query && { search: scope.query }) }
  const includeChats = scope.wants("chats")
  const tasks = RouterContext.useRead(
    (api) => api.task.list,
    { includeDone: true, ...page },
    searchOptions(scope.wants("tasks")),
  )
  const spaces = RouterContext.useRead((api) => api.space.list, spacePicker, { enabled: includeChats })
  const spaceId = (spaces.data?.items ?? []).map((space) => space.id)
  const input = { spaceId, origin: origins, orderBy: "updated" as const, ...page }
  const chats = RouterContext.useRead(
    (api) => api.session.list,
    input,
    searchOptions(includeChats && spaceId.length > 0),
  )
  return {
    searching: searching(tasks) || searching(chats),
    tasks: () =>
      (tasks.data?.items ?? []).map((task): Entry => ({
        item: {
          kind: "task",
          id: task.id,
          label: `${task.identifier} ${task.title}`,
          handle: task.identifier,
          sent: `[${task.identifier} ${escaped(task.title)}](${platform.appUrl}/tasks/${task.id})`,
        },
      })),
    chats: () =>
      (chats.data?.items ?? [])
        .filter((chat) => chat.id !== root)
        .map((chat): Entry => ({
          item: { kind: "chat", id: chat.id, label: SessionTitle.display(chat.title), handle: chat.id, sent: chat.id },
        })),
  }
}

export function useSpaceMentions(spaceId: string | undefined) {
  const { api } = RouterContext.useRouterContext()
  const repos = MentionSources.useRepositories(api, spaceId).map(Mentions.fromRepository)
  const agents = useQuery(Agents.pickerOptions(api, spaceId))
  return {
    repos,
    agents: (agents.data?.items ?? []).map((agent): Mentions.Item => ({
      kind: "ren-agent",
      id: agent.id,
      label: agent.name,
      handle: agent.name,
      description: agent.description || undefined,
      sent: `@${agent.name} (agent)`,
    })),
  }
}

const noChat = Session.ID.create()

function useComputerFiles(root: Session.ID | undefined, query: string) {
  const found = ChatReact.useFiles({ root: root ?? noChat, query: root ? query : "", type: "file" })
  if (!root || !AsyncResult.isSuccess(found)) return []
  return found.value
    .slice(0, searchSize)
    .map((entry): Entry => ({ item: Mentions.fromFile(entry, "Chat’s computer"), root }))
}

function useFiles(scope: Scope, { spaceId, root }: Input) {
  const enabled = scope.wants("files")
  const query = scope.query ?? ""
  const group = enabled ? scope.group : undefined
  const folder = group ? query.slice(0, query.lastIndexOf("/") + 1) : ""
  const input = { source: "drive" as const, spaceId: spaceId ?? "", ...(folder && { folder }) }
  const drive = RouterContext.useRead((api) => api.files.list, input, searchOptions(enabled && spaceId !== undefined))
  const computer = useComputerFiles(root, enabled ? query : "")
  const list = () => {
    if (!enabled) return { folders: [], files: [] }
    const filter = query.slice(folder.length)
    const folders: SuggestionItem[] = []
    const files: Entry[] = []
    for (const entry of drive.data?.entries ?? []) {
      const path = entry.path
      const name = FileName.base(path)
      const directory = entry.type === "directory"
      const label = directory ? `${name}/` : name
      const item: Mentions.Item = { kind: "file", id: path, label, handle: path, description: "Drive" }
      if (!Mentions.named(item, filter)) continue
      if (!directory)
        files.push({
          item,
          file: { path, name, mime: entry.mime ?? "application/octet-stream", size: entry.size ?? 0 },
        })
      else if (group)
        folders.push({ kind: "folder", value: `folder:${path}`, label, group: group.label, drill: group.drill + path })
    }
    return { folders, files: [...files, ...computer] }
  }
  return { searching: searching(drive), list }
}

type Input = { root: Session.ID | undefined; spaceId: string | undefined; draft: Composer.Draft }

export type SuggestionItem = Pick<Mentions.Item, "label" | "description"> & {
  value: string
  kind: "command" | "category" | "folder" | Mentions.Kind
  group?: string | undefined
  category?: Prefix
  drill?: string
  entry?: Entry
  client?: ClientCommand.ID | undefined
}

function useMentionSources(input: Input, typed: string | undefined) {
  const { api } = RouterContext.useRouterContext()
  const current = scopeOf(typed)
  const immediate = current.query === ""
  const later = Debounce.useValue(typed, immediate ? 0 : searchDelay)
  const settled = immediate ? typed : later
  const scope = scopeOf(settled)
  const history = Preference.make(`mentions.recent.${useMe().user.id}.${input.spaceId ?? "none"}.v1`, Recent, [])
  const [all, setRecent] = Preference.useSetting(history)
  const recent = all.filter((entry) => entry.root === undefined || entry.root === input.root)
  const apps = MentionSources.useApps(api, {
    query: !scope.group || scope.group.category === "apps" ? scope.query?.toLowerCase() : undefined,
    mentions: Composer.mentions(input.draft),
  })
  const catalog = apps.apps.map(Mentions.fromApp)
  const space = useSpaceMentions(input.spaceId)
  const conversations = useConversations(scope, input.root)
  const drive = useFiles(scope, input)
  const items = (): SuggestionItem[] => {
    const query = scope.query
    const category = scope.group?.category
    if (query === undefined) return []
    const offered = input.spaceId === undefined && input.root === undefined ? withoutFiles : groups
    const initial = !category && !query
    const group = initial ? "Recent" : scope.group?.label
    const row = (entry: Entry): SuggestionItem => {
      const { kind, label, description } = entry.item
      return { value: key(entry), kind, label, description, group, entry }
    }
    if (initial) return [...recent.slice(0, recentShown).map(row), ...offered]
    const named = (items: readonly Mentions.Item[]) => () =>
      items
        .filter((item) => Mentions.named(item, query))
        .map((item): Entry => (item.kind === "app" ? { item, app: apps.mentionOf(item.id) } : { item }))
    const entries = drive.list()
    const lists: Record<Prefix, () => Entry[]> = {
      tasks: conversations.tasks,
      chats: conversations.chats,
      apps: named(catalog),
      agents: named(space.agents),
      files: () => entries.files,
      repos: named(space.repos),
    }
    const matches = category ? lists[category]() : offered.flatMap((each) => lists[each.category]().slice(0, groupSize))
    // oxlint-disable-next-line ren/no-comments -- Late computer results rank after other sources without moving the selection.
    const ranked = Mentions.rank(matches, (entry) => entry.item, query)
    return [
      ...entries.folders,
      ...ranked.filter((entry) => entry.root === undefined).map(row),
      ...ranked.filter((entry) => entry.root !== undefined).map(row),
    ]
  }
  return {
    // oxlint-disable-next-line ren/no-comments -- The chat's computer can take seconds to search, so the menu does not wait for it: its files join the end of the list when they come.
    searching:
      (typed !== undefined && typed !== settled) || conversations.searching || drive.searching || apps.searching,
    drill: current.group?.drill,
    items,
    add: (entry: Entry) => setRecent([entry, ...all.filter((each) => key(each) !== key(entry))].slice(0, recentSize)),
    apps,
    known: [...catalog, ...space.repos, ...space.agents, ...recent.map((entry) => entry.item)],
  }
}

const filePill = /(?<=^|\s)@ {2}([^\s@]*[./][^\s@]*)/g
const linkPattern = /https?:\/\/[^\s<>"'`]+/gu
const trailing = /[.,;:!?)\]}'"]+$/u
const plainMark = { icon: null, file: false }
type Range = { start: number; end: number }
const outside = (ranges: ReadonlyArray<Range>) => (mark: Range) =>
  !ranges.some((range) => mark.start < range.end && mark.end > range.start)

export type Suggest = ReturnType<typeof useSuggestions>["suggest"]
export type ComposerEdit = { cursor?: number } & ({ draft: Composer.Draft } | { text: string })

export function useComposerSuggestions(
  input: Input & {
    root: Session.ID
    commands: boolean
    client: Readonly<Record<ClientCommand.ID, ((text: string) => void) | undefined | false>>
  },
) {
  const commands = ChatReact.useCommands(input.root)
  const brain = input.commands && AsyncResult.isSuccess(commands) ? Composer.offeredCommands(commands.value) : []
  const client = ClientCommand.builtins.filter(
    (item) => input.client[item.id] && !brain.some((command) => command.name === item.trigger),
  )
  const run = (id: ClientCommand.ID, text: string) => {
    const action = input.client[id]
    if (action) action(text)
  }
  return {
    ...useSuggestions(input, (query) => ClientCommand.suggestions(client, brain, query), run),
    slash: (text: string) => Composer.slash(text, brain),
    client: (text: string) => {
      const action = ClientCommand.parse(client, text)
      return action && (() => run(action.id, action.input))
    },
  }
}

export const useMentionSuggestions = (spaceId: string | undefined, draft: Composer.Draft) =>
  useSuggestions({ root: undefined, spaceId, draft }, () => [])

function useSuggestions(
  input: Input,
  commands: (query: string) => ReadonlyArray<ClientCommand.Suggestion>,
  run?: (id: ClientCommand.ID, text: string) => void,
) {
  const [selection, setSelection] = useState<{ trigger: Composer.Trigger; active?: string }>()
  const { trigger, active } = selection ?? {}
  const menu = useMentionSources(input, trigger?.kind === "mention" ? trigger.query : undefined)
  const tokens = (text: string) => {
    if (!text.includes("@")) return []
    const files = Array.from(text.matchAll(filePill), (match) =>
      Mentions.fromFile({ path: match[1] ?? "", type: "file" }),
    )
    return Mentions.tokens(text, [...menu.known, ...files], Composer.picked(input.draft))
  }
  const isCommand = trigger?.kind === "command"
  const items: SuggestionItem[] = isCommand
    ? commands(trigger.query).map(({ value, trigger, description, client }): SuggestionItem => {
        return { value, kind: "command", label: `/${trigger}`, description, group: "Commands", client }
      })
    : menu.items()
  const ids = items.map((item) => item.value)
  const current = Composer.activeSuggestion(ids, active)
  const selected = menu.searching ? undefined : items.find((item) => item.value === current)
  const hold = menu.searching && !isCommand
  const onClose = () => setSelection(undefined)
  const settle = (next: { text: string; cursor: number }) => {
    const match = Composer.trigger(next.text, next.cursor)
    setSelection(match && { trigger: match })
    return next
  }
  const splice = (text: string, start: number, end: number, insert = "") => {
    const before = text.slice(0, start) + insert
    return settle({ text: before + text.slice(end), cursor: before.length })
  }
  const command = (item: SuggestionItem) => {
    onClose()
    if (item.client) run?.(item.client, "")
    const text = item.client ? "" : `${item.label} `
    return item.client && ClientCommand.leavesComposer(item.client) ? { text } : { text, cursor: text.length }
  }
  const onChoose = (item: SuggestionItem, draft: Composer.Draft, cursor: number): ComposerEdit | undefined => {
    if (item.kind === "command") return command(item)
    if (trigger?.kind !== "mention") return
    const start = trigger.start
    const entry = item.entry
    if (entry) menu.add(entry)
    const next =
      entry && !entry.file
        ? settle(Mentions.insert(draft.text, entry.item, start, cursor))
        : splice(draft.text, start, cursor, item.drill)
    if (!entry) return next
    const changed = Composer.withText(draft, next.text)
    if (entry.file) return { draft: Composer.withFile(changed, entry.file), cursor: next.cursor }
    const end = start + Mentions.text(entry.item).length
    const picked = Composer.withPicked(changed, { start, end, item: entry.item })
    return { draft: entry.app ? Composer.withMention(picked, entry.app) : picked, cursor: next.cursor }
  }
  const suggest = {
    open: trigger !== undefined && (items.length > 0 || menu.searching),
    items,
    active: selected?.value,
    searching: menu.searching,
    label: isCommand ? "Commands" : "Mentions",
    tokens,
    apps: menu.apps,
    marks: (text: string, found: ReadonlyArray<Mentions.Token>, artifact: Artifacts.Mention | undefined) => {
      const ranges = Artifacts.mentionRanges(text, artifact)
      const mentioned: MentionMark[] = found.filter(outside(ranges)).map((token) => ({
        start: token.start,
        end: token.end,
        label: token.item.label,
        icon: menu.apps.byId.get(token.item.id)?.icon ?? null,
        color: mentionColor,
        file: token.item.kind === "file",
        glyph: mentionIcons[token.item.kind],
      }))
      for (const range of ranges)
        mentioned.push({ ...range, ...plainMark, label: artifact?.title ?? "", color: "var(--primary)" })
      const links = Array.from(text.matchAll(linkPattern), (match) => {
        const label = (match.at(0) ?? "").replace(trailing, "")
        return {
          ...plainMark,
          start: match.index,
          end: match.index + label.length,
          label,
          link: true,
          color: mentionColor,
        }
      })
      return [...mentioned, ...links.filter(outside(mentioned))].toSorted((a, b) => a.start - b.start)
    },
    onChoose,
    onCursor: (text: string, cursor: number) => settle({ text, cursor }),
    onClose,
    onKey: (event: KeyboardEvent<HTMLTextAreaElement>, choose: (item: SuggestionItem) => void) => {
      if (hold && ["Enter", "Tab", "ArrowUp", "ArrowDown"].includes(event.key)) return true
      if (!ids.length) return false
      const key = event.key === "ArrowRight" && selected?.drill ? "Enter" : event.key
      const pressed = Composer.suggestionKey({ key, ctrlKey: event.ctrlKey, isComposing: false }, ids, current)
      if (!pressed) return false
      if (pressed.type === "close") onClose()
      else if (pressed.type === "move") setSelection((previous) => previous && { ...previous, active: pressed.active })
      else if (selected && !event.shiftKey) choose(selected)
      else return false
      return true
    },
    unmention: (text: string, found: ReadonlyArray<Mentions.Token>, event: KeyboardEvent<HTMLTextAreaElement>) => {
      const node = event.currentTarget
      if (node.selectionStart !== node.selectionEnd) return
      const at = node.selectionStart
      if (event.key === "Backspace" && trigger?.kind === "mention" && text.slice(trigger.start, at) === menu.drill)
        return splice(text, trigger.start + 1, at)
      const removed = Mentions.remove(text, found, { key: event.key, selectionStart: at, selectionEnd: at })
      return removed && settle(removed)
    },
  }
  return { suggest, resolve: (text: string) => Mentions.resolve(text, tokens(text)) }
}
