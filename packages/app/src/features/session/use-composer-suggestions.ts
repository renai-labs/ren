import { useState } from "react"
import { ClientCommand, Composer, Mentions } from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import type { Session } from "@ren/schema/session"
import type { SessionMessage } from "@ren/schema/session/message"
import { AsyncResult } from "effect/reactivity"
import { Debounce, MentionSources } from "@ren/client/react"
import { isBundle, mentionColor, type Status } from "../../lib/apps.js"
import type { MentionMark } from "@ren/ui/mention-overlay"
import { RouterContext } from "../../lib/router-context.js"
import { useSpaceApps } from "./use-space-apps.js"
import {
  categories,
  key,
  searchDelay,
  useMentionSources,
  useRecent,
  type Category,
  type Entry,
  type Scope,
} from "./use-mention-sources.js"

const noApp = { dependsOn: [], mcps: null, skills: null }

const groupSize = 5
const filePill = /(?<=^|\s)@ {2}([^\s@]*[./][^\s@]*)/g
const recentShown = 3

interface SuggestionItem {
  readonly value: string
  readonly kind: "command" | "category" | "folder" | Mentions.Kind
  readonly label: string
  readonly group?: string | undefined
  readonly description?: string | undefined
  readonly icon?: string | null | undefined
  readonly status?: Status | undefined
  readonly category?: Category["prefix"] | undefined
}

export interface Suggest {
  readonly open: boolean
  readonly label: string
  readonly searching: boolean
  readonly items: ReadonlyArray<SuggestionItem>
  readonly active: string | undefined
  readonly onCursor: (text: string, cursor: number) => void
  readonly onKey: (press: Composer.SuggestionPress) => boolean
  readonly onChoose: (
    value: string,
    text: string,
    cursor: number,
  ) =>
    | {
        text: string
        cursor: number
        focus?: boolean
        mention?: Composer.MentionedApp | undefined
        picked?: Mentions.Token | undefined
        file?: SessionMessage.DriveFile | undefined
      }
    | undefined
  readonly onClose: () => void
  readonly marks: (text: string) => ReadonlyArray<MentionMark & { readonly kind: Mentions.Kind }>
  readonly mentioned: (text: string) => ReadonlyArray<Composer.MentionedApp>
  readonly unmention: (
    text: string,
    press: { key: string; selectionStart: number; selectionEnd: number },
  ) => { text: string; cursor: number } | undefined
}

const itemOf = (entry: Entry) => entry.item

// oxlint-disable-next-line ren/no-comments -- Files on the chat's computer arrive late, so they rank among themselves after the rest and only ever add to the end of the list.
const ranked = (entries: ReadonlyArray<Entry>, query: string) => [
  ...Mentions.rank(
    entries.filter((entry) => entry.root === undefined),
    itemOf,
    query,
  ),
  ...Mentions.rank(
    entries.filter((entry) => entry.root !== undefined),
    itemOf,
    query,
  ),
]

const listed = <A>(result: AsyncResult.AsyncResult<ReadonlyArray<A>, unknown>) =>
  AsyncResult.isSuccess(result) ? result.value : []

export function useComposerSuggestions(input: {
  root: Session.ID
  spaceId: string | undefined
  mentions: ReadonlyArray<Composer.MentionedApp>
  picked: ReadonlyArray<Mentions.Token>
  commands: boolean
  client: Readonly<Record<ClientCommand.ID, boolean>>
  onClient: (id: ClientCommand.ID, text: string) => void
}) {
  const offered = Composer.offeredCommands(listed(ChatReact.useCommands(input.root)))
  const brain = input.commands ? offered : []
  const client = ClientCommand.offered(input.client).filter(
    (item) => !brain.some((command) => command.name === item.trigger),
  )
  const core = useSuggestions({
    root: input.root,
    spaceId: input.spaceId,
    mentions: input.mentions,
    picked: input.picked,
    commands: (query) => ClientCommand.suggestions(client, brain, query),
    onClient: input.onClient,
  })
  return {
    ...core,
    slash: (text: string) => Composer.slash(text, brain),
    client: (text: string) => ClientCommand.parse(client, text),
  }
}

export const useMentionSuggestions = (spaceId: string | undefined, draft: Composer.Draft) =>
  useSuggestions({
    root: undefined,
    spaceId,
    mentions: Composer.mentions(draft),
    picked: Composer.picked(draft),
    commands: () => [],
    onClient: () => undefined,
  })

const scoped = /^(?<prefix>[a-z]+):(?<query>.*)$/u

const scopeOf = (query: string | undefined): Scope | undefined => {
  if (query === undefined) return undefined
  const parts = scoped.exec(query)?.groups
  const category = categories.find((each) => each.prefix === parts?.prefix)
  return category ? { category, query: parts?.query ?? "" } : { category: undefined, query }
}

const appQuery = (scope: Scope | undefined) =>
  scope && (!scope.category || scope.category.prefix === "apps") ? scope.query.toLowerCase() : undefined

const pick = (
  scope: Scope | undefined,
  lists: Readonly<Record<Category["prefix"], ReadonlyArray<Entry>>>,
  recent: ReadonlyArray<Entry>,
  offered: ReadonlyArray<Category>,
) => {
  if (!scope) return []
  if (scope.category) return ranked(lists[scope.category.prefix], scope.query)
  if (scope.query === "") return recent.slice(0, recentShown)
  return ranked(
    offered.flatMap((each) => lists[each.prefix].slice(0, groupSize)),
    scope.query,
  )
}

const headingOf = (scope: Scope | undefined) => {
  if (scope?.category) return scope.category.label
  return scope?.query === "" ? "Recent" : undefined
}

const opening = (scope: Scope | undefined, offered: ReadonlyArray<Category>, folders: ReadonlyArray<Entry>) => {
  if (scope?.category?.prefix === "files")
    return {
      before: folders.map((folder): SuggestionItem => ({
        value: `folder:${folder.item.handle}`,
        kind: "folder",
        label: folder.item.label,
        group: "Files",
      })),
      after: [],
    }
  if (scope && !scope.category && scope.query === "")
    return {
      before: [],
      after: offered.map((each): SuggestionItem => ({
        value: `category:${each.prefix}`,
        kind: "category",
        label: each.label,
        description: "description" in each ? each.description : undefined,
        category: each.prefix,
      })),
    }
  return { before: [], after: [] }
}

const drill = (item: SuggestionItem | undefined) => {
  if (item?.kind === "folder") return `@files:${item.value.slice("folder:".length)}`
  return item?.kind === "category" ? `@${item.category}:` : undefined
}

const commandItems = (runnable: ReadonlyArray<ClientCommand.Suggestion>) =>
  runnable.map((item): SuggestionItem => ({
    value: item.value,
    kind: "command",
    label: `/${item.trigger}`,
    description: item.description,
    group: "Commands",
  }))

const held = (press: Composer.SuggestionPress) => ["Enter", "Tab", "ArrowUp", "ArrowDown"].includes(press.key)

// oxlint-disable-next-line ren/no-comments -- Every source searches one settled query, so the menu shows each query's results all at once rather than as each source answers. The menu right after @ or a category needs no search.
function useSettledQuery(trigger: Composer.Trigger | undefined) {
  const typed = trigger?.kind === "mention" ? trigger.query : undefined
  const scope = scopeOf(typed)
  const now = scope?.query === ""
  const later = Debounce.useValue(typed, now ? 0 : searchDelay)
  const settled = now ? typed : later
  return { scope, searched: scopeOf(settled), pending: typed !== undefined && typed !== settled }
}

function useSuggestions(input: {
  root: Session.ID | undefined
  spaceId: string | undefined
  mentions: ReadonlyArray<Composer.MentionedApp>
  picked: ReadonlyArray<Mentions.Token>
  commands: (query: string) => ReadonlyArray<ClientCommand.Suggestion>
  onClient: (id: ClientCommand.ID, text: string) => void
}) {
  const [trigger, setTrigger] = useState<Composer.Trigger>()
  const [active, setActive] = useState<string>()
  const query = useSettledQuery(trigger)
  const scope = query.scope
  const searched = query.searched
  const { api } = RouterContext.useRouterContext()
  const apps = MentionSources.useApps(api, { query: appQuery(searched), mentions: input.mentions })
  const space = useSpaceApps(input.spaceId)
  const appById = apps.byId
  const appEntries = apps.apps.map((app): Entry => ({ item: Mentions.fromApp(app), app: apps.mentionOf(app.id) }))
  const repositories = MentionSources.useRepositories(api, input.spaceId).map((reference): Entry => ({
    item: Mentions.fromRepository(reference),
  }))
  const recent = useRecent(input.spaceId, input.root)
  const sources = useMentionSources({
    root: input.root,
    spaceId: input.spaceId,
    scope: searched,
    apps: appEntries,
    repositories,
  })
  const offered = categories.filter(
    (each) => each.prefix !== "files" || input.spaceId !== undefined || input.root !== undefined,
  )
  const searching = query.pending || apps.searching || sources.searching
  const pickable = pick(searched, sources.lists, recent.entries, offered)
  const opened = opening(searched, offered, sources.folders)
  const runnable = trigger?.kind === "command" ? input.commands(trigger.query) : []
  const heading = headingOf(searched)
  const mentionItem = (entry: Entry): SuggestionItem => ({
    value: key(entry),
    kind: entry.item.kind,
    group: heading,
    label: entry.item.label,
    description: entry.item.description,
    icon: entry.app?.icon ?? appById.get(entry.item.id)?.icon,
    status:
      entry.item.kind === "app" && input.spaceId && !isBundle(space.app(entry.item.id) ?? noApp)
        ? space.status(entry.item.id, { managed: apps.managed(entry.item.id) })
        : undefined,
  })
  const items =
    trigger?.kind === "command"
      ? commandItems(runnable)
      : [...opened.before, ...pickable.map(mentionItem), ...opened.after]
  const ids = items.map((item) => item.value)
  const current = Composer.activeSuggestion(ids, active)
  const known = [...appEntries, ...repositories, ...sources.agents, ...recent.entries].map((entry) => entry.item)
  const tokens = (text: string) =>
    Mentions.tokens(
      text,
      [
        ...known,
        ...Array.from(text.matchAll(filePill), (match) => Mentions.fromFile({ path: match[1] ?? "", type: "file" })),
      ],
      input.picked,
    )
  const close = () => {
    setTrigger(undefined)
    setActive(undefined)
  }
  const settle = <A extends { readonly text: string; readonly cursor: number }>(next: A) => {
    setTrigger(Composer.trigger(next.text, next.cursor))
    setActive(undefined)
    return next
  }
  const command = (value: string) => {
    close()
    const chosen = runnable.find((item) => item.value === value)
    if (chosen?.client) {
      input.onClient(chosen.client, "")
      return { text: "", cursor: 0, focus: !ClientCommand.leavesComposer(chosen.client) }
    }
    const next = `/${chosen?.trigger ?? value} `
    return { text: next, cursor: next.length }
  }
  const suggest: Suggest = {
    open: trigger !== undefined && (items.length > 0 || searching),
    label: trigger?.kind === "command" ? "Commands" : "Mentions",
    searching,
    items,
    active: searching ? undefined : current,
    onCursor: (text, cursor) => {
      setTrigger(Composer.trigger(text, cursor))
      setActive(undefined)
    },
    onKey: (press) => {
      if (searching && trigger?.kind === "mention" && held(press)) return true
      if (trigger === undefined || ids.length === 0) return false
      const pressed = Composer.suggestionKey(press, ids, current)
      if (pressed?.type === "close") close()
      if (pressed?.type === "move") setActive(pressed.active)
      return pressed !== undefined && pressed.type !== "select"
    },
    onChoose: (value, text, cursor) => {
      if (trigger?.kind === "command") return command(value)
      if (trigger?.kind !== "mention") return
      const before = text.slice(0, trigger.start)
      const rest = text.slice(cursor)
      const opens = drill(items.find((item) => item.value === value))
      if (opens) return settle({ text: before + opens + rest, cursor: before.length + opens.length })
      const entry = pickable.find((each) => key(each) === value)
      if (!entry) return
      recent.add(entry)
      if (entry.file) return settle({ text: before + rest, cursor: before.length, file: entry.file })
      return settle({
        ...Mentions.insert(text, entry.item, trigger.start, cursor),
        mention: entry.app,
        picked: { start: trigger.start, end: trigger.start + Mentions.text(entry.item).length, item: entry.item },
      })
    },
    onClose: close,
    marks: (text) =>
      tokens(text).map((token) => {
        const app = appById.get(token.item.id)
        return {
          start: token.start,
          end: token.end,
          label: token.item.label,
          icon: app?.icon ?? null,
          color: mentionColor,
          file: token.item.kind === "file",
          kind: token.item.kind,
        }
      }),
    mentioned: (text) => [
      ...new Map(
        tokens(text).flatMap((token) => {
          const app = token.item.kind === "app" ? apps.mentionOf(token.item.id) : undefined
          return app ? [[app.id, app] as const] : []
        }),
      ).values(),
    ],
    unmention: (text, press) => {
      const back =
        trigger?.kind === "mention" &&
        scope?.category &&
        press.key === "Backspace" &&
        press.selectionStart === press.selectionEnd &&
        text.slice(trigger.start, press.selectionStart) === `@${scope.category.prefix}:`
      if (back)
        return settle({
          text: text.slice(0, trigger.start + 1) + text.slice(press.selectionStart),
          cursor: trigger.start + 1,
        })
      const removed = Mentions.remove(text, tokens(text), press)
      return removed && settle(removed)
    },
  }
  return {
    suggest,
    target: (text: string) => Mentions.target(text, tokens(text), sources.agents.map(itemOf)),
    agent: (id: string | undefined) => sources.agents.map(itemOf).find((agent) => agent.id === id),
    resolve: (text: string) => Mentions.resolve(text, tokens(text)),
  }
}
