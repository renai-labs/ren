export * as Selections from "./selections.js"

import { Option, Schema } from "effect"
import { Selection } from "./selection.js"

interface Kept extends Schema.Schema.Type<typeof Kept> {}
const Kept = Schema.Struct({
  pick: Schema.optionalKey(Selection.Pick),
  choices: Schema.Record(Schema.String, Selection.Choice),
  at: Schema.Number,
})

const Stored = Schema.fromJsonString(Schema.Record(Schema.String, Kept))
const decode = Schema.decodeUnknownOption(Stored)
const encode = Schema.encodeSync(Stored)

export const limit = 64

export interface Storage {
  readonly get: (key: string) => string | undefined
  readonly set: (key: string, value: string) => void
}

export interface Store {
  readonly get: (scope: string) => Selection.Entry
  readonly update: (scope: string, change: (entry: Selection.Entry) => Selection.Entry) => Selection.Entry
  readonly subscribe: (listener: () => void) => () => void
}

// oxlint-disable-next-line ren/no-comments -- The picks of every chat and new-chat draft of one person on this device, kept across a reload. Each write reads the stored row again, so another tab's picks for other chats stay.
export const make = (storage: Storage, userId: string): Store => {
  const key = `chat.selections.${userId}.v1`
  const read = (): ReadonlyArray<readonly [string, Kept]> =>
    Object.entries(Option.getOrElse(decode(storage.get(key)), () => ({})))
  const entries = new Map<string, Selection.Entry>(
    read().map(([scope, kept]) => [scope, { choices: kept.choices, ...(kept.pick && { pick: kept.pick }) }]),
  )
  const listeners = new Set<() => void>()
  const save = (scope: string, entry: Selection.Entry) => {
    const others = read().filter(([other]) => other !== scope)
    const isEmpty = !entry.pick && Object.keys(entry.choices).length === 0
    const kept: Kept = { ...(entry.pick && { pick: entry.pick }), choices: entry.choices, at: Date.now() }
    const newest = [...(isEmpty ? [] : [[scope, kept] as const]), ...others]
      .toSorted(([, left], [, right]) => right.at - left.at)
      .slice(0, limit)
    storage.set(key, encode(Object.fromEntries(newest)))
  }
  const get = (scope: string) => entries.get(scope) ?? Selection.empty
  return {
    get,
    update: (scope, change) => {
      const previous = get(scope)
      const next = change(previous)
      if (next === previous) return next
      entries.set(scope, next)
      if (next.pick !== previous.pick || next.choices !== previous.choices) save(scope, next)
      for (const listener of listeners) listener()
      return next
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}
