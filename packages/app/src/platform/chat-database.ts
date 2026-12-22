export * as ChatDatabase from "./chat-database.js"

import { IndexedStore } from "./indexed-store.js"
import { Schema } from "effect"
import type { Platform } from "./platform.js"

const meta = "meta"
const bodies = "bodies"

const version = 1

const totalBytes = 100 * 1024 * 1024

const Meta = Schema.Struct({
  userId: Schema.String,
  sessionID: Schema.String,
  tier: Schema.Int,
  usedAt: Schema.Finite,
  bytes: Schema.Int,
  version: Schema.Int,
})
type Meta = typeof Meta.Type

const decodeMeta = IndexedStore.decoder(Meta)
const decodeMetas = IndexedStore.decoder(Schema.Array(Meta))
const decodeBody = IndexedStore.decoder(Schema.String)

const metas = (transaction: IDBTransaction) =>
  IndexedStore.result(transaction.objectStore(meta).getAll()).then((all) => decodeMetas(all) ?? [])

function drop(transaction: IDBTransaction, entry: Pick<Meta, "userId" | "sessionID">) {
  const key = [entry.userId, entry.sessionID]
  transaction.objectStore(meta).delete(key)
  transaction.objectStore(bodies).delete(key)
}

export function open(): Promise<Platform.ChatCache | undefined> {
  return IndexedStore.open<Platform.ChatCache>("ren-chats", version, [meta, bodies], (database) => {
    let off = false
    const guard = <A>(work: (transaction: IDBTransaction) => Promise<A> | A): Promise<A | void> => {
      if (off) return Promise.resolve()
      return database.write(work).catch(() => {
        off = true
      })
    }
    return {
      read: (userId, sessionID) =>
        guard(async (transaction) => {
          const key = [userId, sessionID]
          const known = decodeMeta(await IndexedStore.result(transaction.objectStore(meta).get(key)))
          const body = decodeBody(await IndexedStore.result(transaction.objectStore(bodies).get(key)))
          if (known?.version !== version || body === undefined) {
            if (known) drop(transaction, known)
            return
          }
          transaction.objectStore(meta).put({ ...known, usedAt: Date.now() }, key)
          return body
        }),
      write: (userId, sessionID, entry) =>
        guard(async (transaction) => {
          const all = await metas(transaction)
          const previous = all.find((each) => each.userId === userId && each.sessionID === sessionID)
          const next = {
            userId,
            sessionID,
            tier: Math.min(entry.tier, previous?.tier ?? entry.tier),
            usedAt: Date.now(),
            bytes: entry.body.length,
            version,
          }
          transaction.objectStore(meta).put(next, [userId, sessionID])
          transaction.objectStore(bodies).put(entry.body, [userId, sessionID])
          const entries = [...all.filter((each) => each !== previous), next]
          let bytes = entries.reduce((sum, each) => sum + each.bytes, 0)
          if (bytes <= totalBytes) return
          for (const each of entries.toSorted((a, b) => b.tier - a.tier || a.usedAt - b.usedAt)) {
            drop(transaction, each)
            bytes -= each.bytes
            if (bytes <= totalBytes) break
          }
        }),
      remove: (userId, sessionID) => guard((transaction) => drop(transaction, { userId, sessionID })),
      forget: (keep) =>
        guard(async (transaction) => {
          for (const entry of await metas(transaction)) if (entry.userId !== keep) drop(transaction, entry)
        }),
    }
  })
}
