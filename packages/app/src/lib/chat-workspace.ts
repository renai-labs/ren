export * as ChatWorkspace from "./chat-workspace.js"

import { useEffect, useState } from "react"
import type { SessionMessage } from "@ren/schema/session/message"
import { Schema } from "effect"
import { Platform } from "../platform/platform.js"
import { Preference } from "./preference.js"

export const Kind = Schema.Literals(["browser", "files", "changes", "activity", "terminal"])

const Tab = Schema.Struct({
  id: Schema.String,
  kind: Kind,
  label: Schema.String,
  file: Schema.optional(
    Schema.Struct({ path: Schema.String, preview: Schema.Boolean, line: Schema.optional(Schema.Number) }),
  ),
})

const Chosen = Schema.Union([Schema.Struct({ project: Schema.String }), Schema.Struct({ file: Schema.String })])

export const Panel = Schema.Struct({
  tabs: Schema.Array(Tab),
  active: Schema.optional(Schema.String),
  expanded: Schema.Array(Schema.String),
  chosen: Schema.optional(Chosen),
})

export type Panel = typeof Panel.Type
export type DriveTarget = { readonly spaceId: string | undefined; readonly file: SessionMessage.DriveFile }
export type FileTarget = NonNullable<typeof Tab.Type.file> & { readonly drive?: DriveTarget | undefined }
export type Tab = typeof Tab.Type & { readonly file?: FileTarget | undefined }

const State = Schema.Struct({ open: Schema.Boolean, maximized: Schema.Boolean, panel: Panel })

type State = typeof State.Type

const empty: State = { open: false, maximized: false, panel: { tabs: [], expanded: [] } }

const kept = 50

const memory = Preference.make(
  "chat.workspace.v1",
  Schema.Array(Schema.Struct({ id: Schema.String, state: State })),
  [],
)

const stateOf = (all: typeof memory.fallback, id: string) => all.find((entry) => entry.id === id)?.state ?? empty

const update = (storage: Platform.Storage, id: string, patch: Partial<State>) => {
  const all = memory.read(storage)
  memory.write(
    storage,
    [{ id, state: { ...stateOf(all, id), ...patch } }, ...all.filter((entry) => entry.id !== id)].slice(0, kept),
  )
}

export function useWorkspace(id: string) {
  const storage = Platform.usePlatform().storage
  const state = stateOf(Preference.usePreference(memory), id)
  return {
    ...state,
    setOpen: (open: boolean) => update(storage, id, { open }),
    setMaximized: (maximized: boolean) => update(storage, id, { maximized }),
    close: () => update(storage, id, { open: false, maximized: false }),
  }
}

export function useRequest<A extends { id: string }>(request: A | undefined, open: (request: A) => void) {
  const [handled, setHandled] = useState(request?.id)
  if (!request || request.id === handled) return
  setHandled(request.id)
  open(request)
}

export function useView<A>(request: { id: string } | undefined, initial: A) {
  const [view, setView] = useState(initial)
  useRequest(request, () => setView(initial))
  return [view, setView] as const
}

export function useSavePanel(id: string, open: Omit<Panel, "tabs"> & { tabs: ReadonlyArray<Tab> }) {
  const storage = Platform.usePlatform().storage
  const { tabs, active, expanded, chosen } = open
  useEffect(() => {
    const saved = tabs.filter((tab) => !tab.file?.drive).map(({ id, kind, label, file }) => ({ id, kind, label, file }))
    update(storage, id, { panel: { tabs: saved, active, expanded, chosen } })
  }, [storage, id, tabs, active, expanded, chosen])
}
