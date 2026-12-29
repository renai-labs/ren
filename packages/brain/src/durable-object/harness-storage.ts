export * as DurableObjectHarnessStorage from "./harness-storage.js"

import { Effect, Layer, Schema } from "effect"
import { HarnessStorage } from "../harness-storage.js"

const Entries = Schema.Array(Schema.Struct({ type: Schema.String, name: Schema.String }))

const ForeignKeys = Schema.Array(Schema.Struct({ table: Schema.String }))

export const layer = (storage: DurableObjectStorage) =>
  Layer.succeed(
    HarnessStorage.Service,
    HarnessStorage.Service.of({
      clear: Effect.sync(() =>
        storage.transactionSync(() => {
          const drop = (left: typeof Entries.Type) => {
            if (left.length === 0) return
            const referenced = new Set(
              left.flatMap((entry) =>
                Schema.decodeUnknownSync(ForeignKeys)([
                  ...storage.sql.exec(`pragma foreign_key_list("${entry.name.replaceAll('"', '""')}")`),
                ])
                  .map((parent) => parent.table.toLowerCase())
                  .filter((parent) => parent !== entry.name.toLowerCase()),
              ),
            )
            const free = left.filter((entry) => !referenced.has(entry.name.toLowerCase()))
            const next = free.length > 0 ? free : left
            for (const entry of next)
              storage.sql.exec(`drop ${entry.type} if exists "${entry.name.replaceAll('"', '""')}"`)
            drop(left.filter((entry) => !next.includes(entry)))
          }
          drop(
            Schema.decodeUnknownSync(Entries)([
              ...storage.sql.exec(
                "select type, name from sqlite_master where type in ('table', 'view') and name not like '\\_%' escape '\\' and name not like 'sqlite\\_%' escape '\\' order by rowid desc",
              ),
            ]),
          )
        }),
      ),
    }),
  )
