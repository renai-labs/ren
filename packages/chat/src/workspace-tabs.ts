export * as WorkspaceTabs from "./workspace-tabs.js"

import { PreviewPlatform } from "@ren/schema/preview-platform"
import { Schema } from "effect"

export const Kind = Schema.Literals([
  "browser",
  "files",
  "changes",
  "activity",
  "terminal",
  "preview",
  "platform",
  "new",
])
export type Kind = typeof Kind.Type

const SavedTab = Schema.Struct({
  id: Schema.String,
  kind: Kind,
  label: Schema.String,
  isTemporary: Schema.optional(Schema.Boolean),
  file: Schema.optional(
    Schema.Struct({
      path: Schema.String,
      line: Schema.optional(Schema.Number),
      preview: Schema.optional(Schema.Boolean),
    }),
  ),
  previewID: Schema.optional(Schema.String),
  platform: Schema.optional(PreviewPlatform.Name),
})

export const Saved = Schema.Struct({
  tabs: Schema.Array(SavedTab),
  active: Schema.optional(Schema.String),
  closedPreviews: Schema.optional(Schema.Array(Schema.String)),
})
export type Saved = typeof Saved.Type

export interface File {
  readonly path: string
  readonly line?: number | undefined
}

export interface Tab {
  readonly id: string
  readonly kind: Kind
  readonly label: string
  readonly isTemporary: boolean
  readonly file?: File | undefined
  readonly previewID?: string | undefined
  readonly platform?: PreviewPlatform.Name | undefined
}

export interface Closed {
  readonly tab: Tab
  readonly index: number
}

export interface State {
  readonly tabs: ReadonlyArray<Tab>
  readonly active: string
  readonly closed: ReadonlyArray<Closed>
  readonly closedPreviews: ReadonlyArray<string>
}

export type Resource =
  | { readonly kind: "browser" | "changes" | "activity" | "new" }
  | { readonly kind: "files"; readonly file?: File | undefined }
  | { readonly kind: "terminal"; readonly isAnother?: boolean | undefined }
  | {
      readonly kind: "preview"
      readonly previewID: string
      readonly name: string
      readonly platform?: PreviewPlatform.Name | undefined
    }
  | { readonly kind: "platform"; readonly platform: PreviewPlatform.Name }

export const closedLimit = 20

const closedPreviewLimit = 50

const labels: Readonly<Record<Exclude<Kind, "preview" | "platform">, string>> = {
  browser: "Browser",
  files: "Files",
  changes: "Changes",
  activity: "Activity",
  terminal: "Terminal",
  new: "New tab",
}

const newTab: Tab = { id: "new", kind: "new", label: labels.new, isTemporary: false }

const isExploratory = (kind: Kind) => kind === "files" || kind === "changes" || kind === "activity"

export const active = (state: State) => state.tabs.find((tab) => tab.id === state.active)

export const isEmpty = (state: Pick<State, "tabs">) => state.tabs.every((tab) => tab.kind === "new")

export const canShow = (state: Pick<State, "tabs" | "closedPreviews">, previewID: string) =>
  isEmpty(state) && !state.closedPreviews.includes(previewID)

export const waiting = (state: Pick<State, "tabs">, platform: string | undefined) =>
  platform ? state.tabs.find((tab) => tab.kind === "platform" && tab.platform === platform) : undefined

const holderOf = (state: State, resource: Resource) => {
  const current = active(state)
  const same = state.tabs.filter((tab) => tab.kind === resource.kind)
  if (resource.kind === "preview") return same.find((tab) => tab.previewID === resource.previewID)
  if (resource.kind === "platform") return waiting(state, resource.platform)
  if (resource.kind === "terminal" && resource.isAnother) return
  const path = resource.kind === "files" ? resource.file?.path : undefined
  if (path) return same.find((tab) => tab.file?.path === path)
  return current?.kind === resource.kind ? current : same.at(0)
}

const freeLabel = (tabs: ReadonlyArray<Tab>, label: string) => {
  const taken = new Set(tabs.map((tab) => tab.label))
  const number = tabs.findIndex((_, index) => !taken.has(index === 0 ? label : `${label} ${index + 1}`))
  if (number === 0 || tabs.length === 0) return label
  return `${label} ${number === -1 ? tabs.length + 1 : number + 1}`
}

const contentOf = (state: State, resource: Resource): Omit<Tab, "id" | "isTemporary"> => {
  if (resource.kind === "preview") return { kind: resource.kind, label: resource.name, previewID: resource.previewID }
  if (resource.kind === "platform")
    return { kind: resource.kind, label: PreviewPlatform.labels[resource.platform], platform: resource.platform }
  if (resource.kind === "files") return { kind: resource.kind, label: labels.files, file: resource.file }
  if (resource.kind === "terminal") return { kind: resource.kind, label: freeLabel(state.tabs, labels.terminal) }
  return { kind: resource.kind, label: labels[resource.kind] }
}

const withoutNew = (state: State): State =>
  active(state)?.kind === "new" ? { ...state, tabs: state.tabs.filter((tab) => tab.kind !== "new") } : state

const shown = (state: State, tab: Tab): State => ({
  ...state,
  tabs: state.tabs.map((each) => (each.id === tab.id ? tab : each)),
  active: tab.id,
  closedPreviews: state.closedPreviews.filter((previewID) => previewID !== tab.previewID),
})

const openNew = (state: State): State =>
  state.tabs.some((tab) => tab.kind === "new")
    ? { ...state, active: newTab.id }
    : { ...state, tabs: [...state.tabs, newTab], active: newTab.id }

const focused = (holder: Tab, resource: Resource): Tab => {
  if (resource.kind === "files" && resource.file) return { ...holder, file: resource.file }
  if (resource.kind === "preview") return { ...holder, label: resource.name }
  return holder
}

const added = (state: State, tab: Tab): State => {
  const place = active(state)?.kind === "new" ? state.tabs.findIndex((each) => each.kind === "new") : state.tabs.length
  const rest = withoutNew(state)
  return shown({ ...rest, tabs: rest.tabs.toSpliced(place, 0, tab) }, tab)
}

export const open = (state: State, resource: Resource, options?: { readonly isKept?: boolean }): State => {
  if (resource.kind === "new") return openNew(state)
  const isKept = options?.isKept === true
  const holder = holderOf(state, resource)
  if (holder)
    return shown(withoutNew(state), { ...focused(holder, resource), isTemporary: holder.isTemporary && !isKept })
  const isTemporary = isExploratory(resource.kind) && !isKept
  const content = { ...contentOf(state, resource), isTemporary }
  const waitingTab = resource.kind === "preview" ? waiting(state, resource.platform) : undefined
  const slot = isTemporary ? state.tabs.find((tab) => tab.isTemporary) : waitingTab
  return slot
    ? shown(withoutNew(state), { id: slot.id, ...content })
    : added(state, { id: crypto.randomUUID(), ...content })
}

export const select = (state: State, id: string): State =>
  state.tabs.some((tab) => tab.id === id) ? { ...state, active: id } : state

export const keep = (state: State, id: string): State => ({
  ...state,
  tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, isTemporary: false } : tab)),
})

export const close = (state: State, ids: ReadonlyArray<string>): State => {
  const closing = state.tabs.flatMap((tab, index) => (ids.includes(tab.id) ? [{ tab, index }] : []))
  const tabs = state.tabs.filter((tab) => !ids.includes(tab.id))
  const place = state.tabs.slice(
    0,
    state.tabs.findIndex((tab) => tab.id === state.active),
  )
  const before = place.filter((tab) => !ids.includes(tab.id)).length
  const next = tabs.find((tab) => tab.id === state.active) ?? tabs[Math.min(before, tabs.length - 1)] ?? newTab
  const previews = closing.flatMap((each) => each.tab.previewID ?? [])
  return {
    tabs: tabs.length > 0 ? tabs : [newTab],
    active: next.id,
    closed: [...state.closed, ...closing.filter((each) => each.tab.kind !== "new")].slice(-closedLimit),
    closedPreviews: [...state.closedPreviews.filter((previewID) => !previews.includes(previewID)), ...previews].slice(
      -closedPreviewLimit,
    ),
  }
}

export const others = (state: State, id: string) => state.tabs.flatMap((tab) => (tab.id === id ? [] : [tab.id]))

export const toRight = (state: State, id: string) =>
  state.tabs.slice(state.tabs.findIndex((tab) => tab.id === id) + 1).map((tab) => tab.id)

const isOpen = (state: State, tab: Tab) =>
  tab.kind !== "terminal" &&
  state.tabs.some(
    (each) =>
      each.kind === tab.kind &&
      each.file?.path === tab.file?.path &&
      each.previewID === tab.previewID &&
      each.platform === tab.platform,
  )

const newestClosed = (state: State) => state.closed.findLastIndex((each) => !isOpen(state, each.tab))

export const canReopen = (state: State) => newestClosed(state) !== -1

export const reopen = (state: State): State => {
  const newest = newestClosed(state)
  const entry = state.closed[newest]
  if (!entry) return state
  const rest = withoutNew({ ...state, closed: state.closed.slice(0, newest) })
  const tab = { ...entry.tab, isTemporary: false }
  return shown({ ...rest, tabs: rest.tabs.toSpliced(entry.index, 0, tab) }, tab)
}

export const move = (state: State, id: string, to: number): State => {
  const from = state.tabs.findIndex((tab) => tab.id === id)
  const tab = state.tabs[from]
  if (!tab || to < 0 || to >= state.tabs.length) return state
  return { ...state, tabs: state.tabs.toSpliced(from, 1).toSpliced(to, 0, tab) }
}

export const moveBy = (state: State, id: string, step: 1 | -1): State =>
  move(state, id, state.tabs.findIndex((tab) => tab.id === id) + step)

export const save = (state: State): Saved => ({
  tabs: state.tabs,
  active: state.active,
  closedPreviews: state.closedPreviews,
})

const wasTemporary = (tab: Saved["tabs"][number]) =>
  tab.isTemporary ?? (tab.kind === "files" && tab.file?.preview !== false)

export const restore = (saved: Saved | undefined): State => {
  const stored = saved?.tabs ?? []
  const temporary = stored.find(wasTemporary)?.id
  const tabs = stored.map((tab): Tab => ({
    id: tab.id,
    kind: tab.kind,
    label: tab.label,
    isTemporary: tab.id === temporary,
    file: tab.file && { path: tab.file.path, line: tab.file.line },
    previewID: tab.previewID,
    platform: tab.platform,
  }))
  const last = tabs.at(-1) ?? newTab
  return {
    tabs: tabs.length > 0 ? tabs : [newTab],
    active: tabs.find((tab) => tab.id === saved?.active)?.id ?? last.id,
    closed: [],
    closedPreviews: saved?.closedPreviews ?? [],
  }
}
