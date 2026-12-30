export * as OpenCodeStore from "./opencode-store.js"

import type { Sync } from "@ren/schema/sync"
import { Database } from "@ren/db/database"
import type { Brain } from "@ren/schema/brain"
import type { Session } from "@ren/schema/session"
import { SessionModel } from "@ren/schema/session/model"
import { and, asc, desc, eq, getColumns, ilike, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm"
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core"
import { Effect, Option, Record, Schema, Struct } from "effect"
import { StoredJson } from "./stored-json.js"

export interface Cursor {
  readonly seq: number
  readonly id: string
}

const excluded = <T extends PgTable>(table: T) =>
  Record.map(getColumns(table), (column) => sql`excluded.${sql.identifier(column.name)}`)

// oxlint-disable-next-line ren/no-comments -- The harness's state of each chat that has synced. Only this module names OpenCode's tables: a reader joins `chat` to `agent_session` with `join` and reads `state`, or calls a function below.
export const chat = Database.Schema.opencode_session

export const join = eq(chat.session_id, Database.Schema.agent_session.id)

export const state = {
  synced: chat.session_id,
  title: chat.title,
  timeSuspended: chat.time_suspended,
  outcome: chat.idle_outcome,
  timeIdle: chat.time_idle,
  updatedAt: chat.time_updated,
}

// oxlint-disable-next-line ren/no-comments -- The JSON escapes of a zero byte and of half an emoji, which Postgres refuses in jsonb. An even number of backslashes before one is text, so `\\u0000` stays.
const refusedEscape = String.raw`(?<!\\)((?:\\\\)*)\\u(?:0000|d[89a-f][0-9a-f]{2})`

const text = Database.Schema.opencode_message.data

// oxlint-disable-next-line ren/no-comments -- Each refused character is read as U+FFFD. Without this, one such message fails every query that reads it. Only a message with such an escape pays for the replacement.
const data = sql`(case when strpos(${text}, ${String.raw`\u0000`}) > 0 or strpos(${text}, ${String.raw`\ud`}) > 0
  then regexp_replace(${text}, ${refusedEscape}, ${String.raw`\1\\ufffd`}, 'g') else ${text} end)::jsonb`

const filesResetSource = "ren.files-reset"

// oxlint-disable-next-line ren/no-comments -- A save reads this for every synthetic message of a chat, so `case` parses only a message that names the source somewhere.
const isFilesReset = (column: AnyPgColumn) =>
  sql<boolean>`case when ${column} like ${`%"${filesResetSource}"%`} then coalesce(${StoredJson.jsonb(column)} -> 'metadata' ->> 'source' = ${filesResetSource}, false) else false end`

export const message = {
  text: sql<string | null>`(case ${Database.Schema.opencode_message.type}
    when 'user' then ${data} ->> 'text'
    when 'assistant' then jsonb_path_query_array(${data}, '$.content[*] ? (@.type == "text").text')::text
  end)`,
  isFromChannel: sql<boolean>`(${data} -> 'metadata' -> 'channel') is not null`,
  isFilesReset: isFilesReset(Database.Schema.opencode_message.data),
  createdAt: sql<
    string | null
  >`(${StoredJson.jsonb(Database.Schema.opencode_message.data)} -> 'time' ->> 'created')::bigint`,
}

export const inboxIsFilesReset = isFilesReset(Database.Schema.opencode_inbox.payload)

export const search = (text: string | undefined) =>
  Database.search(text, (pattern) => [
    ilike(Database.Schema.opencode_session.title, pattern),
    sql`exists (
      select 1 from ${Database.Schema.opencode_message}
      where ${Database.Schema.opencode_message.session_id} = ${Database.Schema.agent_session.id}
        and ${Database.Schema.opencode_message.removed_at} is null
        and ${message.text} ilike ${pattern}
    )`,
  ])

export const writeMessages = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  rows: ReadonlyArray<Sync.OpenCodeMessageRow>,
) {
  if (rows.length === 0) return
  yield* transaction
    .insert(Database.Schema.opencode_message)
    .values([...rows])
    .onConflictDoUpdate({
      target: [Database.Schema.opencode_message.session_id, Database.Schema.opencode_message.id],
      set: excluded(Database.Schema.opencode_message),
    })
})

export const writeSession = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  row: Sync.OpenCodeSessionRow,
) {
  yield* transaction
    .insert(Database.Schema.opencode_session)
    .values({ ...Struct.omit(row, ["id", "parent_id"]), session_id: row.id })
    .onConflictDoUpdate({
      target: Database.Schema.opencode_session.session_id,
      set: excluded(Database.Schema.opencode_session),
    })
})

export const keepMessages = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  sessionId: Session.ID,
  ids: ReadonlyArray<string>,
) {
  yield* transaction
    .update(Database.Schema.opencode_message)
    .set({ removed_at: sql`now()` })
    .where(
      and(
        eq(Database.Schema.opencode_message.session_id, sessionId),
        isNull(Database.Schema.opencode_message.removed_at),
        ids.length > 0 ? sql`${Database.Schema.opencode_message.id} <> all(${sql.param(ids)}::text[])` : undefined,
      ),
    )
})

// oxlint-disable-next-line ren/no-comments -- The brain notes a chat whose workspace files were lost with a synthetic message; Ren keeps its time for the app's notice.
export const filesResetAt = Effect.fnUntraced(function* (transaction: Database.Transaction, sessionId: Session.ID) {
  const delivered = yield* transaction
    .select({
      at: sql<string | null>`max(${message.createdAt})`,
    })
    .from(Database.Schema.opencode_message)
    .where(
      and(
        eq(Database.Schema.opencode_message.session_id, sessionId),
        eq(Database.Schema.opencode_message.type, "synthetic"),
        isNull(Database.Schema.opencode_message.removed_at),
        message.isFilesReset,
      ),
    )
  const waiting = yield* transaction
    .select({ at: sql<string | null>`max(${Database.Schema.opencode_inbox.time_created})` })
    .from(Database.Schema.opencode_inbox)
    .where(
      and(
        eq(Database.Schema.opencode_inbox.session_id, sessionId),
        eq(Database.Schema.opencode_inbox.type, "synthetic"),
        inboxIsFilesReset,
      ),
    )
  const times = [delivered.at(0)?.at, waiting.at(0)?.at].flatMap((at) => (at ? [Number(at)] : []))
  return times.length === 0 ? Option.none<Date>() : Option.some(new Date(Math.max(...times)))
})

export const keepInbox = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  sessionId: Session.ID,
  rows: ReadonlyArray<Sync.OpenCodeInboxRow>,
) {
  yield* transaction
    .delete(Database.Schema.opencode_inbox)
    .where(eq(Database.Schema.opencode_inbox.session_id, sessionId))
  if (rows.length > 0) yield* transaction.insert(Database.Schema.opencode_inbox).values([...rows])
})

// oxlint-disable-next-line ren/no-comments -- A chat is busy while its harness session is suspended mid-turn.
export const isBusy = (sessionId: AnyPgColumn) =>
  sql<boolean>`exists (select 1 from ${chat} where ${chat.session_id} = ${sessionId} and ${chat.time_suspended} is not null)`

// oxlint-disable-next-line ren/no-comments -- Ends the busy turns of a brain's chats with an outcome, as when its machine is replaced; returns their ids.
export const endBusyTurns = (
  transaction: Database.Transaction,
  brainId: Brain.ID,
  at: Date,
  outcome: "interrupted" | "failed",
) =>
  transaction
    .update(Database.Schema.opencode_session)
    .set({ time_suspended: null, idle_outcome: outcome, time_idle: at.getTime() })
    .where(
      and(
        inArray(
          Database.Schema.opencode_session.session_id,
          transaction
            .select({ id: Database.Schema.agent_session.id })
            .from(Database.Schema.agent_session)
            .where(eq(Database.Schema.agent_session.brain_id, brainId)),
        ),
        isNotNull(Database.Schema.opencode_session.time_suspended),
      ),
    )
    .returning({ id: Database.Schema.opencode_session.session_id })

// oxlint-disable-next-line ren/no-comments -- A chat's newest message of a type that is not removed: its id and whether a channel sent it.
export const latestMessage = (db: Database.Interface["db"], sessionId: Session.ID, type: "user" | "assistant") =>
  db
    .select({
      id: Database.Schema.opencode_message.id,
      fromChannel: message.isFromChannel,
    })
    .from(Database.Schema.opencode_message)
    .where(
      and(
        eq(Database.Schema.opencode_message.session_id, sessionId),
        eq(Database.Schema.opencode_message.type, type),
        isNull(Database.Schema.opencode_message.removed_at),
      ),
    )
    .orderBy(desc(Database.Schema.opencode_message.seq), desc(Database.Schema.opencode_message.id))
    .limit(1)
    .pipe(
      Effect.orDie,
      Effect.map((rows) => Option.fromNullishOr(rows.at(0))),
    )

export const latestReply = (db: Database.Interface["db"], sessionId: Session.ID) =>
  db
    .select({
      harness: Database.Schema.agent_session.harness,
      harnessVersion: Database.Schema.agent_session.harness_version,
      row: Struct.omit(getColumns(Database.Schema.opencode_message), ["removed_at"]),
    })
    .from(Database.Schema.opencode_message)
    .innerJoin(
      Database.Schema.agent_session,
      eq(Database.Schema.agent_session.id, Database.Schema.opencode_message.session_id),
    )
    .where(
      and(
        eq(Database.Schema.opencode_message.session_id, sessionId),
        eq(Database.Schema.opencode_message.type, "assistant"),
        isNull(Database.Schema.opencode_message.removed_at),
      ),
    )
    .orderBy(desc(Database.Schema.opencode_message.seq), desc(Database.Schema.opencode_message.id))
    .limit(1)
    .pipe(
      Effect.orDie,
      Effect.map((rows) => Option.fromNullishOr(rows.at(0))),
    )

const decodeChatModel = Schema.decodeUnknownOption(Schema.fromJsonString(SessionModel.Ref))

export const chatModel = (db: Database.Interface["db"], sessionId: Session.ID) =>
  db
    .select({ model: chat.model })
    .from(chat)
    .where(eq(chat.session_id, sessionId))
    .pipe(
      Effect.orDie,
      Effect.map((rows) => Option.flatMap(Option.fromNullishOr(rows.at(0)?.model), decodeChatModel)),
    )

// oxlint-disable-next-line ren/no-comments -- Deletes the messages removed before the cutoff (retention).
export const purgeRemoved = (db: Database.Interface["db"], cutoff: Date) =>
  db
    .delete(Database.Schema.opencode_message)
    .where(
      and(
        isNotNull(Database.Schema.opencode_message.removed_at),
        lt(Database.Schema.opencode_message.removed_at, cutoff),
      ),
    )
    .pipe(Effect.orDie)

export const inbox = (transaction: Database.Transaction, ids: ReadonlyArray<Session.ID>) =>
  transaction
    .select()
    .from(Database.Schema.opencode_inbox)
    .where(inArray(Database.Schema.opencode_inbox.session_id, [...ids]))
    .orderBy(asc(Database.Schema.opencode_inbox.enqueued_seq))

export const sessions = (transaction: Database.Transaction, ids: ReadonlyArray<Session.ID>) =>
  transaction
    .select({ opencode: Database.Schema.opencode_session, parentId: Database.Schema.agent_session.parent_id })
    .from(Database.Schema.opencode_session)
    .innerJoin(Database.Schema.agent_session, join)
    .where(inArray(Database.Schema.opencode_session.session_id, [...ids]))
    .orderBy(asc(Database.Schema.agent_session.created_at), asc(Database.Schema.agent_session.id))
    .pipe(
      Effect.map((rows) =>
        rows.map((row): Sync.OpenCodeSessionRow => ({
          ...Struct.omit(row.opencode, ["session_id"]),
          id: row.opencode.session_id,
          parent_id: row.parentId,
        })),
      ),
    )

const before = (cursor: Cursor) =>
  sql`(${Database.Schema.opencode_message.seq}, ${Database.Schema.opencode_message.id}) < (${cursor.seq}, ${cursor.id})`

export const history = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  sessionId: Session.ID,
  input: { readonly before?: Cursor | undefined; readonly revertMessageId: string | null; readonly limit: number },
) {
  const revert = input.revertMessageId
    ? (yield* transaction
        .select({ seq: Database.Schema.opencode_message.seq, id: Database.Schema.opencode_message.id })
        .from(Database.Schema.opencode_message)
        .where(
          and(
            eq(Database.Schema.opencode_message.session_id, sessionId),
            eq(Database.Schema.opencode_message.id, input.revertMessageId),
          ),
        )).at(0)
    : undefined
  return yield* transaction
    .select({
      seq: Database.Schema.opencode_message.seq,
      id: Database.Schema.opencode_message.id,
      bytes: sql<number>`octet_length(${Database.Schema.opencode_message.data})::int`,
    })
    .from(Database.Schema.opencode_message)
    .where(
      and(
        eq(Database.Schema.opencode_message.session_id, sessionId),
        isNull(Database.Schema.opencode_message.removed_at),
        input.before && before(input.before),
        revert && before(revert),
      ),
    )
    .orderBy(desc(Database.Schema.opencode_message.seq), desc(Database.Schema.opencode_message.id))
    .limit(input.limit)
})

export const messagesOf = (transaction: Database.Transaction, sessionId: Session.ID, ids: ReadonlyArray<string>) =>
  transaction
    .select(Struct.omit(getColumns(Database.Schema.opencode_message), ["removed_at"]))
    .from(Database.Schema.opencode_message)
    .where(
      and(
        eq(Database.Schema.opencode_message.session_id, sessionId),
        inArray(Database.Schema.opencode_message.id, [...ids]),
      ),
    )
    .orderBy(desc(Database.Schema.opencode_message.seq), desc(Database.Schema.opencode_message.id))

// oxlint-disable-next-line ren/no-comments -- A restore page stops at limit rows or at maxBytes of row data, whichever comes first, and always has at least one row.
export const messages = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  sessionId: Session.ID,
  input: { readonly after: Cursor | undefined; readonly limit: number; readonly maxBytes: number },
) {
  const table = Database.Schema.opencode_message
  const order = sql`order by ${table.seq}, ${table.id}`
  const ranked = transaction
    .select({
      id: table.id,
      session_id: table.session_id,
      type: table.type,
      seq: table.seq,
      data: table.data,
      running: sql<string>`sum(octet_length(${table.data})) over (${order})`.as("running"),
      position: sql<number>`row_number() over (${order})`.as("position"),
      remaining: sql<number>`(count(*) over ())::int`.as("remaining"),
    })
    .from(table)
    .where(
      and(
        eq(table.session_id, sessionId),
        isNull(table.removed_at),
        input.after && sql`(${table.seq}, ${table.id}) > (${input.after.seq}, ${input.after.id})`,
      ),
    )
    .as("ranked")
  const rows = yield* transaction
    .select({
      id: ranked.id,
      session_id: ranked.session_id,
      type: ranked.type,
      seq: ranked.seq,
      data: ranked.data,
      remaining: ranked.remaining,
    })
    .from(ranked)
    .where(or(eq(ranked.position, 1), sql`${ranked.running} <= ${input.maxBytes}`))
    .orderBy(asc(ranked.position))
    .limit(input.limit)
  return {
    rows: rows.map((row) => Struct.omit(row, ["remaining"])),
    hasMore: (rows.at(0)?.remaining ?? 0) > rows.length,
  }
})
