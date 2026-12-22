export * as Drafts from "./drafts.js"

import { Composer, ComposerHistory } from "@ren/chat"
import type { SessionModel } from "@ren/schema/session/model"
import { useState, useSyncExternalStore } from "react"
import { Listeners } from "../platform/listeners.js"
import { Platform } from "../platform/platform.js"
import { useMe } from "./use-me.js"

export const fresh = "new"

export const session = (sessionId: string) => `session.${sessionId}`

export const space = (spaceId: string) => `new.space.${spaceId}`

export const named = (spaceId: string | undefined, name: string) => `new.space.${spaceId ?? ""}.draft.${name}`

export const prefilled = (text: string) =>
  Composer.withText(Composer.empty, text.trim() === "" ? "" : `${text.trimEnd()} `)

function useStorage() {
  const platform = Platform.usePlatform()
  const drafts = platform.drafts ?? platform.storage
  const write = (key: string, draft: Composer.Draft) => {
    const encoded = Composer.encode(draft)
    if (encoded === undefined) drafts.remove(key)
    else drafts.set(key, encoded)
  }
  return { drafts, write }
}

export const useWrite = () => useStorage().write

// oxlint-disable-next-line ren/no-comments -- A draft kept outside React state: only components that read it with useValue re-render as it changes, so typing does not re-render the chat around the composer.
export function useStore(key: string, initial?: Composer.Draft) {
  const { drafts, write } = useStorage()
  const makeStore = () => {
    const stored = drafts.get(key)
    let current = stored === undefined && initial ? initial : Composer.decode(stored)
    const changes = Listeners.make<[]>()
    const set = (next: Composer.Draft) => {
      current = next
      write(key, next)
      changes.emit()
    }
    return {
      key,
      get: () => current,
      set,
      chooseModel: (next: SessionModel.Ref) => set(Composer.withModel(current, next)),
      update: (change: (draft: Composer.Draft) => Composer.Draft) => set(change(current)),
      subscribe: changes.subscribe,
    }
  }
  const [store, setStore] = useState(makeStore)
  if (store.key !== key) setStore(makeStore())
  return store
}

export const useValue = <A>(store: ReturnType<typeof useStore>, select: (draft: Composer.Draft) => A) =>
  useSyncExternalStore(store.subscribe, () => select(store.get()))

export function useHistory() {
  const { drafts } = useStorage()
  const userId = useMe().user.id
  const history = `history.${userId}`
  const read = () => ComposerHistory.decode(drafts.get(history))
  const write = (entries: ReadonlyArray<ComposerHistory.Entry>) => drafts.set(history, ComposerHistory.encode(entries))
  return {
    userId,
    read,
    prepend: (entry: ComposerHistory.Entry) => write(ComposerHistory.prepend(read(), entry)),
    remove: (entry: ComposerHistory.Entry) => write(ComposerHistory.remove(read(), entry)),
  }
}
