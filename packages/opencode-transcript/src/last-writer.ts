export * as LastWriter from "./last-writer.js"

import type { Session } from "@ren/schema/session"
import { Sync } from "@ren/schema/sync"
import { Predicate, Schema } from "effect"
import type { OpenCodeSync } from "./opencode-sync.js"

export const tables = [
  "create table if not exists ren_saved (session_id text primary key, upload integer, seq integer)",
  "create table if not exists ren_disk (generation integer not null)",
]

const Generations = Schema.Array(Schema.Struct({ generation: Schema.Int }))

// oxlint-disable-next-line ren/no-comments -- Ren takes saves only from the current generation of a brain, and a generation has one disk. So on a disk of this generation, nobody else can have saved, except when a sandbox wakes under its own id with an older disk. Each save and each load looks for that with `Sync.isBehind`.
export const isOf = (query: OpenCodeSync.Query, generation: number) =>
  Schema.decodeUnknownSync(Generations)([...query("select generation from ren_disk")]).at(0)?.generation === generation

export const stamp = (query: OpenCodeSync.Query, generation: number) => {
  query("delete from ren_disk")
  query("insert into ren_disk (generation) values (?)", generation)
}

interface Local {
  readonly seq: number
  readonly upload: number | null
  readonly has_receipt: number
}

// oxlint-disable-next-line ren/no-comments -- A chat without a receipt was made on this disk and never saved from it. A receipt without a number is of a chat that an older Ren gave back.
export const base = (local: Local): Sync.Base => ({ upload: local.has_receipt ? local.upload : 0, seq: local.seq })

// oxlint-disable-next-line ren/no-comments -- For a disk of another generation, or of none. A chat without a receipt can be from a brain that wrote none. Two saves can be of another disk although no number says so: one of an older brain, and one that a restore took the event number of.
export const isOld = (saved: Sync.Checkpoint | undefined, local: Local) => {
  if (!saved) return false
  const isSaved = Predicate.isNumber(saved.syncSeq)
  if (local.upload && "savedUpload" in saved && !Predicate.isNumber(saved.savedUpload) && isSaved) return true
  if (!Predicate.isNumber(local.upload) && saved.savedUpload && !isSaved) return true
  return Sync.isBehind({ upload: local.upload, seq: local.seq }, saved)
}

export const announce = (query: OpenCodeSync.Query, id: Session.ID, upload: number | null) =>
  query(
    "insert into ren_saved (session_id, upload) values (?, ?) on conflict (session_id) do update set upload = coalesce(max(coalesce(upload, 0), excluded.upload), upload)",
    id,
    upload,
  )

export const confirm = (query: OpenCodeSync.Query, id: Session.ID, seq: number) =>
  query("update ren_saved set seq = ? where session_id = ?", seq, id)

const forgotten = ["ren_change", "ren_whole", "ren_saved"]

export const forget = (query: OpenCodeSync.Query, ids: ReadonlyArray<Session.ID>) => {
  for (const name of forgotten)
    query(`delete from ${name} where session_id in (select value from json_each(?))`, JSON.stringify(ids))
}

const chatTables = ["session_v2", "session_message", "session_part", "session_inbox"]

const keyOf = (name: string) => (name === "session_v2" ? "id" : "session_id")

// oxlint-disable-next-line ren/no-comments -- The copy keeps OpenCode's columns, so it can be read with the same queries. New tables each time, because an update of OpenCode can change the columns. Nothing deletes them.
export const setAside = (query: OpenCodeSync.Query, ids: ReadonlyArray<Session.ID>, at: number) => {
  for (const name of chatTables) {
    query(`create table ren_aside_${at}_${name} as select * from ${name} where 0`)
    query(
      `insert into ren_aside_${at}_${name} select * from ${name} where ${keyOf(name)} in (select value from json_each(?))`,
      JSON.stringify(ids),
    )
  }
}

// oxlint-disable-next-line ren/no-comments -- OpenCode's other tables follow the chat through their foreign keys.
export const remove = (query: OpenCodeSync.Query, ids: ReadonlyArray<Session.ID>) => {
  const list = JSON.stringify(ids)
  query("delete from job where session_id in (select value from json_each(?))", list)
  query("delete from session_v2 where id in (select value from json_each(?))", list)
  query("delete from event_sequence where aggregate_id in (select value from json_each(?))", list)
  forget(query, ids)
}

export const hasAside = (query: OpenCodeSync.Query) =>
  [...query("select 1 from sqlite_master where type = 'table' and name like 'ren\\_aside\\_%' escape '\\' limit 1")]
    .length > 0
