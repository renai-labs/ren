export * as OpenCodeSync from "./opencode-sync.js"

import { OpenCodeChanges } from "./changes.js"
import { OpenCodeRows } from "./opencode-rows.js"
import { LastWriter } from "./last-writer.js"
import { Session } from "@ren/schema/session"
import { Sync } from "@ren/schema/sync"
import { Observability } from "@ren/schema/observability"
import {
  Clock,
  Duration,
  Effect,
  Metric,
  Option,
  Predicate,
  RcMap,
  Record,
  Schedule,
  Schema,
  Semaphore,
  Struct,
  TxReentrantLock,
} from "effect"

export type Binding = string | number | null

export type Query = (sql: string, ...bindings: ReadonlyArray<Binding>) => Iterable<unknown>

export interface Reader {
  readonly read: <A>(read: (query: Query) => A) => A
}

export interface Store extends Reader {
  readonly write: <A>(write: (query: Query) => A) => A
}

// oxlint-disable-next-line ren/no-comments -- A set of chats that the brain keeps on its disk.
export interface Chats {
  readonly current: Effect.Effect<ReadonlySet<Session.ID>>
  readonly change: (change: {
    readonly add?: ReadonlyArray<Session.ID>
    readonly remove?: ReadonlyArray<Session.ID>
  }) => Effect.Effect<void>
}

export class Refused extends Schema.TaggedError<Refused>()("OpenCodeSync.Refused", { message: Schema.String }) {}

export class RemoteError extends Schema.TaggedError<RemoteError>()("OpenCodeSync.RemoteError", {
  message: Schema.String,
  // oxlint-disable-next-line ren/no-comments -- Ren answered, and this brain cannot read the answer: an older brain and a newer Ren. Asking again gives the same answer.
  isIncompatible: Schema.optionalKey(Schema.Boolean),
}) {}

export interface Upload {
  readonly id: Session.ID
  readonly upload: number
}

export interface Page {
  readonly messages: ReadonlyArray<Sync.OpenCodeMessageRow>
  readonly next: Sync.Cursor | null
}

export interface Remote {
  readonly checkpoints: Effect.Effect<ReadonlyArray<Sync.Checkpoint>, RemoteError>
  readonly startUpload: (
    id: Session.ID,
    parentId: Session.ID | null,
    base?: Sync.Base,
  ) => Effect.Effect<number, Refused | RemoteError>
  readonly uploadMessages: (
    upload: Upload,
    messages: ReadonlyArray<Sync.OpenCodeMessageRow>,
  ) => Effect.Effect<void, RemoteError>
  readonly commit: (
    upload: Upload,
    input: {
      readonly session: Sync.OpenCodeSessionRow
      readonly seq: number
      readonly ids?: ReadonlyArray<string>
      readonly deletedIds?: ReadonlyArray<string>
      readonly inbox: ReadonlyArray<Sync.OpenCodeInboxRow>
      readonly revertMessageId: string | null
      readonly revert?: Sync.StagedRevert
      readonly harnessVersion: string
      readonly isAnnounced?: boolean
    },
  ) => Effect.Effect<void, RemoteError>
  readonly restore: (sessionId: Session.ID) => Effect.Effect<ReadonlyArray<Sync.RestoredChat>, RemoteError>
  readonly messages: (id: Session.ID, after: Sync.Cursor | null, limit: number) => Effect.Effect<Page, RemoteError>
}

export interface Options {
  readonly remote: Remote
  readonly store: Store
  readonly version: string
  readonly generation: number
  // oxlint-disable-next-line ren/no-comments -- The host can give a brain only one disk in its life, as for a Durable Object.
  readonly hasOneDisk?: boolean
  readonly restoring: Chats
  readonly notWhole: Chats
}

export class SyncError extends Schema.TaggedError<SyncError>()("OpenCodeSync.SyncError", {
  reason: Schema.Literals(["incompatible", "read", "unavailable"]),
  message: Schema.String,
}) {}

export interface Step {
  readonly drained: boolean
  readonly failed?: boolean
  readonly isRestoring?: boolean
  readonly throttledUntil?: number
}

// oxlint-disable-next-line ren/no-comments -- A top chat of this disk, with the start of its turn when that did not end.
const Turn = Schema.Struct({ id: Session.ID, claimed: Schema.NullOr(Schema.Int) })

export interface Turn extends Schema.Schema.Type<typeof Turn> {}

interface StepOptions {
  readonly deadline?: number
  readonly sessionId?: Session.ID
}

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- Ends before a chat on this disk runs, changes or saves. It asks Ren only on a disk of another generation, or of none.
  readonly check: Effect.Effect<void, SyncError>
  readonly hasAside: Effect.Effect<boolean, SyncError>
  readonly step: (options?: StepOptions) => Effect.Effect<Step, SyncError>
  // oxlint-disable-next-line ren/no-comments -- Whether Ren has the end of the last turn that ended on this disk. An earlier save also holds the chat as idle, so only the event number tells. A step can end for another reason than this chat, such as a subagent.
  readonly isTurnSaved: (sessionId: Session.ID) => Effect.Effect<boolean, SyncError>
  readonly turns: Effect.Effect<ReadonlyArray<Turn>, SyncError>
  readonly restore: <E, R>(input: Restore<E, R>) => Effect.Effect<void, SyncError | E, R>
  readonly beforeMigration: Effect.Effect<void, SyncError>
  readonly afterMigration: Effect.Effect<void, SyncError>
}

export interface Restore<E = never, R = never> {
  readonly sessionId: Session.ID
  // oxlint-disable-next-line ren/no-comments -- A read gets what the disk has, also while Ren cannot say whether the disk is old.
  readonly isReading?: boolean
  readonly exists: (id: Session.ID) => Effect.Effect<boolean, E, R>
  readonly start: (input: Session.StartInput & { readonly directory?: string }) => Effect.Effect<unknown, E, R>
  readonly import: (data: {
    readonly chat: Sync.RestoredChat
    readonly session: Sync.OpenCodeSessionRow
    readonly messages: ReadonlyArray<Sync.OpenCodeMessageRow>
  }) => Effect.Effect<unknown, E, R>
}

export const busyInterval = Duration.minutes(5)

export const oversizedRows = Metric.counter("opencode_sync_oversized_rows", {
  description: "Message rows larger than the SyncApi body limit, which a sync pass sent as a stand-in.",
  incremental: true,
})

// oxlint-disable-next-line ren/no-comments -- A step sends no further batch after this time, so a large save ends as many short steps and not as one that runs into the limit.
const sendWithin = Duration.seconds(30)

const treesAtOnce = 4

const batchRows = 500

const batchBytes = 1024 * 1024

const envelopeBytes = JSON.stringify({ messages: [] }).length

const sessionColumns = Object.keys(Sync.OpenCodeSessionRow.fields)

const messageColumns = Object.keys(Sync.OpenCodeMessageRow.fields)

const tables = [
  { name: "session_v2", columns: sessionColumns },
  { name: "session_message", columns: messageColumns },
  { name: "session_part", columns: ["message_id", "ordinal", "data"] },
  { name: "event_sequence", columns: ["aggregate_id", "seq"] },
]

const Local = Schema.Struct({
  id: Session.ID,
  parent_id: Schema.NullOr(Session.ID),
  time_suspended: Schema.NullOr(Schema.Int),
  seq: Schema.Int,
  asked_seq: Schema.Int,
  has_changes: Schema.Int,
  is_whole: Schema.Int,
  needs_full_list: Schema.Int,
})

type Local = typeof Local.Type

const Held = Schema.Struct({
  id: Session.ID,
  parent_id: Schema.NullOr(Session.ID),
  seq: Schema.Int,
  upload: Schema.NullOr(Schema.Int),
  has_receipt: Schema.Int,
  saved_seq: Schema.NullOr(Schema.Int),
  has_changes: Schema.Int,
})

const Tables = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    columns: Schema.Array(Schema.String),
    present: Schema.Array(Schema.Struct({ name: Schema.String })),
  }),
)

const Snapshot = Schema.Struct({
  seq: Schema.Array(Schema.Struct({ seq: Schema.Int })),
  ids: Schema.Array(Schema.Struct({ id: Schema.String })),
  inbox: Schema.Array(Sync.OpenCodeInboxRow),
  session: Schema.Array(Sync.OpenCodeSessionRow),
  revert: Schema.Array(Schema.Struct({ revert: Schema.NullOr(Schema.String) })),
  changed: Schema.Array(Schema.Struct({ id: Schema.String, position: Schema.Int })),
  whole: Schema.Array(Schema.Struct({ needs_full_list: Schema.Int })),
})

const rootIn = (parents: ReadonlyMap<Session.ID, Session.ID | null>, id: Session.ID): Session.ID => {
  const parent = parents.get(id)
  return parent && parents.has(parent) ? rootIn(parents, parent) : id
}

const Revert = Schema.fromJsonString(
  Schema.Struct({
    messageID: Schema.String,
    snapshot: Schema.optional(Schema.String),
    files: Schema.optional(Schema.Array(Schema.Struct({ file: Schema.String, patch: Schema.String }))),
  }),
)

const revertOf = (row: { readonly revert: string | null } | undefined) =>
  Option.match(Schema.decodeUnknownOption(Revert)(row?.revert), {
    onNone: () => ({ revertMessageId: null }),
    onSome: (revert) => ({
      revertMessageId: revert.messageID,
      revert: {
        snapshot: revert.snapshot ?? null,
        files: (revert.files ?? []).map((diff) => ({ file: diff.file, isKept: diff.patch === "" })),
      },
    }),
  })

const Ids = Schema.Array(Schema.Struct({ id: Schema.String }))

const StoredMessage = Schema.Struct({
  rows: Schema.Array(Sync.OpenCodeMessageRow),
  parts: Schema.Array(Schema.Struct({ data: Schema.String })),
})

const inboxColumns = Object.keys(Sync.OpenCodeInboxRow.fields)

const encoder = new TextEncoder()

const withoutNul = (row: unknown) =>
  Predicate.isObject(row)
    ? Record.map(row, (value) => (typeof value === "string" ? value.replaceAll("\u0000", "\uFFFD") : value))
    : row

export const make = Effect.fn("OpenCodeSync.make")(function* (options: Options) {
  const remote = options.remote
  const migration = yield* TxReentrantLock.make()
  const saving = yield* RcMap.make({ lookup: (_id: Session.ID) => Semaphore.make(1) })
  const loading = yield* RcMap.make({ lookup: (_id: Session.ID) => Semaphore.make(1) })
  const alone = <A, E, R>(locks: typeof loading, chat: Session.ID, effect: Effect.Effect<A, E, R>) =>
    Effect.scoped(Effect.flatMap(RcMap.get(locks, chat), (lock) => lock.withPermit(effect)))
  const refused = new Set<Session.ID>()
  const checking = yield* Semaphore.make(1)
  const disk = { isChecked: false }
  const lastPass = new Map<Session.ID, number>()
  const lastUpload = new Map<Session.ID, number>()

  const read = <A>(evaluate: (query: Query) => A) =>
    Effect.try({
      try: () => options.store.read(evaluate),
      catch: (cause) => new SyncError({ reason: "read", message: `The host database read failed: ${String(cause)}` }),
    })

  // oxlint-disable-next-line ren/no-comments -- OpenCode holds the write lock for the length of a transaction, so a write that finds it locked tries again.
  const write = <A>(evaluate: (query: Query) => A) =>
    Effect.try({
      try: () => options.store.write(evaluate),
      catch: (cause) => new SyncError({ reason: "read", message: `The host database write failed: ${String(cause)}` }),
    }).pipe(
      Effect.retry({
        times: 100,
        while: (error) => error.message.includes("database is locked"),
        schedule: Schedule.spaced("20 millis"),
      }),
    )

  const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, value: unknown) =>
    Schema.decodeUnknownEffect(schema)(value).pipe(
      Effect.mapError(
        (error) => new SyncError({ reason: "read", message: `A host database row is invalid: ${error.message}` }),
      ),
    )

  const start = (session: Local, base: Sync.Base, ren: { readonly known: boolean }) =>
    remote.startUpload(session.id, session.parent_id, base).pipe(
      Effect.map(Option.some),
      Effect.catchTag("OpenCodeSync.Refused", (error) => {
        if (session.parent_id || ren.known) return Effect.fail(error)
        refused.add(session.id)
        return Effect.logWarning(
          `Ren refused the unknown root session ${session.id}. It does not sync in this process.`,
        ).pipe(Effect.as(Option.none()))
      }),
    )

  // oxlint-disable-next-line ren/no-comments -- A batch that Ren has leaves the changes at once, so a save that is cut off goes on where it stopped. A change after `last` can be newer than the batch and stays.
  const upload = Effect.fnUntraced(function* (
    params: Upload,
    ids: ReadonlyArray<{ readonly id: string }>,
    options: { readonly last: number; readonly until: number },
  ) {
    let hasSent = false
    const send = Effect.fnUntraced(function* (messages: ReadonlyArray<Sync.OpenCodeMessageRow>) {
      if (hasSent && (yield* Clock.currentTimeMillis) >= options.until) return false
      yield* remote.uploadMessages(params, messages)
      hasSent = true
      yield* write((query) =>
        query(
          "delete from ren_change where session_id = ? and position <= ? and message_id in (select value from json_each(?))",
          params.id,
          options.last,
          JSON.stringify(messages.map((message) => message.id)),
        ),
      )
      return true
    })
    let rows: Array<Sync.OpenCodeMessageRow> = []
    let bytes = envelopeBytes
    for (const message of ids) {
      // oxlint-disable-next-line ren/no-comments -- One read, so a message and its parts match.
      const found = yield* read((query) => ({
        rows: [
          ...query(
            `select ${messageColumns.join(", ")} from session_message where session_id = ? and id = ?`,
            params.id,
            message.id,
          ),
        ].map(withoutNul),
        parts: [...query("select data from session_part where message_id = ? order by ordinal", message.id)],
      })).pipe(Effect.flatMap((value) => decode(StoredMessage, value)))
      const row = found.rows.at(0)
      if (!row) continue
      const stored = yield* OpenCodeRows.withParts(
        row,
        found.parts.map((part) => part.data),
      ).pipe(
        Effect.mapError(
          (error) => new SyncError({ reason: "read", message: `A host database row is invalid: ${error.message}` }),
        ),
      )
      const full = encoder.encode(JSON.stringify(stored)).length
      const isTooLarge = envelopeBytes + full > Sync.maxBodyBytes
      if (isTooLarge) {
        yield* Metric.update(oversizedRows, 1)
        yield* Effect.logError(
          `A message is more than the ${Sync.maxBodyBytes} bytes as JSON that Ren accepts. It syncs as a stand-in.`,
        ).pipe(Effect.annotateLogs({ "ren.message.id": message.id, bytes: full }))
      }
      const synced = isTooLarge ? OpenCodeRows.standIn(stored) : stored
      const size = isTooLarge ? encoder.encode(JSON.stringify(synced)).length : full
      if (rows.length >= batchRows || (rows.length > 0 && bytes + 1 + size > batchBytes)) {
        if (!(yield* send(rows))) return false
        rows = []
        bytes = envelopeBytes
      }
      bytes += size + (rows.length > 0 ? 1 : 0)
      rows.push(synced)
    }
    return rows.length === 0 || (yield* send(rows))
  })

  // oxlint-disable-next-line ren/no-comments -- Ren counts the uploads of a chat and has an uncommitted batch in its copy. So a number that this disk did not use can be of another disk, which left its changes there. After a restart it can also be of this disk, and then all is sent once more.
  const takeBack = Effect.fnUntraced(function* (held: typeof Held.Type, upload: number) {
    const known = Math.max(lastUpload.get(held.id) ?? 0, LastWriter.base(held).upload ?? upload)
    if (!options.hasOneDisk && upload > known + 1) yield* write((query) => OpenCodeChanges.sendAll(query, held.id))
    lastUpload.set(held.id, upload)
  })

  const pass = Effect.fnUntraced(function* (
    session: Local,
    root: Session.ID,
    checkpoints: Map<Session.ID, Sync.Checkpoint>,
    until: number,
  ) {
    const held = (yield* read(heldIn)).find((chat) => chat.id === session.id)
    if (!held) return "failed" as const
    const started = yield* start(session, LastWriter.base(held), { known: checkpoints.has(session.id) })
    if (Option.isNone(started)) return "refused" as const
    const params = { id: session.id, upload: started.value }
    yield* takeBack(held, params.upload)
    if ((yield* options.restoring.current).has(root)) return "late" as const
    // oxlint-disable-next-line ren/no-comments -- One read: a message that is in the changes and not in the list of all messages would be sent and then removed, and a turn that ended after the list was read would reach Ren without its last message.
    const snapshot = yield* read((query) => ({
      seq: [...query("select seq from event_sequence where aggregate_id = ?", session.id)],
      ids: [...query("select id from session_message where session_id = ? order by seq, id", session.id)],
      inbox: [
        ...query(
          `select ${inboxColumns.join(", ")} from session_inbox where session_id = ? order by enqueued_seq`,
          session.id,
        ),
      ],
      session: [...query(`select ${sessionColumns.join(", ")} from session_v2 where id = ?`, session.id)].map(
        withoutNul,
      ),
      revert: [...query("select revert from session_v2 where id = ?", session.id)],
      changed: [
        ...query(
          "select message_id as id, max(position) as position from ren_change where session_id = ? group by message_id",
          session.id,
        ),
      ],
      whole: [...query("select needs_full_list from ren_whole where session_id = ?", session.id)],
    })).pipe(Effect.flatMap((rows) => decode(Snapshot, rows)))
    const latest = snapshot.seq.at(0)
    const row = snapshot.session.at(0)
    if (!latest || !row) return "failed" as const
    const changed = new Set(snapshot.changed.map((change) => change.id))
    const last = snapshot.changed.reduce((position, change) => Math.max(position, change.position), 0)
    const isSent = yield* upload(
      params,
      snapshot.ids.filter((message) => changed.has(message.id)),
      { last, until },
    )
    if (!isSent) return "late" as const
    const ids = snapshot.ids.map((message) => message.id)
    const present = new Set(ids)
    const whole = snapshot.whole.at(0)
    const needsFullList = snapshot.whole.some((row) => row.needs_full_list === 1)
    yield* write((query) => LastWriter.announce(query, session.id, params.upload))
    // oxlint-disable-next-line ren/no-comments -- Ren removes each message that a list without `deletedIds` does not name. So only a chat that this brain holds completely sends its list.
    yield* remote.commit(params, {
      session: row,
      seq: latest.seq,
      ...(whole && { ids }),
      ...(!needsFullList && {
        deletedIds: snapshot.changed.flatMap((change) => (present.has(change.id) ? [] : [change.id])),
      }),
      inbox: snapshot.inbox,
      ...revertOf(snapshot.revert.at(0)),
      harnessVersion: options.version,
      isAnnounced: true,
    })
    yield* write((query) => {
      LastWriter.confirm(query, session.id, latest.seq)
      query(
        "delete from ren_change where (session_id = ? and position <= ?) or session_id not in (select id from session_v2)",
        session.id,
        last,
      )
      if (needsFullList)
        query(
          "update ren_whole set needs_full_list = 0 where session_id = ? and session_id not in (select session_id from ren_change)",
          session.id,
        )
    })
    checkpoints.set(session.id, { id: session.id, syncSeq: latest.seq, timeSuspended: row.time_suspended })
    return "committed" as const
  })

  const hasTables = Effect.gen(function* () {
    const found = yield* read((query) =>
      tables.map((table) => ({
        name: table.name,
        columns: table.columns,
        present: [...query(`pragma table_info(${table.name})`)],
      })),
    ).pipe(Effect.flatMap((rows) => decode(Tables, rows)))
    if (found.every((table) => table.present.length === 0)) return false
    const missing = found.flatMap((table) =>
      table.columns
        .filter((column) => !table.present.some((present) => present.name === column))
        .map((column) => `${table.name}.${column}`),
    )
    if (missing.length === 0) return true
    const message = `The OpenCode tables do not have the columns that sync reads: ${missing.join(", ")}`
    yield* Effect.logError(message)
    return yield* new SyncError({ reason: "incompatible", message })
  })

  const prepare = Effect.gen(function* () {
    if (!(yield* hasTables)) return false
    if (!(yield* read(OpenCodeChanges.isReady))) yield* write(OpenCodeChanges.prepare)
    return true
  })

  const fetched = remote.checkpoints.pipe(
    Effect.mapError(
      (error) =>
        new SyncError({ reason: "unavailable", message: `Ren did not return the checkpoints: ${error.message}` }),
    ),
    Effect.map((rows) => new Map(rows.map((row) => [row.id, row]))),
  )

  const heldIn = (query: Query) =>
    Schema.decodeUnknownSync(Schema.Array(Held))([
      ...query(
        `select s.id, s.parent_id, e.seq, r.upload, r.session_id is not null as has_receipt, r.seq as saved_seq,
          s.id in (select session_id from ren_change) as has_changes
        from session_v2 s
        join event_sequence e on e.aggregate_id = s.id
        left join ren_saved r on r.session_id = s.id`,
      ),
    ])

  // oxlint-disable-next-line ren/no-comments -- An old tree leaves the disk and comes back from Ren like a chat that was never here.
  const setOldAside = Effect.fnUntraced(function* (isOld: (chat: typeof Held.Type) => boolean) {
    const now = yield* Clock.currentTimeMillis
    const kept = yield* write((query) => {
      const local = heldIn(query)
      const parents = new Map(local.map((chat) => [chat.id, chat.parent_id]))
      const old = [...Map.groupBy(local, (chat) => rootIn(parents, chat.id))].filter(([, tree]) => tree.some(isOld))
      const unsaved = old.filter(([, tree]) =>
        tree.some((chat) => chat.has_changes === 1 || chat.seq !== chat.saved_seq),
      )
      const idsOf = (found: typeof old) => found.flatMap(([, tree]) => tree.map((chat) => chat.id))
      if (unsaved.length > 0) LastWriter.setAside(query, idsOf(unsaved), now)
      if (old.length > 0) LastWriter.remove(query, idsOf(old))
      return unsaved.map(([root]) => root)
    })
    yield* Effect.forEach(
      kept,
      (root) => Effect.logWarning(`Chat ${root}: another disk saved it later. The copy here is in ren_aside_${now}.`),
      { discard: true },
    )
  })

  // oxlint-disable-next-line ren/no-comments -- A current chat gets the number that Ren has now, because the restore of a missing child clears the event numbers of its tree.
  const compared = Effect.gen(function* () {
    const checkpoints = yield* fetched
    yield* setOldAside((chat) => LastWriter.isOld(checkpoints.get(chat.id), chat))
    yield* write((query) => {
      for (const chat of heldIn(query)) {
        const saved = checkpoints.get(chat.id)
        if (saved) LastWriter.announce(query, chat.id, "savedUpload" in saved ? (saved.savedUpload ?? 0) : null)
      }
      LastWriter.stamp(query, options.generation)
    })
  })

  // oxlint-disable-next-line ren/no-comments -- Only a chat that did not change its receipt during the request can be behind its answer: a load gives a chat other event numbers.
  const current = Effect.gen(function* () {
    const before = new Map((yield* read(heldIn)).map((chat) => [chat.id, chat.upload]))
    const checkpoints = yield* fetched
    const isBehind = (chat: typeof Held.Type) => {
      const saved = checkpoints.get(chat.id)
      if (!saved || before.get(chat.id) !== chat.upload) return false
      return Sync.isBehind(LastWriter.base(chat), saved)
    }
    if ((yield* read(heldIn)).some(isBehind)) yield* setOldAside(isBehind)
    return checkpoints
  })

  const check = checking.withPermit(
    Effect.gen(function* () {
      if (disk.isChecked) return
      if (yield* read(OpenCodeChanges.isMigrating))
        return yield* new SyncError({
          reason: "unavailable",
          message: "OpenCode is upgrading the chat database. Retry after the upgrade.",
        })
      if (!(yield* prepare)) return
      const isCurrent = yield* read(
        (query) =>
          LastWriter.isOf(query, options.generation) ||
          options.hasOneDisk ||
          [...query("select 1 from session_v2 limit 1")].length === 0,
      )
      if (isCurrent) yield* write((query) => LastWriter.stamp(query, options.generation))
      else yield* compared
      disk.isChecked = true
    }),
  )

  const step = Effect.fn("OpenCodeSync.step")(function* (input: StepOptions = {}) {
    if (yield* read(OpenCodeChanges.isMigrating)) return { drained: false }
    if (!(yield* prepare)) return { drained: true }
    const stopSending = (yield* Clock.currentTimeMillis) + Duration.toMillis(sendWithin)
    yield* check
    const checkpoints = yield* current
    const sessions = read((query) => [
      ...query(
        `select s.id, s.parent_id, s.time_suspended, e.seq,
          w.session_id is not null as is_whole, coalesce(w.needs_full_list, 0) as needs_full_list,
          s.id in (select session_id from ren_change) as has_changes,
          max(
            coalesce((select max(enqueued_seq) from session_inbox where session_id = s.id and type = 'user'), -1),
            coalesce((select max(seq) from session_message where session_id = s.id and type = 'user'), -1)
          ) as asked_seq
        from session_v2 s
        join event_sequence e on e.aggregate_id = s.id
        left join ren_whole w on w.session_id = s.id
        order by s.time_created, s.id`,
      ),
    ]).pipe(Effect.flatMap((rows) => decode(Schema.Array(Local), rows)))
    const local = yield* sessions
    // oxlint-disable-next-line ren/no-comments -- Read after the chats: a chat is marked before its first row exists and until its queue is back, so a chat that is in the list and not marked is complete.
    const restoring = yield* options.restoring.current
    const parents = new Map(local.map((session) => [session.id, session.parent_id]))
    const depth = (id: Session.ID): number => {
      const parent = parents.get(id)
      return parent && parents.has(parent) ? depth(parent) + 1 : 0
    }
    const rootOf = (id: Session.ID) => rootIn(parents, id)
    const isSkipped = (id: Session.ID): boolean => {
      if (restoring.has(id)) return true
      const parent = parents.get(id)
      return parent ? isSkipped(parent) : false
    }
    const root = input.sessionId && rootOf(input.sessionId)
    const loaded = local.filter((session) => (!root || rootOf(session.id) === root) && !isSkipped(session.id))
    const notWhole = yield* options.notWhole.current
    const made = loaded.filter((session) => session.is_whole === 0 && !notWhole.has(session.id))
    if (made.length > 0)
      yield* write((query) => {
        for (const session of made) query("insert or ignore into ren_whole (session_id) values (?)", session.id)
      })
    const needsFullList = new Set(
      [...made, ...loaded.filter((session) => session.needs_full_list === 1)].map((session) => session.id),
    )
    const needsSave = (session: Local) => {
      const checkpoint = checkpoints.get(session.id)
      return (
        !refused.has(session.id) &&
        (!checkpoint ||
          checkpoint.syncSeq !== session.seq ||
          checkpoint.timeSuspended !== session.time_suspended ||
          session.has_changes === 1 ||
          session.needs_full_list === 1 ||
          session.asked_seq > checkpoint.syncSeq)
      )
    }
    const pending = loaded
      .filter((session) => needsSave(session) || (!refused.has(session.id) && needsFullList.has(session.id)))
      .toSorted((left, right) => depth(left.id) - depth(right.id))
    const heldUntil = (session: Local, now: number) => {
      const checkpoint = checkpoints.get(session.id)
      const until = (lastPass.get(session.id) ?? Number.NEGATIVE_INFINITY) + Duration.toMillis(busyInterval)
      const isAsked = session.asked_seq > (checkpoint?.syncSeq ?? -1)
      // oxlint-disable-next-line ren/no-comments -- Only the same turn waits. When another one runs, the turn that Ren holds as running has ended.
      return session.time_suspended && checkpoint?.timeSuspended === session.time_suspended && !isAsked && now < until
        ? Option.some(until)
        : Option.none()
    }
    const save = (session: Local) =>
      Effect.gen(function* () {
        if ((yield* options.restoring.current).has(rootOf(session.id))) return "late" as const
        if (session.parent_id && refused.has(session.parent_id)) {
          refused.add(session.id)
          return "refused" as const
        }
        const now = yield* Clock.currentTimeMillis
        if (now >= Math.min(input.deadline ?? stopSending, stopSending)) return "late" as const
        const until = heldUntil(session, now)
        if (Option.isSome(until)) return until.value
        const outcome = yield* pass(session, rootOf(session.id), checkpoints, stopSending).pipe(
          Effect.catch((error) =>
            Effect.logWarning("The sync pass stopped. The next step starts a new upload.", error).pipe(
              Effect.as("failed" as const),
            ),
          ),
          Effect.annotateLogs({ "ren.session.id": session.id }),
        )
        if (outcome === "committed") lastPass.set(session.id, now)
        return outcome
      })
    const outcomes = (yield* Effect.forEach(
      Map.groupBy(pending, (session) => rootOf(session.id)),
      ([id, tree]) => alone(saving, id, Effect.forEach(tree, save)),
      { concurrency: treesAtOnce },
    )).flat()
    if (outcomes.includes("failed")) return { drained: false, failed: true }
    if (outcomes.includes("late")) return { drained: false }
    const throttled = outcomes.filter((outcome) => typeof outcome === "number")
    if (throttled.length > 0) return { drained: false, throttledUntil: Math.min(...throttled) }
    // oxlint-disable-next-line ren/no-comments -- Only a restore can clear a marked chat, so another step cannot help it: back off. The other chats keep their own pace above.
    if ((yield* options.restoring.current).size > 0) return { drained: false, failed: true, isRestoring: true }
    return {
      drained: !(yield* sessions).some((session) => (!root || rootOf(session.id) === root) && needsSave(session)),
    }
  })

  const isLoaded = Effect.fnUntraced(function* <E, R>(input: Restore<E, R>) {
    if (!(yield* input.exists(input.sessionId))) return false
    const restoring = yield* options.restoring.current
    return !restoring.has(input.sessionId)
  })

  const load = Effect.fnUntraced(function* <E, R>(input: Restore<E, R>) {
    if (yield* isLoaded(input)) return
    yield* prepare
    // oxlint-disable-next-line ren/no-comments -- The restore clears the event numbers of the whole tree in Ren, so an old parent of a missing child shows only before it.
    if ((yield* read(heldIn)).length > 0) yield* current
    const group = yield* remote
      .restore(input.sessionId)
      .pipe(
        Effect.mapError(
          (error) =>
            new SyncError({ reason: error.isIncompatible ? "incompatible" : "unavailable", message: error.message }),
        ),
      )
    const root = group.find((chat) => !chat.parentId)?.id ?? input.sessionId
    const restoreTree = Effect.gen(function* () {
      if (yield* isLoaded(input)) return
      const interrupted = yield* options.restoring.current
      // oxlint-disable-next-line ren/no-comments -- A chat that exists and is not marked came back completely, and can be in use. A marked one never ran, so its restore runs again and adds what is missing.
      const incomplete = yield* Effect.filter(group, (chat) =>
        interrupted.has(chat.id) || interrupted.has(root)
          ? Effect.succeed(true)
          : Effect.map(input.exists(chat.id), (exists) => !exists),
      )
      yield* options.restoring.change({ add: incomplete.map((chat) => chat.id) })
      yield* Effect.forEach(
        incomplete,
        (chat) =>
          Effect.gen(function* () {
            if (chat.parentId && !(yield* input.exists(chat.parentId))) {
              yield* Effect.logError("A session cannot be restored: its parent is missing").pipe(
                Effect.annotateLogs({ "ren.session.id": chat.id, "ren.session.parent_id": chat.parentId }),
              )
              return
            }
            const pageOf = (cursor: Sync.Cursor | null, limit: number) =>
              remote
                .messages(chat.id, cursor, limit)
                .pipe(Effect.mapError((error) => new SyncError({ reason: "unavailable", message: error.message })))
            if (!(yield* input.exists(chat.id)))
              yield* write((query) => {
                LastWriter.forget(query, [chat.id])
                LastWriter.announce(query, chat.id, "savedUpload" in chat ? (chat.savedUpload ?? 0) : null)
              })
            if (!chat.session) {
              // oxlint-disable-next-line ren/no-comments -- Message batches reach Ren before the first commit creates the session row. A start cannot reconstruct those batches.
              const first = yield* pageOf(null, 1)
              const hasBatches = first.messages.length > 0
              yield* options.notWhole.change(hasBatches ? { add: [chat.id] } : { remove: [chat.id] })
              if (chat.start)
                yield* input.start(Struct.assign(chat.start, chat.directory ? { directory: chat.directory } : {}))
              return
            }
            const messages: Array<Sync.OpenCodeMessageRow> = []
            let cursor: Sync.Cursor | null = null
            do {
              const page: Page = yield* pageOf(cursor, batchRows)
              messages.push(...page.messages)
              cursor = page.next
            } while (cursor)
            yield* input.import({ chat, session: chat.session, messages })
            const present = new Set(
              (yield* read((query) => [...query("select id from session_message where session_id = ?", chat.id)]).pipe(
                Effect.flatMap((rows) => decode(Ids, rows)),
              )).map((message) => message.id),
            )
            const missing = messages.filter((message) => !present.has(message.id)).map((message) => message.id)
            if (missing.length > 0)
              yield* Effect.logError("A restored chat does not have every message that Ren has").pipe(
                Effect.annotateLogs({ "ren.session.id": chat.id, "ren.message.ids": missing }),
              )
            yield* options.notWhole.change(missing.length > 0 ? { add: [chat.id] } : { remove: [chat.id] })
          }),
        { discard: true },
      )
      yield* options.restoring.change({ remove: [root, input.sessionId, ...incomplete.map((chat) => chat.id)] })
    })
    yield* root === input.sessionId ? restoreTree : alone(loading, root, restoreTree)
  })

  const opened: Interface = {
    check: TxReentrantLock.withReadLock(migration, check),
    hasAside: read(LastWriter.hasAside),
    turns: read((query) =>
      OpenCodeChanges.isTable(query, "session_v2")
        ? [...query("select id, time_suspended as claimed from session_v2 where parent_id is null order by id")]
        : [],
    ).pipe(Effect.flatMap((rows) => decode(Schema.Array(Turn), rows))),
    beforeMigration: TxReentrantLock.withWriteLock(migration, write(OpenCodeChanges.beforeMigration)),
    // oxlint-disable-next-line ren/no-comments -- The persistent migration marker already stops readers until repair commits. A normal reopen must not wait for an unrelated upload.
    afterMigration: TxReentrantLock.withReadLock(
      migration,
      Effect.gen(function* () {
        if (yield* read(OpenCodeChanges.isMigrating)) yield* write(OpenCodeChanges.afterMigration)
        else yield* prepare
      }),
    ),
    step: (input) =>
      TxReentrantLock.withReadLock(migration, step(input)).pipe(
        Effect.timeoutOrElse({
          duration: "3 minutes",
          orElse: () =>
            Effect.fail(new SyncError({ reason: "unavailable", message: "Saving chats exceeded three minutes" })),
        }),
      ),
    isTurnSaved: Effect.fn("OpenCodeSync.isTurnSaved")(function* (sessionId) {
      const savedSeq = (yield* fetched).get(sessionId)?.syncSeq
      if (!Predicate.isNumber(savedSeq)) return false
      const newer = "select 1 from session_message where session_id = ? and type = 'idle' and seq > ? limit 1"
      return (yield* read((query) => [...query(newer, sessionId, savedSeq)])).length === 0
    }),
    restore: (input) =>
      TxReentrantLock.withReadLock(
        migration,
        Effect.gen(function* () {
          if (input.isReading && (yield* isLoaded(input))) return
          yield* check
          if (yield* isLoaded(input)) return
          yield* alone(loading, input.sessionId, load(input)).pipe(
            Observability.Trace.chatRestore,
            Effect.annotateSpans("ren.session.id", input.sessionId),
          )
        }),
      ).pipe(
        Effect.timeoutOrElse({
          duration: "2 minutes",
          orElse: () =>
            Effect.fail(new SyncError({ reason: "unavailable", message: "Restoring the chat exceeded two minutes" })),
        }),
      ),
  }
  return opened
})
