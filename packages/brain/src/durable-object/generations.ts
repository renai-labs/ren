export * as Generations from "./generations.js"

import { Option, Schema } from "effect"

const key = "ren:generation"

const Stored = Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThan(0))

const changed = "This brain starts again with a new generation"

export const isChanged = (error: unknown) => error instanceof Error && error.message.includes(changed)

const revocable = <Target extends object>(target: Target, replaced: Partial<Target> = {}) => {
  const methods = new Map<PropertyKey, unknown>()
  return Proxy.revocable(target, {
    get: (_, name) => {
      // oxlint-disable-next-line no-restricted-globals -- A proxy handler reads any property by its name.
      if (name in replaced) return Reflect.get(replaced, name)
      const known = methods.get(name)
      if (known) return known
      // oxlint-disable-next-line no-restricted-globals -- workerd's objects read their properties only with themselves as the receiver, not with the proxy.
      const value: unknown = Reflect.get(target, name, target)
      if (typeof value !== "function") return value
      const method: unknown = value.bind(target)
      methods.set(name, method)
      return method
    },
  })
}

// oxlint-disable-next-line ren/no-comments -- OpenCode still writes for a moment after its brain ended. That must not land in the storage of the next generation, so a brain gets a handle that stops working with it.
const lend = (storage: DurableObjectStorage) => {
  const sql = revocable(storage.sql)
  const all = revocable(storage, { sql: sql.proxy })
  return {
    storage: all.proxy,
    revoke: () => {
      all.revoke()
      sql.revoke()
    },
  }
}

// oxlint-disable-next-line ren/no-comments -- The object keeps the newest generation that Ren signed. An object from before the generations has the first one.
export const make = async (context: {
  readonly storage: DurableObjectStorage
  readonly abort: (reason: string) => void
}) => {
  const generation = Option.getOrElse(Schema.decodeUnknownOption(Stored)(await context.storage.get(key)), () => 1)
  const lent = lend(context.storage)
  const state = { newest: generation }
  const ended = Promise.withResolvers<never>()
  return {
    generation,
    storage: lent.storage,
    // oxlint-disable-next-line ren/no-comments -- Deletes all that the old generation stored, then resets the object. Only a reset ends every turn and connection of the old brain, so this never returns: the worker sends the request again, and the new object answers it.
    raise: async (next: number) => {
      if (next <= generation) return
      if (next <= state.newest) return ended.promise
      state.newest = next
      lent.revoke()
      // oxlint-disable-next-line ren/no-comments -- Also after a failure: the object still has its old generation then, and the next call tries again.
      const reason = await Promise.all([context.storage.deleteAll(), context.storage.put(key, String(next))])
        .then(() => context.storage.sync())
        .then(
          () => changed,
          (error: unknown) => `${changed}, but its storage failed: ${String(error)}`,
        )
      context.abort(reason)
      return ended.promise
    },
  }
}
