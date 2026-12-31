export * as Drafts from "./drafts.js"

import { Composer, ComposerHistory } from "@ren/chat"
import { Struct } from "effect"
import { useRef, useState, useSyncExternalStore } from "react"
import { Platform } from "../platform/platform.js"
import { useMe } from "./use-me.js"

// oxlint-disable-next-line ren/no-comments -- An older version kept the picked model in the draft; it is in `Selections` now.
const decode = (raw: string | undefined): Composer.Draft => Struct.omit(Composer.decode(raw), ["model"])

export const fresh = "new"

export const session = (sessionId: string) => `session.${sessionId}`

export const space = (spaceId: string) => `new.space.${spaceId}`

export const named = (spaceId: string | undefined, name: string) => `new.space.${spaceId ?? ""}.draft.${name}`

export const prefilled = (text: string) =>
  Composer.withText(Composer.empty, text.trim() === "" ? "" : `${text.trimEnd()} `)

export function useWrite() {
  const platform = Platform.usePlatform()
  const drafts = platform.drafts ?? platform.storage
  return (key: string, draft: Composer.Draft) => {
    const encoded = Composer.encode(draft)
    if (encoded === undefined) drafts.remove(key)
    else drafts.set(key, encoded)
  }
}

export function useDraft(key: string, initial?: Composer.Draft) {
  const platform = Platform.usePlatform()
  const drafts = platform.drafts ?? platform.storage
  const read = () => {
    const stored = drafts.get(key)
    return stored === undefined && initial ? initial : decode(stored)
  }
  const [kept, setKept] = useState(() => ({ key, draft: read() }))
  const latest = useRef(kept)
  const draft = kept.key === key ? kept.draft : read()
  const set = (next: Composer.Draft) => {
    latest.current = { key, draft: next }
    setKept(latest.current)
    const encoded = Composer.encode(next)
    if (encoded === undefined) drafts.remove(key)
    else drafts.set(key, encoded)
  }
  const update = (change: (current: Composer.Draft) => Composer.Draft) =>
    set(change(latest.current.key === key ? latest.current.draft : read()))
  return { draft, set, update }
}

export interface Store {
  readonly get: () => Composer.Draft
  readonly set: (next: Composer.Draft) => void
  readonly update: (change: (current: Composer.Draft) => Composer.Draft) => void
  readonly subscribe: (listener: () => void) => () => void
}

const makeStore = (drafts: Pick<Platform.Drafts, "get" | "set" | "remove">, key: string): Store => {
  let current = decode(drafts.get(key))
  const listeners = new Set<() => void>()
  const set = (next: Composer.Draft) => {
    current = next
    const encoded = Composer.encode(next)
    if (encoded === undefined) drafts.remove(key)
    else drafts.set(key, encoded)
    for (const listener of listeners) listener()
  }
  return {
    get: () => current,
    set,
    update: (change) => set(change(current)),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

// oxlint-disable-next-line ren/no-comments -- A draft kept outside React state: only components that read it with useValue re-render as it changes, so typing does not re-render the chat around the composer.
export function useStore(key: string) {
  const platform = Platform.usePlatform()
  const drafts = platform.drafts ?? platform.storage
  return makeStore(drafts, key)
}

export const useValue = <A>(store: Store, select: (draft: Composer.Draft) => A) =>
  useSyncExternalStore(store.subscribe, () => select(store.get()))

export function useHistory() {
  const platform = Platform.usePlatform()
  const history = `history.${useMe().user.id}`
  const drafts = platform.drafts ?? platform.storage
  const read = () => ComposerHistory.decode(drafts.get(history))
  const write = (entries: ReadonlyArray<ComposerHistory.Entry>) => drafts.set(history, ComposerHistory.encode(entries))
  return {
    read,
    prepend: (entry: ComposerHistory.Entry) => write(ComposerHistory.prepend(read(), entry)),
    remove: (entry: ComposerHistory.Entry) => write(ComposerHistory.remove(read(), entry)),
  }
}
