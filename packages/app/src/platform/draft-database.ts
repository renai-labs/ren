export * as DraftDatabase from "./draft-database.js"

import { IndexedStore } from "./indexed-store.js"
import { Schema } from "effect"
import { DraftChunks } from "./draft-chunks.js"
import type { DraftStore } from "./draft-store.js"

const documents = "documents"
const chunks = "chunks"

const countsOf = IndexedStore.decoder(Schema.Array(Schema.Int))
const keysOf = IndexedStore.decoder(Schema.Array(Schema.Tuple([Schema.String, Schema.Int])))
const textsOf = IndexedStore.decoder(Schema.Array(Schema.String))

const after = (key: string, index: number) => IDBKeyRange.bound([key, index], [key, Infinity])

export function open(): Promise<DraftStore.Large | undefined> {
  return IndexedStore.open<DraftStore.Large>("ren-drafts", 1, [documents, chunks], async (database) => {
    const read = database.read()
    const loaded = await Promise.all([
      IndexedStore.result(read.objectStore(documents).getAllKeys()),
      IndexedStore.result(read.objectStore(documents).getAll()),
      IndexedStore.result(read.objectStore(chunks).getAllKeys()),
      IndexedStore.result(read.objectStore(chunks).getAll()),
    ])
    const keys = textsOf(loaded[0]) ?? []
    const counts = countsOf(loaded[1]) ?? []
    const texts = textsOf(loaded[3]) ?? []
    const stored = new Map((keysOf(loaded[2]) ?? []).map((key, index) => [`${key[0]}\u0000${key[1]}`, texts[index]]))
    const transact = (use: (transaction: IDBTransaction) => void) => Promise.resolve().then(() => database.write(use))
    return {
      loaded: new Map(
        keys.map((key, index) => [
          key,
          DraftChunks.join(counts[index] ?? 0, (chunk) => stored.get(`${key}\u0000${chunk}`)),
        ]),
      ),
      write: (key, count, changed) =>
        transact((transaction) => {
          transaction.objectStore(documents).put(count, key)
          transaction.objectStore(chunks).delete(after(key, count))
          for (const chunk of changed) transaction.objectStore(chunks).put(chunk.text, [key, chunk.index])
        }),
      remove: (key) =>
        transact((transaction) => {
          transaction.objectStore(documents).delete(key)
          transaction.objectStore(chunks).delete(after(key, 0))
        }),
    }
  })
}
