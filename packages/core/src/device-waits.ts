export * as DeviceWaits from "./device-waits.js"

import { Database } from "@ren/db/database"
import { RelayFrames } from "@ren/hand-api/relay-frames"
import { Hand } from "@ren/schema/hand"
import type { Session } from "@ren/schema/session"
import { SessionNote } from "@ren/schema/session-note"
import { and, desc, eq, gt, inArray, isNotNull, isNull, like, lt, ne, not, notInArray, or, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { Clock, DateTime, Duration, Effect, Layer, Option, Schedule, Schema } from "effect"
import { BrainHost } from "./brain-host.js"
import { Hands } from "./hands.js"
import { OpenCodeStore } from "./session/opencode-store.js"
import { SessionNotes } from "./session-notes.js"

export const timing = {
  // oxlint-disable-next-line ren/no-comments -- A laptop can wake for some seconds by itself, so it must be awake for a minute. Ren hears that a line is silent only after the relay's own limit, so a device counts as awake for a minute when it is still online that much later.
  online: Duration.sum(Duration.minutes(1), Duration.millis(RelayFrames.limits.offlineAfterMs)),
  waits: Hands.waitsFor,
  sweep: Duration.seconds(15),
}

const maxStarts = 3

const hands = Database.Schema.session_hand
const chats = Database.Schema.agent_session
const devices = Database.Schema.device
const allowed = Database.Schema.device_space
const machines = Database.Schema.machine
const brains = Database.Schema.brain
const spaces = Database.Schema.space
const messages = Database.Schema.opencode_message
const runs = Database.Schema.schedule_run
const notes = Database.Schema.session_note

const isBackNote = and(notes.continues, sql`${notes.note} ->> 'type' = 'deviceIsBack'`)

const brainMachine = alias(machines, "brain_machine")

const before = (at: Date, duration: Duration.Duration) =>
  DateTime.toDateUtc(DateTime.subtractDuration(DateTime.fromDateUnsafe(at), duration))

// oxlint-disable-next-line ren/no-comments -- Read in code: Postgres cannot turn every text of a message into jsonb, such as one with a zero byte or half an emoji. A row that does not fit counts as nothing.
const decodeStart = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ time: Schema.Struct({ created: Schema.Number }) })),
)

const ToolCall = Schema.Struct({
  type: Schema.Literal("tool"),
  name: Schema.String,
  state: Schema.Struct({
    status: Schema.String,
    metadata: Schema.optionalKey(Schema.Struct({ hand: Schema.optionalKey(Schema.Struct({ code: Schema.String })) })),
  }),
  time: Schema.Struct({
    created: Schema.Number,
    ran: Schema.optionalKey(Schema.Number),
    completed: Schema.optionalKey(Schema.Number),
  }),
})

const decodeReply = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ content: Schema.Array(Schema.Unknown) })),
)
const decodeCall = Schema.decodeUnknownOption(ToolCall)

const callsOf = (rows: ReadonlyArray<{ readonly data: string }>) =>
  rows.flatMap((row) =>
    Option.match(decodeReply(row.data), {
      onNone: () => [],
      onSome: (reply) => reply.content.flatMap((part) => Option.toArray(decodeCall(part))),
    }),
  )

// oxlint-disable-next-line ren/no-comments -- The start of the last turn: the last message of a person, or the last note with which Ren continued the chat. A quote inside a text is escaped, so the pattern finds only the key.
const lastStart = Effect.fnUntraced(function* (transaction: Database.Transaction, rootId: Session.ID) {
  const row = (yield* transaction
    .select({ id: messages.id, seq: messages.seq, data: messages.data })
    .from(messages)
    .where(
      and(
        eq(messages.session_id, rootId),
        isNull(messages.removed_at),
        or(
          eq(messages.type, "user"),
          and(eq(messages.type, "synthetic"), like(messages.data, `%"source":"${SessionNote.source}"%`)),
        ),
      ),
    )
    .orderBy(desc(messages.seq), desc(messages.id))
    .limit(1)).at(0)
  if (!row) return Option.none()
  return Option.map(decodeStart(row.data), (start) => ({ id: row.id, seq: row.seq, at: start.time.created }))
})

// oxlint-disable-next-line ren/no-comments -- A device that falls asleep gives no answer at first. Ren hears that it is offline only when its line closes.
const offlineCodes = new Set(["offline", "lineDropped", "noAnswer", "lostDuringCall"])

// oxlint-disable-next-line ren/no-comments -- When the last call failed because the device was away, or null when the device answered a later call. A command that ran when the device went away counts as completed for OpenCode, so only the code of the brain tells. A subagent works on the same device, so the whole tree counts. A call that ran beside the failed one does not say that the device is back.
const lastOfflineFailure = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  rootId: Session.ID,
  start: { readonly seq: number; readonly at: number },
) {
  const repliesWith = (pattern: string) =>
    transaction
      .select({ data: messages.data })
      .from(messages)
      .innerJoin(chats, eq(chats.id, messages.session_id))
      .where(
        and(
          eq(chats.root_id, rootId),
          eq(messages.type, "assistant"),
          isNull(messages.removed_at),
          or(ne(messages.session_id, rootId), gt(messages.seq, start.seq)),
          like(messages.data, pattern),
        ),
      )
  const failed = callsOf(yield* repliesWith('%"hand":{%')).flatMap((call) =>
    offlineCodes.has(call.state.metadata?.hand?.code ?? "") ? [call.time.completed ?? call.time.created] : [],
  )
  const failedAt = Math.max(0, ...failed)
  if (failedAt <= start.at) return null
  const hasAnswered = callsOf(yield* repliesWith('%"status":"completed"%')).some(
    (call) =>
      call.state.status === "completed" &&
      !call.state.metadata?.hand &&
      Hand.tools.includes(call.name) &&
      (call.time.ran ?? call.time.created) >= failedAt,
  )
  return hasAnswered ? null : failedAt
})

const isSkippedRun = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  rootId: Session.ID,
  messageId: string,
) {
  const found = yield* transaction
    .select({ id: runs.id })
    .from(runs)
    .where(and(eq(runs.session_id, rootId), eq(runs.status, "skipped"), sql`${runs.message_id} = ${messageId}`))
  return found.length > 0
})

// oxlint-disable-next-line ren/no-comments -- When a call of the device failed in the last turn, or null.
const failedInLastTurn = Effect.fnUntraced(function* (transaction: Database.Transaction, rootId: Session.ID) {
  const start = yield* lastStart(transaction, rootId)
  if (Option.isNone(start) || (yield* isSkippedRun(transaction, rootId, start.value.id))) return null
  return yield* lastOfflineFailure(transaction, rootId, start.value)
})

// oxlint-disable-next-line ren/no-comments -- Call it in the transaction of a save, after its rows are written. The mark follows from the saved chat alone, so a new message, a stop or an archive takes it away, and a save that comes twice changes nothing. A failure from before the last automatic start is not a new one.
const write = Effect.fnUntraced(function* (transaction: Database.Transaction, sessionId: Session.ID) {
  const root = alias(chats, "root")
  const found = (yield* transaction
    .select({
      id: hands.id,
      rootId: root.id,
      waitingSince: hands.waiting_since,
      continuedAt: hands.continued_at,
      createdAt: hands.created_at,
      isDone: sql<boolean>`coalesce(${root.archived_at} is null and ${OpenCodeStore.state.outcome} = 'succeeded'
        and ${OpenCodeStore.state.timeSuspended} is null, false)`,
    })
    .from(chats)
    .innerJoin(root, eq(root.id, chats.root_id))
    .innerJoin(hands, and(eq(hands.session_id, root.id), eq(hands.state, "current"), eq(hands.placement, "device")))
    .innerJoin(OpenCodeStore.chat, eq(OpenCodeStore.chat.session_id, root.id))
    .where(eq(chats.id, sessionId))).at(0)
  if (!found) return
  const failedAt = found.isDone ? yield* failedInLastTurn(transaction, found.rootId) : null
  const known = Math.max(found.createdAt.getTime(), ...found.continuedAt.map((at) => at.getTime()))
  const waitingSince = failedAt && failedAt > known ? new Date(failedAt) : null
  if (waitingSince?.getTime() === found.waitingSince?.getTime()) return
  yield* transaction.update(hands).set({ waiting_since: waitingSince }).where(eq(hands.id, found.id))
})

// oxlint-disable-next-line ren/no-comments -- In a savepoint: a chat that cannot be marked is still saved, because its history is worth more than the start after a sleep.
export const mark = (transaction: Database.Transaction, sessionId: Session.ID) =>
  transaction
    .transaction((savepoint) => write(savepoint, sessionId))
    .pipe(Effect.withSpan("DeviceWaits.mark"), Effect.withErrorReporting, Effect.ignoreCause)

export const drop = (transaction: Database.Transaction, sessionIds: ReadonlyArray<Session.ID>) =>
  transaction
    .update(hands)
    .set({ waiting_since: null })
    .where(and(inArray(hands.session_id, [...sessionIds]), isNotNull(hands.waiting_since)))

const isWaiting = (at: Date) => and(eq(hands.state, "current"), gt(hands.waiting_since, before(at, timing.waits)))

const recentStarts = (at: Date) =>
  sql`array(select started from unnest(${hands.continued_at}) started where started > ${before(at, timing.waits).toISOString()}::timestamp)`

// oxlint-disable-next-line ren/no-comments -- A device that did not answer can still look online, with the line from before. That line is closed a minute and a half after the last word of the device, so the time counts from the failure too. A space or a brain that a person shut down stays down until a person writes. A chat that already waits to continue for another reason gets no second note.
const canContinue = (at: Date) =>
  and(
    isWaiting(at),
    eq(hands.placement, "device"),
    isNull(chats.archived_at),
    isNull(devices.removed_at),
    eq(machines.phase, "ready"),
    lt(devices.online_since, before(at, timing.online)),
    lt(hands.waiting_since, before(at, timing.online)),
    isNull(spaces.archived_at),
    isNull(spaces.shutdown_state),
    notInArray(brainMachine.phase, ["stopped", "failed"]),
    sql`cardinality(${recentStarts(at)}) < ${maxStarts}`,
    not(SessionNotes.waitsToContinue(chats.id)),
  )

const candidates = (client: Pick<Database.Transaction, "select">) =>
  client
    .select({
      handId: hands.id,
      sessionId: chats.id,
      brainId: chats.brain_id,
      createdBy: chats.created_by,
      deviceName: devices.name,
      turn: SessionNotes.turn,
    })
    .from(hands)
    .innerJoin(chats, eq(chats.id, hands.session_id))
    .innerJoin(spaces, eq(spaces.id, chats.space_id))
    .innerJoin(devices, eq(devices.id, hands.device_id))
    .innerJoin(allowed, and(eq(allowed.device_id, devices.id), eq(allowed.space_id, chats.space_id)))
    .innerJoin(machines, eq(machines.id, devices.machine_id))
    .innerJoin(brains, eq(brains.id, chats.brain_id))
    .innerJoin(brainMachine, eq(brainMachine.id, brains.machine_id))

// oxlint-disable-next-line ren/no-comments -- A person can write in the chat of a run later. That turn is not the run any more.
const isLastTurn = sql`${runs.message_id} = ${SessionNotes.turnIn(runs.session_id)}`

// oxlint-disable-next-line ren/no-comments -- Of the runs of one schedule that wait, only the newest is worth doing now. The others end in the transaction that continues the newest, so a later sweep does not find them.
const skipOlderRuns = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  chat: { readonly sessionId: Session.ID; readonly deviceName: string },
  at: Date,
) {
  const own = (yield* transaction
    .select({ scheduleId: runs.schedule_id })
    .from(runs)
    .where(and(eq(runs.session_id, chat.sessionId), eq(runs.status, "started"), isLastTurn))
    .orderBy(desc(runs.scheduled_at))
    .limit(1)).at(0)
  if (!own) return true
  const waiting = yield* transaction
    .select({ id: runs.id, sessionId: runs.session_id })
    .from(runs)
    .innerJoin(hands, eq(hands.session_id, runs.session_id))
    .where(and(eq(runs.schedule_id, own.scheduleId), eq(runs.status, "started"), isLastTurn, isWaiting(at)))
    .orderBy(desc(runs.scheduled_at), desc(runs.id))
  const newest = waiting.at(0)?.sessionId
  if (newest !== chat.sessionId) return false
  const older = waiting.filter((run) => run.sessionId !== newest)
  if (older.length === 0) return true
  yield* transaction
    .update(runs)
    .set({ status: "skipped", error: `skipped: ${chat.deviceName} was offline` })
    .where(
      inArray(
        runs.id,
        older.map((run) => run.id),
      ),
    )
  yield* drop(
    transaction,
    older.map((run) => run.sessionId),
  )
  return true
})

// oxlint-disable-next-line ren/no-comments -- One transaction for each chat: the lock on its hand and the second look at the conditions let two servers start it once. The mark goes with the note, and `continued_at` keeps a late save of the old turn from setting it again.
const continueChat = Effect.fnUntraced(function* (transaction: Database.Transaction, sessionId: Session.ID, at: Date) {
  const chat = (yield* candidates(transaction)
    .where(and(canContinue(at), eq(chats.id, sessionId)))
    .for("update", { of: hands, skipLocked: true })).at(0)
  if (!chat) return []
  // oxlint-disable-next-line ren/no-comments -- The mark is from the last finished save. The messages of the next turn can be here already, and then the save that brings its end takes the mark away.
  if (!(yield* failedInLastTurn(transaction, chat.sessionId))) return []
  if (!(yield* skipOlderRuns(transaction, chat, at))) return []
  yield* SessionNotes.write(transaction, [
    {
      sessionId: chat.sessionId,
      senderId: chat.createdBy,
      note: { type: "deviceIsBack", name: chat.deviceName, ...(chat.turn && { turn: chat.turn }) },
      continues: true,
    },
  ])
  yield* transaction
    .update(hands)
    .set({ waiting_since: null, continued_at: sql`${recentStarts(at)} || ${at.toISOString()}::timestamp` })
    .where(eq(hands.id, chat.handId))
  return [chat.sessionId]
})

// oxlint-disable-next-line ren/no-comments -- The chat is still on a device that its space lost. A chat that left the device goes on at its new hand.
const hasLostDevice = and(
  eq(hands.state, "current"),
  eq(hands.placement, "device"),
  sql`not exists (select 1 from ${allowed} inner join ${chats} on ${chats.space_id} = ${allowed.space_id}
    where ${chats.id} = ${hands.session_id} and ${allowed.device_id} = ${hands.device_id})`,
)

// oxlint-disable-next-line ren/no-comments -- A start that waits for its brain ends when the space loses the device, and after a day. After the day the agent still reads the note, with the next message of a person.
const endStarts = Effect.fnUntraced(function* (database: Database.Interface, at: Date) {
  yield* database.db
    .delete(notes)
    .where(
      and(
        isBackNote,
        inArray(notes.session_id, database.db.select({ id: hands.session_id }).from(hands).where(hasLostDevice)),
      ),
    )
    .pipe(Effect.orDie)
  yield* database.db
    .update(notes)
    .set({ continues: false })
    .where(and(isBackNote, lt(notes.created_at, before(at, timing.waits))))
    .pipe(Effect.orDie)
})

// oxlint-disable-next-line ren/no-comments -- The notes that a brain takes now. A start that ended since the last sweep is not one of them.
export const notesFor = Effect.fn("DeviceWaits.notesFor")(function* (
  database: Database.Interface,
  caller: Parameters<typeof SessionNotes.waiting>[1],
) {
  yield* endStarts(database, new Date(yield* Clock.currentTimeMillis))
  return yield* SessionNotes.waiting(database.db, caller)
})

// oxlint-disable-next-line ren/no-comments -- Continues each chat whose device is back, and returns these chats.
export const continueReady = Effect.fn("DeviceWaits.continueReady")(function* (database: Database.Interface, at: Date) {
  yield* endStarts(database, at)
  yield* database.db
    .update(hands)
    .set({ waiting_since: null })
    .where(and(isNotNull(hands.waiting_since), hasLostDevice))
    .pipe(Effect.orDie)
  const found = yield* candidates(database.db).where(canContinue(at)).pipe(Effect.orDie)
  const started = yield* Effect.forEach(found, (chat) =>
    database.transaction((transaction) => continueChat(transaction, chat.sessionId, at)).pipe(Effect.orDie),
  )
  return started.flat()
})

// oxlint-disable-next-line ren/no-comments -- The note is stored before its brain is woken, so a Ren that stops in between leaves it for the next sweep.
export const brainsToWake = (database: Database.Interface) =>
  database.db
    .selectDistinct({ id: brains.id })
    .from(notes)
    .innerJoin(chats, eq(chats.id, notes.session_id))
    .innerJoin(brains, eq(brains.id, chats.brain_id))
    .innerJoin(machines, eq(machines.id, brains.machine_id))
    .where(and(isBackNote, ne(machines.phase, "stopped")))
    .pipe(Effect.orDie)

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const database = yield* Database.Service
    const brainHost = yield* BrainHost.Service
    yield* Effect.gen(function* () {
      yield* continueReady(database, new Date(yield* Clock.currentTimeMillis))
      yield* Effect.forEach(
        yield* brainsToWake(database),
        (brain) =>
          brainHost
            .access(brain.id)
            .pipe(Effect.andThen(brainHost.notify(brain.id)), Effect.withErrorReporting, Effect.ignoreCause),
        { concurrency: 8, discard: true },
      )
    }).pipe(
      Effect.withSpan("DeviceWaits.sweep"),
      Effect.withErrorReporting,
      Effect.ignoreCause,
      Effect.repeat(Schedule.spaced(timing.sweep)),
      Effect.forkScoped,
    )
  }),
)
