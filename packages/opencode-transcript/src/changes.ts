export * as OpenCodeChanges from "./changes.js"

import type { Session } from "@ren/schema/session"
import { Sync } from "@ren/schema/sync"
import { Schema } from "effect"
import { LastWriter } from "./last-writer.js"
import type { OpenCodeSync } from "./opencode-sync.js"

const table = `create table if not exists ren_change (
  position integer primary key autoincrement,
  session_id text not null,
  message_id text not null
)`

const sessionIndex = "create index if not exists ren_change_session on ren_change (session_id)"

const log = (row: "new" | "old", id: string) =>
  `begin insert into ren_change (session_id, message_id) values (${row}.session_id, ${row}.${id}); end`

const triggers = {
  ren_change_message_insert: `create trigger ren_change_message_insert after insert on session_message ${log("new", "id")}`,
  ren_change_message_update: `create trigger ren_change_message_update after update on session_message ${log("new", "id")}`,
  ren_change_message_delete: `create trigger ren_change_message_delete after delete on session_message ${log("old", "id")}`,
  ren_change_part_insert: `create trigger ren_change_part_insert after insert on session_part ${log("new", "message_id")}`,
  ren_change_part_update: `create trigger ren_change_part_update after update on session_part ${log("new", "message_id")}`,
  ren_change_part_delete: `create trigger ren_change_part_delete after delete on session_part ${log("old", "message_id")}`,
} as const

const everyMessage = "insert into ren_change (session_id, message_id) select session_id, id from session_message"

const wholeTable = `create table if not exists ren_whole (
  session_id text primary key,
  needs_full_list integer not null default 1
)`

const everyFullList = "update ren_whole set needs_full_list = 1"

// oxlint-disable-next-line ren/no-comments -- The next save of the chat sends every message and, when this brain holds the whole chat, the list of them all. So it also takes back what another disk changed or added.
export const sendAll = (query: OpenCodeSync.Query, id: Session.ID) => {
  query(`${everyMessage} where session_id = ?`, id)
  query(`${everyFullList} where session_id = ?`, id)
}

const Triggers = Schema.Array(Schema.Struct({ name: Schema.String, tbl_name: Schema.String, sql: Schema.String }))

// oxlint-disable-next-line ren/no-comments -- A table that is renamed takes its triggers with it and changes their text, so a trigger counts only with its own text on its own table.
const missingTriggers = (query: OpenCodeSync.Query) => {
  const present = new Map(
    Schema.decodeUnknownSync(Triggers)([
      ...query(
        "select name, tbl_name, sql from sqlite_master where type = 'trigger' and tbl_name in ('session_message', 'session_part')",
      ),
    ]).map((trigger) => [trigger.name, trigger]),
  )
  return Object.entries(triggers).filter(([name, create]) => {
    const trigger = present.get(name)
    return (
      trigger?.tbl_name !== (name.startsWith("ren_change_part_") ? "session_part" : "session_message") ||
      trigger.sql !== create.replace(/^create trigger/, "CREATE TRIGGER")
    )
  })
}

export const isReady = (query: OpenCodeSync.Query) =>
  isTable(query, "ren_whole") &&
  isTable(query, "ren_change") &&
  isTable(query, "ren_saved") &&
  isTable(query, "ren_disk") &&
  [...query("select 1 from sqlite_master where type = 'index' and name = 'ren_change_session'")].length > 0 &&
  missingTriggers(query).length === 0

// oxlint-disable-next-line ren/no-comments -- OpenCode refuses to open a database that has tables but none of its own, so this runs only after OpenCode made its tables. While a trigger was missing, changes and deletes went unrecorded: each chat is sent once more, with the list of all its messages.
export const prepare = (query: OpenCodeSync.Query) => {
  const hasLog = isTable(query, "ren_change")
  query(table)
  query(sessionIndex)
  query(wholeTable)
  for (const create of LastWriter.tables) query(create)
  const missing = missingTriggers(query)
  if (hasLog && missing.length === 0) return
  for (const [name, create] of missing) {
    query(`drop trigger if exists ${name}`)
    query(create)
  }
  query(everyMessage)
  query(everyFullList)
}

export const isTable = (query: OpenCodeSync.Query, name: string) =>
  [...query("select 1 from sqlite_master where type = 'table' and name = ?", name)].length > 0

export const isMigrating = (query: OpenCodeSync.Query) => isTable(query, "ren_held_session_v2")

const protectedTables = {
  session_v2: [...Object.keys(Sync.OpenCodeSessionRow.fields), "revert"],
  session_message: Object.keys(Sync.OpenCodeMessageRow.fields),
  session_part: ["session_id", "message_id", "ordinal", "data"],
  session_inbox: Object.keys(Sync.OpenCodeInboxRow.fields),
}

// oxlint-disable-next-line ren/no-comments -- Rebuilding a parent on a Durable Object cascades to its children. A chat may have unsaved rows, so keep them in the same database until the migration and repair both commit.
export const beforeMigration = (query: OpenCodeSync.Query) => {
  if (!isTable(query, "session_v2") || isMigrating(query)) return
  for (const name of Object.keys(triggers)) query(`drop trigger if exists ${name}`)
  for (const name of Object.keys(protectedTables))
    if (isTable(query, name)) query(`create table ren_held_${name} as select * from ${name}`)
}

const Columns = Schema.Array(Schema.Struct({ name: Schema.String }))

export const afterMigration = (query: OpenCodeSync.Query) => {
  for (const [name, required] of Object.entries(protectedTables)) {
    const held = `ren_held_${name}`
    if (!isTable(query, held)) continue
    const live = new Set(
      Schema.decodeUnknownSync(Columns)([...query(`pragma table_info(${name})`)]).map((column) => column.name),
    )
    const absent = required.filter((column) => !live.has(column))
    if (absent.length > 0)
      throw new Error(
        `Cannot repair ${name}: missing ${absent.join(", ")}. The backup is intact. Retry with a compatible OpenCode version.`,
      )
    const key =
      name === "session_part"
        ? "live.message_id = saved.message_id and live.ordinal = saved.ordinal"
        : "live.id = saved.id"
    const missing = `from ${held} saved where not exists (select 1 from ${name} live where ${key})`
    if ([...query(`select 1 ${missing} limit 1`)].length > 0) {
      const columns = Schema.decodeUnknownSync(Columns)([...query(`pragma table_info(${held})`)])
        .filter((column) => live.has(column.name))
        .map((column) => `"${column.name.replaceAll('"', '""')}"`)
        .join(", ")
      query(`insert into ${name} (${columns}) select ${columns} ${missing}`)
    }
    query(`drop table ${held}`)
  }
  prepare(query)
}
