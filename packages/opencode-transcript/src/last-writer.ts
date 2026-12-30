export * as LastWriter from "./last-writer.js"

import type { Session } from "@ren/schema/session"
import type { Sync } from "@ren/schema/sync"
import { Predicate } from "effect"
import type { OpenCodeSync } from "./opencode-sync.js"

export const table = "create table if not exists ren_saved (session_id text primary key, upload integer, seq integer)"

// oxlint-disable-next-line ren/no-comments -- Ren numbers the uploads of a chat and takes a save only under the newest number. A disk writes the number of each save down before it commits, so a higher number in Ren is a save of another disk. A disk from before these numbers, or a Ren that does not send them, leaves only the event number.
export const isOld = (
  saved: Sync.Checkpoint | undefined,
  local: { readonly seq: number; readonly upload: number | null },
) => {
  if (!saved) return false
  const receipt = local.upload
  if (Predicate.isNumber(receipt) && "savedUpload" in saved) return (saved.savedUpload ?? 0) > receipt
  // oxlint-disable-next-line ren/no-comments -- A restore cleared the event number, and this disk cannot have asked for it.
  if (!Predicate.isNumber(receipt) && saved.savedUpload && !Predicate.isNumber(saved.syncSeq)) return true
  return (saved.syncSeq ?? 0) > local.seq
}

export const announce = (query: OpenCodeSync.Query, id: Session.ID, upload: number) =>
  query(
    "insert into ren_saved (session_id, upload) values (?, ?) on conflict (session_id) do update set upload = excluded.upload",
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

const tables = ["session_v2", "session_message", "session_part", "session_inbox"]

const keyOf = (name: string) => (name === "session_v2" ? "id" : "session_id")

// oxlint-disable-next-line ren/no-comments -- The copy keeps OpenCode's columns, so it can be read with the same queries. New tables each time, because an update of OpenCode can change the columns. Nothing deletes them.
export const setAside = (query: OpenCodeSync.Query, ids: ReadonlyArray<Session.ID>, at: number) => {
  for (const name of tables) {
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
