export * as DraftStore from "./draft-store.js"

import type { ChatHost } from "@ren/chat"
import { Option, Result, Schema } from "effect"
import { DraftChunks } from "./draft-chunks.js"

export interface Large {
  readonly loaded: ReadonlyMap<string, string>
  readonly write: (key: string, count: number, chunks: ReadonlyArray<DraftChunks.Chunk>) => Promise<void>
  readonly remove: (key: string) => Promise<void>
}

const prefix = "ren.draft."
const Shared = Schema.Struct({ key: Schema.String, value: Schema.UndefinedOr(Schema.String) })
const decodeShared = Schema.decodeUnknownOption(Shared)

const quotaNames = new Set(["QuotaExceededError", "NS_ERROR_DOM_QUOTA_REACHED"])

const isQuota = (error: unknown) =>
  error instanceof DOMException && (quotaNames.has(error.name) || /quota/i.test(error.message))

type Entry = { value: string; saved?: ReadonlyArray<string> }

export function make(backing: Large | undefined, channel: BroadcastChannel | undefined): ChatHost.Storage {
  const state = { storage: Result.getOrUndefined(Result.try(() => window.localStorage)) }
  const post = (message: typeof Shared.Type) => channel?.postMessage(message)
  const memory = new Map<string, string>()
  const large = new Map<string, Entry>()
  for (const [key, value] of backing?.loaded ?? []) large.set(key, { value, saved: DraftChunks.split(value) })
  const attempt = <A>(use: (storage: Storage) => A): Result.Result<A, unknown> => {
    const storage = state.storage
    if (!storage) return Result.fail(undefined)
    const result = Result.try(() => use(storage))
    if (Result.isFailure(result) && !isQuota(result.failure)) state.storage = undefined
    return result
  }
  const read = (name: string) => Result.getOrUndefined(attempt((storage) => storage.getItem(name)))
  const remove = (name: string) => Result.isSuccess(attempt((storage) => storage.removeItem(name)))
  const write = (key: string, value: string) => {
    const name = prefix + key
    const put = () => attempt((storage) => storage.setItem(name, value))
    const first = put()
    if (Result.isSuccess(first)) return true
    if (!isQuota(first.failure)) return false
    remove(name)
    if (Result.isSuccess(put())) return true
    return Result.getOrElse(
      attempt((storage) =>
        Array.from({ length: storage.length }, (_, index) => storage.key(index))
          .filter((other): other is string => other !== null && other !== name && other.startsWith(prefix))
          .map((other) => ({ name: other, size: storage.getItem(other)?.length ?? 0 }))
          .toSorted((left, right) => right.size - left.size),
      ),
      () => [],
    ).some((other) => remove(other.name) && Result.isSuccess(put()))
  }
  const forgetLarge = (key: string) => {
    if (!large.delete(key)) return false
    void backing?.remove(key).catch(() => undefined)
    return true
  }
  window.addEventListener("storage", (event) => {
    const name = event.key
    if (!name?.startsWith(prefix)) return
    const key = name.slice(prefix.length)
    if (read(name) !== null) large.delete(key)
    memory.delete(key)
  })
  channel?.addEventListener("message", (event) => {
    const message = Option.getOrUndefined(decodeShared(event.data))
    if (!message) return
    if (message.value === undefined) large.delete(message.key)
    else large.set(message.key, { value: message.value })
    memory.delete(message.key)
  })
  return {
    get: (key) => memory.get(key) ?? large.get(key)?.value ?? read(prefix + key) ?? undefined,
    set: (key, value) => {
      if (backing && DraftChunks.large(value)) {
        const chunks = DraftChunks.split(value)
        const changed = DraftChunks.changed(large.get(key)?.saved, chunks)
        const entry: Entry = { value }
        large.set(key, entry)
        memory.delete(key)
        remove(prefix + key)
        void backing.write(key, chunks.length, changed).then(
          () => {
            entry.saved = chunks
          },
          () => undefined,
        )
        post({ key, value })
        return
      }
      forgetLarge(key)
      if (write(key, value)) memory.delete(key)
      else memory.set(key, value)
    },
    remove: (key) => {
      memory.delete(key)
      if (forgetLarge(key)) post({ key, value: undefined })
      remove(prefix + key)
    },
  }
}
