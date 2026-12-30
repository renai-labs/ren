export * as HarnessStorage from "./harness-storage.js"

import { Context, Effect } from "effect"
import { BrainStorage } from "./brain-storage.js"

const versionKey = "ren:harness-version"

const flushedKey = "ren:flushed-version"

export class Service extends Context.Service<Service, { readonly clear: Effect.Effect<void> }>()(
  "@ren/brain/HarnessStorage",
) {}

// oxlint-disable-next-line ren/no-comments -- Runs before the harness opens its database. The database of another harness version is cleared only when that version flushed sync, so Postgres holds every chat. Otherwise the harness migrates it, after `beforeMigration`.
export const prepare = Effect.fnUntraced(function* (version: string, beforeMigration: Effect.Effect<void>) {
  const storage = yield* BrainStorage.Service
  const harness = yield* Service
  const stored = yield* Effect.promise(() => storage.get(versionKey))
  const flushed = yield* Effect.promise(() => storage.get(flushedKey))
  if (stored && stored !== version) {
    if (flushed === stored) {
      yield* Effect.logInfo(`The harness moves from version ${stored} to ${version}; its database is cleared`)
      yield* harness.clear
    } else yield* beforeMigration
  }
  yield* Effect.promise(() => storage.put(versionKey, version))
  yield* Effect.promise(() => storage.delete(flushedKey))
})

// oxlint-disable-next-line ren/no-comments -- Only after a flush that drained, with no request open, so nothing changes before the next boot.
export const flushed = (version: string) =>
  Effect.flatMap(BrainStorage.Service, (storage) => Effect.promise(() => storage.put(flushedKey, version)))
