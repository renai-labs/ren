export * as SqliteStore from "./sqlite-store.js"

import { Database } from "bun:sqlite"
import { Effect } from "effect"
import type { OpenCodeSync } from "./opencode-sync.js"

// oxlint-disable-next-line ren/no-comments -- A write that finds OpenCode in a transaction fails at once, because waiting here would stop the thread that has to end that transaction.
export const make = (path: string) =>
  Effect.gen(function* () {
    const opened: { database: Database | undefined } = { database: undefined }
    yield* Effect.addFinalizer(() => Effect.sync(() => opened.database?.close()))
    const connect = () => {
      if (opened.database) return opened.database
      const database = new Database(path, { create: true })
      database.run("pragma busy_timeout = 0")
      database.run("pragma foreign_keys = on")
      return (opened.database = database)
    }
    return {
      read: (read) => {
        const database = connect()
        return database.transaction(() => read((sql, ...bindings) => database.query(sql).iterate(...bindings)))()
      },
      write: (write) => {
        const database = connect()
        return database
          .transaction(() => write((sql, ...bindings) => database.prepare(sql).all(...bindings)))
          .immediate()
      },
    } satisfies OpenCodeSync.Store
  })
