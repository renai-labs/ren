export * as DeviceWaits from "./device-waits.js"

import { Database } from "@ren/db/database"
import { RelayFrames } from "@ren/hand-api/relay-frames"
import type { Session } from "@ren/schema/session"
import { SessionNote } from "@ren/schema/session-note"
import { and, desc, eq, gt, inArray, isNotNull, isNull, lt, ne, not, notInArray, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { Clock, DateTime, Duration, Effect, Layer, Schedule } from "effect"
import { BrainHost } from "./brain-host.js"
import { OpenCodeStore } from "./session/opencode-store.js"
import { SessionNotes } from "./session-notes.js"

export const timing = {
  // oxlint-disable-next-line ren/no-comments -- A laptop can wake for some seconds by itself, so it must be awake for a minute. Ren hears that a line is silent only after the relay's own limit, so a device counts as awake for a minute when it is still online that much later.
  online: Duration.sum(Duration.minutes(1), Duration.millis(RelayFrames.limits.offlineAfterMs)),
  waits: Duration.hours(24),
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

const brainMachine = alias(machines, "brain_machine")

const before = (at: Date, duration: Duration.Duration) =>
  DateTime.toDateUtc(DateTime.subtractDuration(DateTime.fromDateUnsafe(at), duration))

// oxlint-disable-next-line ren/no-comments -- The start of the last turn: the last message of a person, or the last note with which Ren continued the chat.
const lastStart = Effect.fnUntraced(function* (transaction: Database.Transaction, rootId: Session.ID) {
  return (yield* transaction
    .select({ id: messages.id, at: sql<string | null>`${messages.data}::jsonb -> 'time' ->> 'created'` })
    .from(messages)
    .where(
      and(
        eq(messages.session_id, rootId),
        isNull(messages.removed_at),
        inArray(messages.type, ["user", "synthetic"]),
        sql`(${messages.type} = 'user' or ${messages.data}::jsonb -> 'metadata' ->> 'source' = ${SessionNote.source})`,
      ),
    )
    .orderBy(desc(messages.seq), desc(messages.id))
    .limit(1)).at(0)
})

// oxlint-disable-next-line ren/no-comments -- The brain writes the code of a failed device call into the tool call's metadata. A subagent works on the same device, so the whole tree counts. The text match only saves parsing the other messages.
const lastOfflineFailure = Effect.fnUntraced(function* (transaction: Database.Transaction, rootId: Session.ID) {
  const failed = (yield* transaction
    .select({ at: sql<string | null>`max((part -> 'time' ->> 'completed')::bigint)` })
    .from(messages)
    .innerJoin(chats, eq(chats.id, messages.session_id))
    .crossJoinLateral(
      sql`jsonb_path_query(${messages.data}::jsonb, '$.content[*] ? (@.type == "tool" && @.state.status == "error")') as part`,
    )
    .where(
      and(
        eq(chats.root_id, rootId),
        eq(messages.type, "assistant"),
        isNull(messages.removed_at),
        sql`${messages.data} like '%"hand":{%'`,
        sql`part -> 'state' -> 'metadata' -> 'hand' ->> 'code' in ('offline', 'lineDropped')`,
      ),
    )).at(0)?.at
  return failed ? Number(failed) : null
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
  if (!start) return null
  const failedAt = yield* lastOfflineFailure(transaction, rootId)
  if (!failedAt || failedAt <= Number(start.at)) return null
  return (yield* isSkippedRun(transaction, rootId, start.id)) ? null : failedAt
})

// oxlint-disable-next-line ren/no-comments -- Call it in the transaction of a save, after its rows are written. The mark follows from the saved chat alone, so a new message, a stop or an archive takes it away, and a save that comes twice changes nothing. A failure from before the last automatic start is not a new one.
export const mark = Effect.fn("DeviceWaits.mark")(function* (transaction: Database.Transaction, sessionId: Session.ID) {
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

export const drop = (transaction: Database.Transaction, sessionIds: ReadonlyArray<Session.ID>) =>
  transaction
    .update(hands)
    .set({ waiting_since: null })
    .where(and(inArray(hands.session_id, [...sessionIds]), isNotNull(hands.waiting_since)))

const isWaiting = (at: Date) => and(eq(hands.state, "current"), gt(hands.waiting_since, before(at, timing.waits)))

const recentStarts = (at: Date) =>
  sql`array(select started from unnest(${hands.continued_at}) started where started > ${before(at, timing.waits).toISOString()}::timestamp)`

// oxlint-disable-next-line ren/no-comments -- A space or a brain that a person shut down stays down until a person writes. A chat that already waits to continue for another reason gets no second note.
const canContinue = (at: Date) =>
  and(
    isWaiting(at),
    eq(hands.placement, "device"),
    isNull(chats.archived_at),
    isNull(devices.removed_at),
    eq(machines.phase, "ready"),
    lt(devices.online_since, before(at, timing.online)),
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

// oxlint-disable-next-line ren/no-comments -- Of the runs of one schedule that wait, only the newest is worth doing now. The others end in the transaction that continues the newest, so a later sweep does not find them.
const skipOlderRuns = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  chat: { readonly sessionId: Session.ID; readonly deviceName: string },
  at: Date,
) {
  const own = (yield* transaction
    .select({ scheduleId: runs.schedule_id })
    .from(runs)
    .where(and(eq(runs.session_id, chat.sessionId), eq(runs.status, "started")))
    .orderBy(desc(runs.scheduled_at))
    .limit(1)).at(0)
  if (!own) return true
  const waiting = yield* transaction
    .select({ id: runs.id, sessionId: runs.session_id })
    .from(runs)
    .innerJoin(hands, eq(hands.session_id, runs.session_id))
    .where(and(eq(runs.schedule_id, own.scheduleId), eq(runs.status, "started"), isWaiting(at)))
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
  if (!chat || !(yield* skipOlderRuns(transaction, chat, at))) return []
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

// oxlint-disable-next-line ren/no-comments -- Continues each chat whose device is back, and returns these chats.
export const continueReady = Effect.fn("DeviceWaits.continueReady")(function* (database: Database.Interface, at: Date) {
  const found = yield* candidates(database.db).where(canContinue(at)).pipe(Effect.orDie)
  const started = yield* Effect.forEach(found, (chat) =>
    database.transaction((transaction) => continueChat(transaction, chat.sessionId, at)).pipe(Effect.orDie),
  )
  return started.flat()
})

// oxlint-disable-next-line ren/no-comments -- The note is stored before its brain is woken, so a Ren that stops in between leaves it for the next sweep.
const brainsToWake = (database: Database.Interface) =>
  database.db
    .selectDistinct({ id: brains.id })
    .from(notes)
    .innerJoin(chats, eq(chats.id, notes.session_id))
    .innerJoin(brains, eq(brains.id, chats.brain_id))
    .innerJoin(machines, eq(machines.id, brains.machine_id))
    .where(and(notes.continues, sql`${notes.note} ->> 'type' = 'deviceIsBack'`, ne(machines.phase, "stopped")))
    .pipe(Effect.orDie)

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const database = yield* Database.Service
    const brainHost = yield* BrainHost.Service
    yield* Effect.gen(function* () {
      yield* continueReady(database, new Date(yield* Clock.currentTimeMillis))
      yield* Effect.forEach(
        yield* brainsToWake(database),
        (brain) => brainHost.access(brain.id).pipe(Effect.andThen(brainHost.notify(brain.id))),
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
