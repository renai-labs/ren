export * as OpenCodeSync from "./opencode-sync.js"

import { OpenCodeRows } from "./opencode-rows.js"
import { Session } from "@ren/schema/session"
import { Sync } from "@ren/schema/sync"
import { Observability } from "@ren/schema/observability"
import { Clock, Duration, Effect, Fiber, Metric, Option, Predicate, Record, Schema, Semaphore } from "effect"

export type Binding = string | number | null

export type Query = (sql: string, ...bindings: ReadonlyArray<Binding>) => Iterable<unknown>

export interface Reader {
  readonly read: <A>(read: (query: Query) => A) => A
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
  readonly startUpload: (id: Session.ID, parentId: Session.ID | null) => Effect.Effect<number, Refused | RemoteError>
  readonly uploadMessages: (
    upload: Upload,
    messages: ReadonlyArray<Sync.OpenCodeMessageRow>,
  ) => Effect.Effect<void, RemoteError>
  readonly commit: (
    upload: Upload,
    input: {
      readonly session: Sync.OpenCodeSessionRow
      readonly seq: number
      readonly ids: ReadonlyArray<string>
      readonly inbox: ReadonlyArray<Sync.OpenCodeInboxRow>
      readonly revertMessageId: string | null
      readonly harnessVersion: string
    },
  ) => Effect.Effect<void, RemoteError>
  readonly restore: (sessionId: Session.ID) => Effect.Effect<ReadonlyArray<Sync.RestoredChat>, RemoteError>
  readonly messages: (id: Session.ID, after: Sync.Cursor | null, limit: number) => Effect.Effect<Page, RemoteError>
}

export interface Options {
  readonly remote: Remote
  readonly reader: Reader
  readonly version: string
  readonly restoring: Effect.Effect<ReadonlySet<Session.ID>>
  readonly mark: (id: Session.ID, state: { readonly isRestoring: boolean }) => Effect.Effect<void>
}

export class SyncError extends Schema.TaggedError<SyncError>()("OpenCodeSync.SyncError", {
  reason: Schema.Literals(["incompatible", "read", "unavailable"]),
  message: Schema.String,
}) {}

export interface Step {
  readonly drained: boolean
  readonly failed?: boolean
  readonly throttledUntil?: number
}

export interface Interface {
  readonly step: (options?: { readonly deadline?: number }) => Effect.Effect<Step, SyncError>
  readonly exclusive: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  readonly restore: <E, R>(input: Restore<E, R>) => Effect.Effect<void, SyncError | E, R>
}

export interface Restore<E = never, R = never> {
  readonly sessionId: Session.ID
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

const batchRows = 500

const batchBytes = 1024 * 1024

const envelopeBytes = JSON.stringify({ messages: [] }).length

const sessionColumns = Object.keys(Sync.OpenCodeSessionRow.fields)

const messageColumns = Object.keys(Sync.OpenCodeMessageRow.fields)

const tables = [
  { name: "session_v2", columns: sessionColumns },
  { name: "session_message", columns: messageColumns },
  { name: "event_sequence", columns: ["aggregate_id", "seq"] },
]

const Local = Schema.Struct({
  id: Session.ID,
  parent_id: Schema.NullOr(Session.ID),
  time_suspended: Schema.NullOr(Schema.Int),
  seq: Schema.Int,
})

type Local = typeof Local.Type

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
  revert: Schema.Array(Schema.Struct({ revert: Schema.NullOr(Schema.String) })),
})

const Revert = Schema.fromJsonString(Schema.Struct({ messageID: Schema.String }))

const inboxColumns = Object.keys(Sync.OpenCodeInboxRow.fields)

const encoder = new TextEncoder()

const withoutNul = (row: unknown) =>
  Predicate.isObject(row)
    ? Record.map(row, (value) => (typeof value === "string" ? value.replaceAll("\u0000", "\uFFFD") : value))
    : row

export const make = Effect.fn("OpenCodeSync.make")(function* (options: Options) {
  const remote = options.remote
  // oxlint-disable-next-line ren/no-comments -- The step and a restore's writes share this lock, so a step never uploads a chat that a restore is writing. A restore's reads from Ren hold only the restore lock, so a long restore does not stop the step.
  const running = yield* Semaphore.make(1)
  const restores = yield* Semaphore.make(1)
  const refused = new Set<Session.ID>()
  const lastPass = new Map<Session.ID, number>()

  const read = <A>(evaluate: (query: Query) => A) =>
    Effect.try({
      try: () => options.reader.read(evaluate),
      catch: (cause) => new SyncError({ reason: "read", message: `The host database read failed: ${String(cause)}` }),
    })

  const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, value: unknown) =>
    Schema.decodeUnknownEffect(schema)(value).pipe(
      Effect.mapError(
        (error) => new SyncError({ reason: "read", message: `A host database row is invalid: ${error.message}` }),
      ),
    )

  const first = <S extends Schema.Top & { readonly DecodingServices: never }>(
    schema: S,
    sql: string,
    ...bindings: ReadonlyArray<Binding>
  ) =>
    read((query) => [...query(sql, ...bindings)]).pipe(
      Effect.flatMap((rows) => decode(Schema.Array(schema), rows.map(withoutNul))),
      Effect.map((rows) => Option.fromNullishOr(rows.at(0))),
    )

  const start = (session: Local, ren: { readonly known: boolean }) =>
    remote.startUpload(session.id, session.parent_id).pipe(
      Effect.map(Option.some),
      Effect.catchTag("OpenCodeSync.Refused", (error) => {
        if (session.parent_id || ren.known) return Effect.fail(error)
        refused.add(session.id)
        return Effect.logWarning(
          `Ren refused the unknown root session ${session.id}. It does not sync in this process.`,
        ).pipe(Effect.as(Option.none()))
      }),
    )

  const upload = Effect.fnUntraced(function* (params: Upload, ids: ReadonlyArray<{ readonly id: string }>) {
    const send = (messages: ReadonlyArray<Sync.OpenCodeMessageRow>) => remote.uploadMessages(params, messages)
    const sent: Array<string> = []
    let rows: Array<Sync.OpenCodeMessageRow> = []
    let bytes = envelopeBytes
    for (const message of ids) {
      const row = yield* first(
        Sync.OpenCodeMessageRow,
        `select ${messageColumns.join(", ")} from session_message where session_id = ? and id = ?`,
        params.id,
        message.id,
      )
      if (Option.isNone(row)) continue
      const full = encoder.encode(JSON.stringify(row.value)).length
      const isTooLarge = envelopeBytes + full > Sync.maxBodyBytes
      if (isTooLarge) {
        yield* Metric.update(oversizedRows, 1)
        yield* Effect.logError(
          `A message is more than the ${Sync.maxBodyBytes} bytes as JSON that Ren accepts. It syncs as a stand-in.`,
        ).pipe(Effect.annotateLogs({ "ren.message.id": message.id, bytes: full }))
      }
      const synced = isTooLarge ? OpenCodeRows.standIn(row.value) : row.value
      const size = isTooLarge ? encoder.encode(JSON.stringify(synced)).length : full
      if (rows.length >= batchRows || (rows.length > 0 && bytes + 1 + size > batchBytes)) {
        yield* send(rows)
        rows = []
        bytes = envelopeBytes
      }
      bytes += size + (rows.length > 0 ? 1 : 0)
      rows.push(synced)
      sent.push(message.id)
    }
    if (rows.length > 0) yield* send(rows)
    return sent
  })

  const pass = Effect.fnUntraced(function* (session: Local, ren: { readonly known: boolean }) {
    const started = yield* start(session, ren)
    if (Option.isNone(started)) return "refused" as const
    const params = { id: session.id, upload: started.value }
    const snapshot = yield* read((query) => ({
      seq: [...query("select seq from event_sequence where aggregate_id = ?", session.id)],
      ids: [...query("select id from session_message where session_id = ? order by seq, id", session.id)],
      inbox: [
        ...query(
          `select ${inboxColumns.join(", ")} from session_inbox where session_id = ? order by enqueued_seq`,
          session.id,
        ),
      ],
      revert: [...query("select revert from session_v2 where id = ?", session.id)],
    })).pipe(Effect.flatMap((rows) => decode(Snapshot, rows)))
    const latest = snapshot.seq.at(0)
    if (!latest) return "failed" as const
    const sent = yield* upload(params, snapshot.ids)
    const row = yield* first(
      Sync.OpenCodeSessionRow,
      `select ${sessionColumns.join(", ")} from session_v2 where id = ?`,
      session.id,
    )
    if (Option.isNone(row)) return "failed" as const
    const staged = snapshot.revert.at(0)?.revert
    yield* remote.commit(params, {
      session: row.value,
      seq: latest.seq,
      ids: sent,
      inbox: snapshot.inbox,
      revertMessageId: staged
        ? Option.getOrNull(Option.map(Schema.decodeUnknownOption(Revert)(staged), (found) => found.messageID))
        : null,
      harnessVersion: options.version,
    })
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

  const step = Effect.fn("OpenCodeSync.step")(function* (input: { readonly deadline?: number } = {}) {
    if (!(yield* hasTables)) return { drained: true }
    const restoring = yield* options.restoring
    const checkpoints = new Map(
      (yield* remote.checkpoints.pipe(
        Effect.mapError(
          (error) =>
            new SyncError({ reason: "unavailable", message: `Ren did not return the checkpoints: ${error.message}` }),
        ),
      )).map((checkpoint) => [checkpoint.id, checkpoint]),
    )
    const local = yield* read((query) => [
      ...query(
        "select s.id, s.parent_id, s.time_suspended, e.seq from session_v2 s join event_sequence e on e.aggregate_id = s.id order by s.time_created, s.id",
      ),
    ]).pipe(Effect.flatMap((rows) => decode(Schema.Array(Local), rows)))
    const parents = new Map(local.map((session) => [session.id, session.parent_id]))
    const depth = (id: Session.ID): number => {
      const parent = parents.get(id)
      return parent && parents.has(parent) ? depth(parent) + 1 : 0
    }
    const skipped = new Set(restoring)
    const isSkipped = (id: Session.ID): boolean => {
      if (skipped.has(id)) return true
      const parent = parents.get(id)
      return parent ? isSkipped(parent) : false
    }
    const pending = local
      .filter((session) => {
        const checkpoint = checkpoints.get(session.id)
        return (
          !refused.has(session.id) &&
          !isSkipped(session.id) &&
          (!checkpoint || checkpoint.syncSeq !== session.seq || checkpoint.timeSuspended !== session.time_suspended)
        )
      })
      .toSorted((left, right) => depth(left.id) - depth(right.id))
    const outcomes = yield* Effect.forEach(pending, (session) =>
      Effect.gen(function* () {
        if (session.parent_id && refused.has(session.parent_id)) {
          refused.add(session.id)
          return "refused" as const
        }
        const now = yield* Clock.currentTimeMillis
        if (now >= (input.deadline ?? Number.POSITIVE_INFINITY)) return "late" as const
        const checkpoint = checkpoints.get(session.id)
        const until = (lastPass.get(session.id) ?? Number.NEGATIVE_INFINITY) + Duration.toMillis(busyInterval)
        if (session.time_suspended && checkpoint?.timeSuspended && now < until) return until
        const outcome = yield* pass(session, { known: Boolean(checkpoint) }).pipe(
          Effect.catch((error) =>
            Effect.logWarning("The sync pass stopped. The next step starts a new upload.", error).pipe(
              Effect.as("failed" as const),
            ),
          ),
          Effect.annotateLogs({ "ren.session.id": session.id }),
        )
        if (outcome === "committed") lastPass.set(session.id, now)
        return outcome
      }),
    )
    if (outcomes.includes("failed")) return { drained: false, failed: true }
    if (outcomes.includes("late")) return { drained: false }
    const held = outcomes.filter((outcome) => typeof outcome === "number")
    return held.length === 0 ? { drained: true } : { drained: false, throttledUntil: Math.min(...held) }
  })

  // oxlint-disable-next-line ren/no-comments -- A page's next request starts before the page is kept, so the round trips of one chat's pages overlap instead of waiting for each other.
  const fetchMessages = (id: Session.ID) =>
    Effect.gen(function* () {
      const messages: Array<Sync.OpenCodeMessageRow> = []
      let cursor: Sync.Cursor | null = null
      let next: Fiber.Fiber<Page, SyncError> | null = null
      do {
        const page: Page = next
          ? yield* Fiber.join(next)
          : yield* remote
              .messages(id, cursor, batchRows)
              .pipe(Effect.mapError((error) => new SyncError({ reason: "unavailable", message: error.message })))
        next = page.next
          ? yield* Effect.forkChild(
              remote
                .messages(id, page.next, batchRows)
                .pipe(Effect.mapError((error) => new SyncError({ reason: "unavailable", message: error.message }))),
              { startImmediately: true },
            )
          : null
        messages.push(...page.messages)
        cursor = page.next
      } while (cursor)
      return messages
    })

  const opened: Interface = {
    step: (input) => running.withPermit(step(input)),
    exclusive: (effect) => running.withPermit(effect),
    restore: (input) =>
      restores.withPermit(
        Effect.gen(function* () {
          const restoring = yield* options.restoring
          if (!restoring.has(input.sessionId) && (yield* input.exists(input.sessionId))) return
          yield* Effect.gen(function* () {
            const group = yield* remote.restore(input.sessionId).pipe(
              Effect.mapError(
                (error) =>
                  new SyncError({
                    reason: error.isIncompatible ? "incompatible" : "unavailable",
                    message: error.message,
                  }),
              ),
            )
            const root = group.find((chat) => !chat.parentId)?.id ?? input.sessionId
            const parents = new Map(group.map((chat) => [chat.id, chat.parentId]))
            const depth = (id: Session.ID): number => {
              const parent = parents.get(id)
              return parent ? depth(parent) + 1 : 0
            }
            const levels = Map.groupBy(group, (chat) => depth(chat.id))
            yield* running.withPermit(options.mark(root, { isRestoring: true }))
            yield* Effect.gen(function* () {
              // oxlint-disable-next-line ren/no-comments -- A child imports after its parent, and chats of one depth import at once: their pages come from Ren while another chat's import writes.
              yield* Effect.forEach(
                [...levels.keys()].toSorted((left, right) => left - right),
                (level) =>
                  Effect.forEach(
                    levels.get(level) ?? [],
                    (chat) =>
                      Effect.gen(function* () {
                        if (yield* input.exists(chat.id)) return
                        if (chat.parentId && !(yield* input.exists(chat.parentId))) {
                          yield* Effect.logError("A session cannot be restored: its parent is missing").pipe(
                            Effect.annotateLogs({ "ren.session.id": chat.id, "ren.session.parent_id": chat.parentId }),
                          )
                          return
                        }
                        if (!chat.session) {
                          if (chat.start)
                            yield* running.withPermit(
                              input.start({ ...chat.start, ...(chat.directory && { directory: chat.directory }) }),
                            )
                          return
                        }
                        const messages = yield* fetchMessages(chat.id)
                        yield* running.withPermit(input.import({ chat, session: chat.session, messages }))
                      }),
                    { concurrency: 4, discard: true },
                  ),
                { discard: true },
              )
            })
            yield* running.withPermit(options.mark(root, { isRestoring: false }))
            if (root !== input.sessionId)
              yield* running.withPermit(options.mark(input.sessionId, { isRestoring: false }))
          }).pipe(Observability.Trace.chatRestore, Effect.annotateSpans("ren.session.id", input.sessionId))
        }),
      ),
  }
  return opened
})
