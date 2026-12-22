export * as Tabs from "./tabs.js"

import { Array, Schema } from "effect"
import { useSyncExternalStore } from "react"
import { Listeners } from "../platform/listeners.js"
import { Platform } from "../platform/platform.js"
import { Preference } from "./preference.js"

const Tab = Schema.Struct({
  id: Schema.String,
  pinned: Schema.optional(Schema.Boolean),
  stack: Schema.Struct({ entries: Schema.Array(Schema.String), index: Schema.Number }),
})
export type Tab = typeof Tab.Type

const State = Schema.Struct({ tabs: Schema.Array(Tab), active: Schema.Number })
export type State = typeof State.Type

const steps = { PUSH: 0, REPLACE: 0, BACK: -1, FORWARD: 1 }
export type Move = keyof typeof steps

export type Closed = { readonly tab: Tab; readonly index: number }

const empty: State = { tabs: [], active: 0 }

export const hrefOf = (tab: Tab | undefined) => tab?.stack.entries.at(tab.stack.index) ?? ""

export const chatOf = (href: string) => /\/sessions\/([^/?#]+)/u.exec(href)?.[1]

const pinnedCount = (tabs: ReadonlyArray<Tab>) => Array.countBy(tabs, (tab) => Boolean(tab.pinned))

export const shownTab = (state: State) => state.tabs.at(state.active)

const keepShown = (state: State, tabs: ReadonlyArray<Tab>, fallback = 0): State => {
  const id = shownTab(state)?.id
  const kept = tabs.findIndex((each) => each.id === id)
  return { tabs, active: kept === -1 ? Math.min(fallback, tabs.length - 1) : kept }
}

const insert = (state: State, tab: Tab, active = state.tabs.length): State => ({
  tabs: state.tabs.toSpliced(active, 0, tab),
  active,
})

export const open = (state: State, href: string, home = href): State => {
  const entries = href === home ? [href] : [home, href]
  return insert(state, { id: crypto.randomUUID(), stack: { entries, index: entries.length - 1 } })
}

export const navigated = (state: State, href: string, move: Move, home: string): State => {
  const tab = shownTab(state)
  if (!tab) return open(empty, href)
  const current = hrefOf(tab)
  if (current === href) return state
  const { entries, index } = tab.stack
  const at = (position: number, history = entries): State => ({
    ...state,
    tabs: state.tabs.with(state.active, { ...tab, stack: { entries: history, index: position } }),
  })
  const next = index + steps[move]
  if (entries[next] === href) return at(next)
  if (move === "REPLACE") return at(index, entries.with(index, href))
  const chat = chatOf(href)
  if (chat !== chatOf(current)) {
    const other = chat ? state.tabs.findIndex((each) => chatOf(hrefOf(each)) === chat) : -1
    if (other !== -1) return { ...state, active: other }
    if (tab.pinned) return open(state, href, home)
  }
  return at(index + 1, [...entries.slice(0, index + 1), href])
}

export const close = (state: State, matches: (tab: Tab, index: number) => boolean, home: string) => {
  const closed: Closed[] = []
  const tabs = state.tabs.filter((tab, index) => {
    if (!matches(tab, index)) return true
    closed.push({ tab, index })
    return false
  })
  return { state: tabs.length ? keepShown(state, tabs, closed.at(0)?.index) : open(empty, home), closed }
}

export const reopen = (state: State, entry: Closed): State => {
  const pinned = pinnedCount(state.tabs)
  const place = entry.tab.pinned
    ? Math.min(entry.index, pinned)
    : Math.min(Math.max(entry.index, pinned), state.tabs.length)
  return insert(state, entry.tab, place)
}

export const duplicate = (state: State, index: number): State => {
  const tab = state.tabs.at(index)
  if (!tab) return state
  const place = tab.pinned ? pinnedCount(state.tabs) : index + 1
  return insert(state, { ...tab, id: crypto.randomUUID(), pinned: undefined }, place)
}

export const pin = (state: State, index: number): State => {
  const tab = state.tabs.at(index)
  if (!tab) return state
  const rest = state.tabs.toSpliced(index, 1)
  return keepShown(state, rest.toSpliced(pinnedCount(rest), 0, { ...tab, pinned: tab.pinned ? undefined : true }))
}

export const move = (state: State, from: number, to: number): State => {
  const tab = state.tabs.at(from)
  const target = state.tabs.at(to)
  if (!tab || !target || from === to || Boolean(tab.pinned) !== Boolean(target.pinned)) return state
  return keepShown(state, state.tabs.toSpliced(from, 1).toSpliced(to, 0, tab))
}

const windowKey = "shell.window-tabs.v1"
const lastTabs = Preference.make("shell.window-tabs.last.v1", State, empty)
const encode = Schema.encodeSync(Schema.fromJsonString(State))

export type Stores = Pick<Platform.Info, "storage" | "windowStorage">

const listeners = Listeners.make<[]>()

export const read = (stores: Stores): State => {
  const own = stores.windowStorage?.get(windowKey)
  if (own !== undefined) return lastTabs.decode(own)
  const last = stores.storage.get(lastTabs.key)
  if (last !== undefined) stores.windowStorage?.set(windowKey, last)
  return lastTabs.decode(last)
}

export const write = (stores: Stores, next: State) => {
  if (next === read(stores)) return
  const raw = encode(next)
  stores.windowStorage?.set(windowKey, raw)
  stores.storage.set(lastTabs.key, raw)
  listeners.emit()
}

export function useTabs() {
  const platform = Platform.usePlatform()
  return useSyncExternalStore(listeners.subscribe, () => read(platform))
}
