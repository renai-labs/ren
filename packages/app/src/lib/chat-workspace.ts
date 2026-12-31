export * as ChatWorkspace from "./chat-workspace.js"

import { WorkspaceTabs } from "@ren/chat"
import { useEffect, useEffectEvent } from "react"
import { Schema } from "effect"
import { Platform } from "../platform/platform.js"
import { Preference } from "./preference.js"

const Chosen = Schema.Union([Schema.Struct({ project: Schema.String }), Schema.Struct({ file: Schema.String })])

export const Panel = Schema.Struct({
  ...WorkspaceTabs.Saved.fields,
  expanded: Schema.Array(Schema.String),
  chosen: Schema.optional(Chosen),
})

export type Panel = typeof Panel.Type

const State = Schema.Struct({
  open: Schema.Boolean,
  maximized: Schema.Boolean,
  docked: Schema.optional(Schema.Boolean),
  panel: Panel,
})

type State = typeof State.Type

const empty: State = { open: false, maximized: false, panel: { tabs: [], expanded: [] } }

const kept = 50

const memory = Preference.make(
  "chat.workspace.v1",
  Schema.Array(Schema.Struct({ id: Schema.String, state: State })),
  [],
)

const stateOf = (all: ReadonlyArray<{ readonly id: string; readonly state: State }>, id: string) =>
  all.find((entry) => entry.id === id)?.state ?? empty

const update = (storage: Platform.Storage, id: string, change: (state: State) => State) => {
  const all = memory.read(storage)
  memory.write(
    storage,
    [{ id, state: change(stateOf(all, id)) }, ...all.filter((entry) => entry.id !== id)].slice(0, kept),
  )
}

export interface Layout {
  readonly isOpen: boolean
  readonly isExpanded: boolean
  readonly isChatShown: boolean
}

export function useWorkspace(id: string) {
  const storage = Platform.usePlatform().storage
  const state = stateOf(Preference.usePreference(memory), id)
  return {
    isOpen: state.open,
    isExpanded: state.open && state.maximized,
    isChatShown: state.docked === true,
    panel: state.panel,
    arrange: (next: Partial<Layout>) =>
      update(storage, id, (current) => ({
        ...current,
        open: next.isOpen ?? current.open,
        maximized: next.isExpanded ?? current.maximized,
        docked: next.isChatShown ?? current.docked ?? false,
      })),
  }
}

export function useSavePanel(id: string, panel: Panel) {
  const storage = Platform.usePlatform().storage
  const save = useEffectEvent(() => update(storage, id, (current) => ({ ...current, panel })))
  const encoded = JSON.stringify(panel)
  useEffect(() => {
    save()
  }, [id, encoded])
}
