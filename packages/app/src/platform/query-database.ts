export * as QueryDatabase from "./query-database.js"

import { IndexedStore } from "./indexed-store.js"
import type { Platform } from "./platform.js"

const store = "cache"
const owner = "ren.queries.user.v1"

// oxlint-disable-next-line ren/no-comments -- Keeps the query cache between page loads, so a reload paints the last screen before the network answers. The cache belongs to one member: a tab reads and writes it only while it is signed in as the member the browser last signed in as, so a tab left open never hands one member's rows to the next. A new build (this module's URL carries the bundle's hash) drops what an older one kept, because its rows may have another shape.
export function open(): Promise<Platform.QueryStore | undefined> {
  const build = import.meta.url
  return IndexedStore.open<Platform.QueryStore>("ren-queries", 1, [store], async (database) => {
    const kept: unknown = await IndexedStore.result(database.read().objectStore(store).get(store))
    const mine = Array.isArray(kept) && kept[0] === build && kept[1] === localStorage.getItem(owner)
    const state: unknown = mine ? kept[2] : undefined
    let user: string | undefined
    return {
      kept: typeof state === "object" && state !== null ? state : undefined,
      sign: (next) => {
        user = next
        if (next) localStorage.setItem(owner, next)
        else localStorage.removeItem(owner)
      },
      watch: (read) => {
        const write = () => {
          if (!user || localStorage.getItem(owner) !== user) return
          void database
            .write((transaction) => void transaction.objectStore(store).put([build, user, read()], store))
            .catch(() => undefined)
        }
        document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && write())
        window.addEventListener("pagehide", write)
        return write
      },
    }
  })
}
