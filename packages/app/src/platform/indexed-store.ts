export * as IndexedStore from "./indexed-store.js"

import { Option, Schema } from "effect"

export function decoder<A>(schema: Schema.Decoder<A>) {
  const decode = Schema.decodeUnknownOption(schema)
  return (value: unknown) => Option.getOrUndefined(decode(value))
}

interface Store {
  read(): IDBTransaction
  write<T>(work: (transaction: IDBTransaction) => T | Promise<T>): Promise<T>
}

export function open<A>(
  name: string,
  version: number,
  stores: string[],
  setup: (store: Store) => A | Promise<A>,
): Promise<A | undefined> {
  if (typeof indexedDB === "undefined") return Promise.resolve(undefined)
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, version)
    request.addEventListener("upgradeneeded", () => {
      for (const store of stores) request.result.createObjectStore(store)
    })
    request.addEventListener("blocked", () => reject(new Error(`Another tab holds an older ${name} database`)))
    void result(request).then(resolve, reject)
  })
    .then((database) => {
      database.addEventListener("versionchange", () => database.close())
      return setup({
        read: () => database.transaction(stores, "readonly"),
        write: async (work) => {
          const transaction = database.transaction(stores, "readwrite")
          const value = await work(transaction)
          await done(transaction)
          return value
        },
      })
    })
    .catch(() => undefined)
}

export const result = <A>(request: IDBRequest<A>) =>
  new Promise<A>((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result))
    request.addEventListener("error", () => reject(request.error ?? new Error("Database request failed")))
  })

const done = (transaction: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    const fail = () => reject(transaction.error ?? new Error(`The ${transaction.db.name} write failed`))
    transaction.addEventListener("complete", () => resolve())
    transaction.addEventListener("error", fail)
    transaction.addEventListener("abort", fail)
  })
