import { Sync } from "@ren/schema/sync"
import { Effect, Exit, Result, Schedule, Schema } from "effect"
import { Harness } from "../../src/harness/harness.js"
import { BrainObject } from "../../src/durable-object/brain-object.js"
import worker from "../../src/durable-object/worker.js"
import { OpenCodeRows } from "@ren/opencode-transcript/opencode-rows"
import { LossyMigration } from "./lossy-migration.js"
import { OpenCodeSnapshot } from "./opencode-snapshot.js"

const tables = ["event_sequence", "session_message", "session_v2"]

const Names = Schema.Array(Schema.Struct({ name: Schema.String }))

const Seqs = Schema.Array(Schema.Struct({ seq: Schema.Int }))

const Ids = Schema.Array(Schema.Struct({ id: Schema.String }))

const Size = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  seq: Schema.Int,
  bytes: Schema.Int,
})

const SessionState = Schema.Struct({
  time_suspended: Schema.NullOr(Schema.Int),
  idle_outcome: Schema.NullOr(Schema.String),
})

const step = <A>(evaluate: () => A) =>
  Result.match(Result.try({ try: evaluate, catch: String }), {
    onFailure: (error) => ({ error }),
    onSuccess: (value) => ({ value }),
  })

const checkpoint = (sql: SqlStorage, sessionId: string) => ({
  e:
    Schema.decodeUnknownSync(Seqs)([
      ...sql.exec("select seq from event_sequence where aggregate_id = ?", sessionId),
    ]).at(0)?.seq ?? null,
  l: Schema.decodeUnknownSync(Ids)([
    ...sql.exec("select id from session_message where session_id = ? order by seq, id", sessionId),
  ]).map((row) => row.id),
})

const decode = (sql: SqlStorage, sessionId: string) => {
  const info = OpenCodeRows.session(sql.exec("select * from session_v2 where id = ?", sessionId).one())
  const rows = Schema.decodeUnknownSync(Schema.Array(Sync.OpenCodeMessageRow))([
    ...sql.exec(
      "select id, session_id, type, seq, data from session_message where session_id = ? order by seq, id",
      sessionId,
    ),
  ])
  return {
    session: { id: info.id, directory: info.location.directory, model: info.model?.id ?? null },
    messages: rows.map((row) => {
      const exit = OpenCodeRows.message(row)
      return {
        id: row.id,
        type: Exit.isSuccess(exit) ? exit.value.type : null,
        error: Exit.isFailure(exit) ? String(exit.cause) : null,
      }
    }),
  }
}

const read = (sql: SqlStorage, sessionId: string) => {
  const found = step(() =>
    Schema.decodeUnknownSync(Names)([
      ...sql.exec("select name from sqlite_master where type = 'table' and name in (?, ?, ?) order by name", ...tables),
    ]).map((row) => row.name),
  )
  if (!("value" in found) || found.value.length < tables.length) return { tables: found }
  return {
    tables: found,
    checkpoint: step(() => checkpoint(sql, sessionId)),
    decoded: step(() => decode(sql, sessionId)),
  }
}

const sizes = (sql: SqlStorage, sessionId: string) => ({
  session: Schema.decodeUnknownSync(SessionState)(
    sql.exec("select time_suspended, idle_outcome from session_v2 where id = ?", sessionId).one(),
  ),
  messages: Schema.decodeUnknownSync(Schema.Array(Size))([
    ...sql.exec(
      "select m.id, m.type, m.seq, max(length(cast(m.data as blob)), coalesce((select max(length(cast(p.data as blob))) from session_part p where p.message_id = m.id), 0)) as bytes from session_message m where m.session_id = ? order by m.seq, m.id",
      sessionId,
    ),
  ]),
})

const Parts = Schema.Array(Schema.Struct({ data: Schema.String }))

const rows = (sql: SqlStorage) => {
  const hasParts = [...sql.exec("select 1 from sqlite_master where name = 'session_part'")].length > 0
  const parts = (id: string) =>
    hasParts ? [...sql.exec("select data from session_part where message_id = ? order by ordinal", id)] : []
  return {
    sessions: [...sql.exec(`select ${Object.keys(Sync.OpenCodeSessionRow.fields).join(", ")} from session_v2`)],
    messages: Schema.decodeUnknownSync(Schema.Array(Sync.OpenCodeMessageRow))([
      ...sql.exec(`select ${Object.keys(Sync.OpenCodeMessageRow.fields).join(", ")} from session_message`),
    ]).map((row) =>
      Effect.runSync(
        OpenCodeRows.withParts(
          row,
          Schema.decodeUnknownSync(Parts)(parts(row.id)).map((part) => part.data),
        ),
      ),
    ),
  }
}

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`

const seed = async (storage: DurableObjectStorage, snapshot: typeof OpenCodeSnapshot.Snapshot.Type) => {
  storage.transactionSync(() => {
    storage.sql.exec("pragma defer_foreign_keys = on")
    for (const table of snapshot.tables) storage.sql.exec(table.sql)
    for (const table of snapshot.tables)
      for (const row of table.rows) {
        const columns = Object.keys(row)
        storage.sql.exec(
          `insert into ${quoted(table.name)} (${columns.map(quoted).join(", ")}) values (${columns.map(() => "?").join(", ")})`,
          ...Object.values(row),
        )
      }
    for (const sql of snapshot.indexes) storage.sql.exec(sql)
  })
  await storage.put("ren:harness-version", snapshot.version)
}

class SyncStorageObject extends BrainObject {
  readonly alarmReads: Array<ReturnType<typeof read> & { readonly isOpen: boolean }> = []
  watched = ""

  override async fetch(request: Request) {
    const url = new URL(request.url)
    this.watched = url.searchParams.get("session") ?? this.watched
    const sessionId = this.watched
    if (url.pathname === "/test/seed-database") {
      await seed(this.ctx.storage, Schema.decodeUnknownSync(OpenCodeSnapshot.Snapshot)(await request.json()))
      return new Response(null, { status: 204 })
    }
    if (url.pathname === "/test/older-harness") {
      for (const statement of [
        'create table if not exists linked_ref (session_id text references "linked session"(id) on delete cascade, hash text references linked_blob(hash) on delete cascade)',
        "create table if not exists linked_blob (hash text primary key)",
        'create table if not exists "linked session" (id text primary key)',
        "insert or ignore into linked_blob values ('blob')",
        "insert or ignore into \"linked session\" values ('session')",
        "insert into linked_ref values ('session', 'blob')",
      ])
        this.ctx.storage.sql.exec(statement)
      await Promise.all(
        [...url.searchParams]
          .filter((entry) => entry[0].startsWith("ren:"))
          .map((entry) => this.ctx.storage.put(entry[0], entry[1])),
      )
      await (
        await this.brain
      ).runtime.runPromise(
        Effect.flatMap(Harness.Service, (harness) =>
          harness.close.pipe(
            Effect.andThen(harness.state),
            Effect.repeat({ until: (state) => !state.isOpen, schedule: Schedule.spaced("20 millis") }),
          ),
        ),
      )
      const isKept = await (
        await this.brain
      ).runtime.runPromise(
        Effect.scoped(Effect.flatMap(Harness.Service, (harness) => harness.get)).pipe(
          Effect.andThen(
            Effect.sync(
              () => [...this.ctx.storage.sql.exec("select id from session_v2 where id = ?", sessionId)].length > 0,
            ),
          ),
        ),
      )
      return Response.json({ isKept })
    }
    if (url.pathname === "/test/migrate")
      return Response.json(
        await (
          await this.brain
        ).runtime.runPromise(LossyMigration.run(this.ctx.storage, String(url.searchParams.get("table")))),
      )
    if (url.pathname === "/test/watch") return new Response(null, { status: 204 })
    if (url.pathname === "/test/read") return Response.json(read(this.ctx.storage.sql, sessionId))
    if (url.pathname === "/test/sizes") return Response.json(sizes(this.ctx.storage.sql, sessionId))
    if (url.pathname === "/test/rows") return Response.json(rows(this.ctx.storage.sql))
    if (url.pathname === "/test/alarm-reads") return Response.json(this.alarmReads)
    if (url.pathname === "/test/alarm") {
      await this.ctx.storage.setAlarm(Date.now())
      return new Response(null, { status: 204 })
    }
    return super.fetch(request)
  }

  override async alarm() {
    const state = await (
      await this.brain
    ).runtime.runPromise(
      Effect.gen(function* () {
        const harness = yield* Harness.Service
        return yield* harness.state
      }),
    )
    this.alarmReads.push({ isOpen: state.isOpen, ...read(this.ctx.storage.sql, this.watched) })
    return super.alarm()
  }
}

export { SyncStorageObject as BrainObject }

// oxlint-disable-next-line import/no-default-export -- Wrangler loads the worker's default export
export default worker
