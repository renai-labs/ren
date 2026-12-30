export * as WriteLog from "./write-log.js"

import { expect } from "bun:test"
import { Database } from "bun:sqlite"
import { Effect, Equal, Schema } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

interface Write {
  readonly n: number
  readonly tbl: "session_v2" | "session_message" | "session_part" | "event_sequence"
  readonly op: "insert" | "update" | "delete"
  readonly sid: string
  readonly old: Record<string, unknown> | null
  readonly new: Record<string, unknown> | null
}

const decodeRow = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)))

export const folder = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), "opencode-checkpoint-"))),
  (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
)

const columns = (db: Database, table: string) =>
  db
    .query<{ readonly name: string }, []>(`pragma table_info(${table})`)
    .all()
    .map((column) => column.name)

export const record = (db: Database) => {
  const json = (row: "OLD" | "NEW", names: ReadonlyArray<string>) =>
    `json_object(${names.map((name) => `'${name}', ${row}.${name}`).join(", ")})`
  const watched = {
    session_v2: { sid: "id", names: columns(db, "session_v2") },
    session_message: { sid: "session_id", names: ["id", "type", "seq"] },
    session_part: { sid: "session_id", names: ["message_id", "ordinal", "type"] },
    event_sequence: { sid: "aggregate_id", names: ["seq"] },
  }
  db.run(
    "create table spike_log (n integer primary key autoincrement, tbl text, op text, sid text, old text, new text)",
  )
  for (const entry of Object.entries(watched)) {
    const table = entry[0]
    const sid = entry[1].sid
    const names = entry[1].names
    db.run(`create trigger spike_${table}_insert after insert on ${table} begin
      insert into spike_log (tbl, op, sid, old, new) values ('${table}', 'insert', NEW.${sid}, null, ${json("NEW", names)}); end`)
    db.run(`create trigger spike_${table}_update after update on ${table} begin
      insert into spike_log (tbl, op, sid, old, new) values ('${table}', 'update', NEW.${sid}, ${json("OLD", names)}, ${json("NEW", names)}); end`)
    db.run(`create trigger spike_${table}_delete after delete on ${table} begin
      insert into spike_log (tbl, op, sid, old, new) values ('${table}', 'delete', OLD.${sid}, ${json("OLD", names)}, null); end`)
  }
  const read = (after = 0): ReadonlyArray<Write> =>
    db
      .query<
        { n: number; tbl: Write["tbl"]; op: Write["op"]; sid: string; old: string | null; new: string | null },
        [number]
      >("select * from spike_log where n > ? order by n")
      .all(after)
      .map((row) => ({
        n: row.n,
        tbl: row.tbl,
        op: row.op,
        sid: row.sid,
        old: row.old === null ? null : decodeRow(row.old),
        new: row.new === null ? null : decodeRow(row.new),
      }))
  return { read, mark: () => read().at(-1)?.n ?? 0 }
}

const changed = (write: Write) =>
  write.op === "update"
    ? Object.keys(write.new ?? {}).filter((key) => !Equal.equals(write.old?.[key], write.new?.[key]))
    : [write.op]

// oxlint-disable-next-line ren/no-comments -- The log has no transaction boundaries. OpenCode commits a durable event as its projector writes followed by the event_sequence write of the same session (bus.ts commitDurableEvent), so a run of writes of one session that ends with its event_sequence write is covered by E. A run that another session's write or the end of the log ends is not.
const analyze = (log: ReadonlyArray<Write>) => {
  const uncovered: Array<Write> = []
  const regressions: Array<Write> = []
  const run: { sid: string | null; writes: Array<Write> } = { sid: null, writes: [] }
  const flush = () => {
    uncovered.push(...run.writes)
    run.sid = null
    run.writes = []
  }
  for (const write of log) {
    if (write.tbl === "event_sequence") {
      if (write.op === "update" && Number(write.new?.seq) < Number(write.old?.seq)) regressions.push(write)
      if (run.sid === write.sid) {
        run.sid = null
        run.writes = []
      } else flush()
      continue
    }
    if (run.sid !== null && run.sid !== write.sid) flush()
    run.sid = write.sid
    run.writes.push(write)
  }
  flush()
  return {
    messages: uncovered.filter((write) => write.tbl === "session_message" || write.tbl === "session_part"),
    sessions: uncovered
      .filter((write) => write.tbl === "session_v2")
      .map((write) => ({ op: write.op, columns: changed(write) })),
    regressions,
  }
}

const allowed = new Set(["time_suspended", "resume_attempts", "doorbell"])

export const expectCovered = (log: ReadonlyArray<Write>) => {
  const result = analyze(log)
  const suspensions = log
    .filter((write) => write.tbl === "session_v2" && changed(write).includes("time_suspended"))
    .map(changed)
  expect(result.messages).toEqual([])
  expect(result.regressions).toEqual([])
  expect(result.sessions.filter((write) => write.columns.some((column) => !allowed.has(column)))).toEqual([])
  expect(suspensions.filter((columns) => columns.some((column) => !allowed.has(column)))).toEqual([])
}
