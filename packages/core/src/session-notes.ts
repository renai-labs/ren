export * as SessionNotes from "./session-notes.js"

import type { CallingBrain, PullNote } from "@ren/brain-api/ren-api"
import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import type { Brain } from "@ren/schema/brain"
import type { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { SessionNote } from "@ren/schema/session-note"
import { and, asc, eq, gt, inArray, isNotNull, isNull, ne, not, notInArray, or, type SQL, sql } from "drizzle-orm"
import type { AnyPgColumn } from "drizzle-orm/pg-core"
import { DateTime, Effect, Option, Schema } from "effect"
import { OpenCodeStore } from "./session/opencode-store.js"

const notes = Database.Schema.session_note
const chats = Database.Schema.agent_session
const brains = Database.Schema.brain
const machines = Database.Schema.machine
const spaces = Database.Schema.space

const ofBrain = (client: Pick<Database.Transaction, "select">, brainId: Brain.ID) =>
  client.select({ id: chats.id }).from(chats).where(eq(chats.brain_id, brainId))

const hands = Database.Schema.session_hand

// oxlint-disable-next-line ren/no-comments -- Its unpushed work is still on the way from the old machine.
export const isWorkPending = sql`exists (select 1 from ${hands}
  where ${hands.session_id} = ${chats.id} and ${hands.state} = 'current' and ${hands.is_work_pending})`

// oxlint-disable-next-line ren/no-comments -- The chats that work on the brain's own machine have their files on the machine that is replaced. When their work moves, a note of its own says so. A chat that an older Ren started has no hand of its own yet: it uses the one that its brain applied.
const losesFiles = sql<boolean>`(coalesce((select ${hands.placement} from ${hands} where ${hands.session_id} = ${chats.id} and ${hands.state} = 'current'), ${brains.hand} ->> 'placement', 'colocated') = 'colocated' and not ${isWorkPending})`

const messages = Database.Schema.opencode_message

// oxlint-disable-next-line ren/no-comments -- The turn that a note continues. When a person writes again before the note arrives, the note must not start a second turn.
export const turnIn = (sessionId: AnyPgColumn) =>
  sql<SessionMessage.ID | null>`(select ${messages.id} from ${messages}
    where ${messages.session_id} = ${sessionId} and ${messages.type} = 'user' and ${messages.removed_at} is null
    order by ${messages.seq} desc, ${messages.id} desc limit 1)`

export const turn = turnIn(chats.id)

const encode = Schema.encodeSync(SessionNote.Info)

interface Written {
  readonly sessionId: Session.ID
  readonly senderId: Auth.UserID | null
  readonly note: SessionNote.Info
  readonly continues: boolean
  readonly id?: SessionMessage.ID
}

// oxlint-disable-next-line ren/no-comments -- A chat that already waits to continue keeps its first note, so a step that runs twice writes nothing more.
export const write = Effect.fnUntraced(function* (transaction: Database.Transaction, written: ReadonlyArray<Written>) {
  if (written.length === 0) return
  yield* transaction
    .insert(notes)
    .values(
      written.map((each) => ({
        id: each.id ?? SessionMessage.ID.create(),
        session_id: each.sessionId,
        sender_id: each.senderId,
        note: encode(each.note),
        continues: each.continues,
      })),
    )
    .onConflictDoNothing()
})

const busyOf = (transaction: Database.Transaction, brainId: Brain.ID) =>
  transaction
    .select({
      id: chats.id,
      rootId: chats.root_id,
      isRoot: sql<boolean>`${isNull(chats.parent_id)}`,
      createdBy: chats.created_by,
      title: OpenCodeStore.state.title,
      losesFiles,
      turn,
    })
    .from(chats)
    .innerJoin(OpenCodeStore.chat, OpenCodeStore.join)
    .innerJoin(brains, eq(brains.id, chats.brain_id))
    .where(and(eq(chats.brain_id, brainId), isNotNull(OpenCodeStore.state.timeSuspended)))
    .orderBy(asc(chats.created_at), asc(chats.id))

// oxlint-disable-next-line ren/no-comments -- Ren asks the brain to stop, and its answer decides whether the chat continues. The key is only in the stored note, no reader decodes it. A continuing note without it waits from before, for a turn that the brain of now can know nothing about, so its answer does not end that one.
const undecided = "isUndecided"

const isUndecided = sql`${notes.note} ? ${sql.raw(`'${undecided}'`)}`

const decide = (transaction: Database.Transaction, brainId: Brain.ID) =>
  transaction
    .update(notes)
    .set({ note: sql`${notes.note} - ${sql.raw(`'${undecided}'`)}` })
    .where(and(isUndecided, inArray(notes.session_id, ofBrain(transaction, brainId))))

// oxlint-disable-next-line ren/no-comments -- The chat's hand changed. A chat that already waits to continue has one note that continues it, so this one does not.
export const noteHand = Effect.fn("SessionNotes.noteHand")(function* (
  transaction: Database.Transaction,
  written: Omit<Written, "id">,
) {
  const waiting = yield* transaction
    .select({ id: notes.id })
    .from(notes)
    .where(and(eq(notes.session_id, written.sessionId), notes.continues))
  yield* write(transaction, [{ ...written, continues: written.continues && waiting.length === 0 }])
})

export type Outcome = Pick<
  Extract<SessionNote.Info, { readonly type: "handReplaced" }>,
  "work" | "because" | "renamedFolder" | "leftBehind" | "hasEnded"
>

// oxlint-disable-next-line ren/no-comments -- The machine of the chat was replaced. The note goes before the one that continues the chat, so the agent reads it first.
export const noteReplacedHand = Effect.fn("SessionNotes.noteReplacedHand")(function* (
  transaction: Database.Transaction,
  sessionIds: ReadonlyArray<Session.ID>,
  outcome: Outcome,
) {
  if (sessionIds.length === 0) return
  const earliest = sql`(select min(each.created_at) from ${notes} each where each.session_id = ${notes.session_id})`
  const found = yield* transaction
    .select({ id: chats.id, createdBy: chats.created_by })
    .from(chats)
    .where(inArray(chats.id, [...sessionIds]))
  const written = found.map((chat) => ({
    id: SessionMessage.ID.create(),
    sessionId: chat.id,
    senderId: chat.createdBy,
    continues: false,
    note: { type: "handReplaced" as const, ...outcome },
  }))
  yield* write(transaction, written)
  yield* transaction
    .update(notes)
    .set({ created_at: sql`${earliest} - interval '1 millisecond'` })
    .where(
      inArray(
        notes.id,
        written.map((each) => each.id),
      ),
    )
})

// oxlint-disable-next-line ren/no-comments -- An earlier note said that the files are still on the device that the chat left.
export const noteLeftFiles = Effect.fn("SessionNotes.noteLeftFiles")(function* (
  transaction: Database.Transaction,
  lost: ReadonlyArray<{ readonly sessionId: Session.ID; readonly senderId: Auth.UserID; readonly from: string }>,
) {
  yield* write(
    transaction,
    lost.map((chat) => ({
      sessionId: chat.sessionId,
      senderId: chat.senderId,
      continues: false,
      note: { type: "handReplaced", work: "lost", from: chat.from },
    })),
  )
})

// oxlint-disable-next-line ren/no-comments -- A note from before the replace can say that the files are lost. These chats keep them, or get a note of their own.
export const keepFiles = (transaction: Database.Transaction, sessionIds: ReadonlyArray<Session.ID>) =>
  transaction
    .update(notes)
    .set({ note: sql`jsonb_set(${notes.note}, '{isFilesLost}', 'false')` })
    .where(and(inArray(notes.session_id, [...sessionIds]), sql`${notes.note} ->> 'type' = 'brainReplaced'`))

export const hasContinuing = (sessionId: AnyPgColumn) =>
  sql<boolean>`exists (select 1 from ${notes} where ${notes.session_id} = ${sessionId} and ${notes.continues})`

// oxlint-disable-next-line ren/no-comments -- Each top chat in a turn gets one note that continues it on the new machine. A waiting item alone gives no note: a person's queued message waits behind a turn, so its chat is busy, and Ren's own notices wait until a turn reads them.
export const noteBusyChats = Effect.fn("SessionNotes.noteBusyChats")(function* (
  transaction: Database.Transaction,
  brainId: Brain.ID,
) {
  const busy = yield* busyOf(transaction, brainId)
  yield* write(
    transaction,
    busy.flatMap((chat) =>
      chat.isRoot
        ? [
            {
              sessionId: chat.id,
              senderId: chat.createdBy,
              continues: true,
              note: {
                type: "brainReplaced",
                stoppedSubagents: busy.flatMap((each) =>
                  each.rootId === chat.id && !each.isRoot ? [each.title ?? "Untitled"] : [],
                ),
                isFilesLost: chat.losesFiles,
                ...(chat.turn && { turn: chat.turn }),
              },
            },
          ]
        : [],
    ),
  )
  yield* transaction
    .update(notes)
    .set({ note: sql`${notes.note} || ${sql.raw(`'{"${undecided}": true}'`)}` })
    .where(
      and(
        notes.continues,
        inArray(
          notes.session_id,
          busy.map((chat) => chat.id),
        ),
      ),
    )
})

// oxlint-disable-next-line ren/no-comments -- Call it in the transaction that raises the machine's generation, so no late save makes the note wrong. A restored chat has no saved number until its first save, so nobody can say that it lost something. A chat that Ren never saved starts again from its first message.
export const noteLostMessages = Effect.fn("SessionNotes.noteLostMessages")(function* (
  transaction: Database.Transaction,
  brainId: Brain.ID,
) {
  const ofThis = and(eq(chats.brain_id, brainId), isNotNull(chats.held_seq))
  const lost = yield* transaction
    .select({ id: chats.id, createdBy: chats.created_by, savedAt: chats.saved_at })
    .from(chats)
    .where(and(ofThis, isNull(chats.parent_id), gt(chats.held_seq, chats.sync_seq)))
    .orderBy(asc(chats.id))
  yield* write(
    transaction,
    lost.flatMap((chat) =>
      chat.savedAt
        ? [
            {
              sessionId: chat.id,
              senderId: chat.createdBy,
              continues: false,
              note: { type: "messagesLost", after: DateTime.fromDateUnsafe(chat.savedAt) },
            },
          ]
        : [],
    ),
  )
  yield* transaction.update(chats).set({ held_seq: null }).where(ofThis)
})

// oxlint-disable-next-line ren/no-comments -- A shutdown is a person's wish: no chat continues by itself after it.
export const dropContinuing = (transaction: Database.Transaction, brainId: Brain.ID) =>
  transaction
    .delete(notes)
    .where(and(notes.continues, inArray(notes.session_id, ofBrain(transaction, brainId))))
    .returning({ sessionId: notes.session_id, senderId: notes.sender_id })

// oxlint-disable-next-line ren/no-comments -- The brain that stopped names the chats whose turn it cut off. These continue, and a chat that finished its turn does not.
export const continueOnly = Effect.fn("SessionNotes.continueOnly")(function* (
  transaction: Database.Transaction,
  brainId: Brain.ID,
  sessionIds: ReadonlyArray<Session.ID>,
) {
  yield* transaction
    .delete(notes)
    .where(
      and(
        notes.continues,
        isUndecided,
        inArray(notes.session_id, ofBrain(transaction, brainId)),
        notInArray(notes.session_id, [...sessionIds]),
      ),
    )
  const cutOff = yield* transaction
    .select({ id: chats.id, createdBy: chats.created_by, losesFiles, turn })
    .from(chats)
    .innerJoin(brains, eq(brains.id, chats.brain_id))
    .where(and(eq(chats.brain_id, brainId), isNull(chats.parent_id), inArray(chats.id, [...sessionIds])))
  yield* write(
    transaction,
    cutOff.map((chat) => ({
      sessionId: chat.id,
      senderId: chat.createdBy,
      continues: true,
      note: {
        type: "brainReplaced",
        stoppedSubagents: [],
        isFilesLost: chat.losesFiles,
        ...(chat.turn && { turn: chat.turn }),
      },
    })),
  )
  yield* decide(transaction, brainId)
})

// oxlint-disable-next-line ren/no-comments -- A chat whose note from the first loss still waits was cut off by both losses. Its new turn can be what stops the machine, so it must not start a third time.
const stopTurns = Effect.fnUntraced(function* (transaction: Database.Transaction, brainId: Brain.ID) {
  const busy = yield* busyOf(transaction, brainId)
  const waiting = yield* dropContinuing(transaction, brainId)
  const found = new Map(
    [
      ...waiting,
      ...busy.flatMap((chat) => (chat.isRoot ? [{ sessionId: chat.id, senderId: chat.createdBy }] : [])),
    ].map((chat) => [chat.sessionId, chat]),
  )
  yield* write(
    transaction,
    [...found.values()].map((chat) => ({
      sessionId: chat.sessionId,
      senderId: chat.senderId,
      continues: false,
      note: { type: "turnStopped", reason: "machineLostTwice" },
    })),
  )
  return waiting.map((chat) => chat.sessionId)
})

// oxlint-disable-next-line ren/no-comments -- A brain's machine is replaced: writes the notes of its busy chats and ends their turns. Call it in the transaction that raises the machine's generation or marks it replacing, after the machine's row is locked, so no late save of the old brain comes between. `isDecided`: the brain named the turns that it cut off, and continueOnly wrote them. What Ren saved last can be older, such as before a person stopped a turn. Returns the chats that ended.
export const interruptChats = Effect.fn("SessionNotes.interruptChats")(function* (
  transaction: Database.Transaction,
  brainId: Brain.ID,
  options: { readonly at: Date; readonly outcome: "interrupted" | "failed"; readonly isDecided?: boolean },
) {
  const waiting = options.outcome === "failed" ? yield* stopTurns(transaction, brainId) : []
  if (options.outcome === "interrupted" && !options.isDecided) {
    yield* noteBusyChats(transaction, brainId)
    yield* decide(transaction, brainId)
  }
  const ended = yield* OpenCodeStore.endBusyTurns(transaction, brainId, options.at, options.outcome, waiting)
  return ended.map((chat) => chat.id)
})

// oxlint-disable-next-line ren/no-comments -- Whether a chat of the brain waits to continue by itself. An archived one, or one of an archived space, does not.
export const isContinuing = (brainId: AnyPgColumn): SQL =>
  sql`exists (select 1 from ${notes} inner join ${chats} on ${chats.id} = ${notes.session_id} inner join ${spaces} on ${spaces.id} = ${chats.space_id} where ${chats.brain_id} = ${brainId} and ${notes.continues} and ${chats.archived_at} is null and ${spaces.archived_at} is null)`

export const waitsToContinue = (sessionId: AnyPgColumn): SQL =>
  sql`exists (select 1 from ${notes} where ${notes.session_id} = ${sessionId} and ${notes.continues})`

const decode = Schema.decodeUnknownOption(SessionNote.Info)

// oxlint-disable-next-line ren/no-comments -- Only for the generation that asks, and only while Ren neither stops nor replaces it: the old brain would take a note that is for the next one. The generation is read with the notes, because the caller was checked before.
const forCaller = (caller: Pick<CallingBrain["Service"], "brainId" | "generation">) =>
  and(
    eq(brains.id, caller.brainId),
    eq(machines.generation, caller.generation),
    ne(machines.phase, "replacing"),
    isNull(machines.stopping),
  )

export const waiting = Effect.fn("SessionNotes.waiting")(function* (
  db: Database.Interface["db"],
  caller: Pick<CallingBrain["Service"], "brainId" | "generation">,
) {
  const rows = yield* db
    .select({
      id: notes.id,
      sessionId: notes.session_id,
      senderId: sql<Auth.UserID>`coalesce(${notes.sender_id}, ${chats.created_by})`,
      note: notes.note,
      continues: notes.continues,
    })
    .from(notes)
    .innerJoin(chats, eq(chats.id, notes.session_id))
    .innerJoin(brains, eq(brains.id, chats.brain_id))
    .innerJoin(machines, eq(machines.id, brains.machine_id))
    // oxlint-disable-next-line ren/no-comments -- A turn goes on when the files of its chat are there.
    .where(and(forCaller(caller), not(isWorkPending)))
    .orderBy(asc(notes.created_at), asc(notes.id))
    .pipe(Effect.orDie)
  // oxlint-disable-next-line ren/no-comments -- A newer Ren can have written a note that this one does not know, before a revert.
  return rows.flatMap((row) =>
    Option.match(decode(row.note), {
      onNone: () => [],
      onSome: (note) => [{ ...row, note, ...SessionNote.describe(note) }],
    }),
  )
})

export const pendingOf = (row: Pick<typeof notes.$inferSelect, "id" | "note" | "continues">) =>
  Option.getOrUndefined(
    Option.map(decode(row.note), (note) => ({
      id: row.id,
      ...SessionNote.describe(note),
      note: encode(note),
      continues: row.continues,
    })),
  )

export const pullNote = (note: Effect.Success<ReturnType<typeof waiting>>[number]): PullNote => ({
  sessionId: note.sessionId,
  id: note.id,
  text: note.text,
  description: note.description,
  note: encode(note.note),
  continues: note.continues,
})

export const remove = (db: Pick<Database.Interface["db"], "delete">, ids: ReadonlyArray<SessionMessage.ID>) =>
  db.delete(notes).where(inArray(notes.id, [...ids]))

// oxlint-disable-next-line ren/no-comments -- Call it in the transaction of a save, after its messages and its inbox are written. A brain that dies before the save gets the note again.
export const acknowledge = (transaction: Database.Transaction, sessionId: Session.ID) => {
  const inbox = Database.Schema.opencode_inbox
  return transaction
    .delete(notes)
    .where(
      and(
        eq(notes.session_id, sessionId),
        or(
          inArray(
            sql`${notes.id}`,
            transaction.select({ id: messages.id }).from(messages).where(eq(messages.session_id, sessionId)),
          ),
          inArray(
            sql`${notes.id}`,
            transaction.select({ id: inbox.id }).from(inbox).where(eq(inbox.session_id, sessionId)),
          ),
        ),
      ),
    )
}

// oxlint-disable-next-line ren/no-comments -- A Ren from before session_note can still run during a deploy and mark chats. The note keeps the mark's message id, so the brain takes one of the two. A chat that something else holds waits for the next sweep, so this never waits for a replace that waits for it.
export const adoptMarks = (database: Database.Interface) =>
  database
    .transaction((transaction) =>
      Effect.gen(function* () {
        const marked = yield* transaction
          .select({
            id: chats.id,
            messageId: chats.continue_message_id,
            createdBy: chats.created_by,
            losesFiles,
          })
          .from(chats)
          .innerJoin(brains, eq(brains.id, chats.brain_id))
          .where(isNotNull(chats.continue_message_id))
          .for("update", { of: chats, skipLocked: true })
        if (marked.length === 0) return
        yield* write(
          transaction,
          marked.flatMap((chat) =>
            chat.messageId
              ? [
                  {
                    id: SessionMessage.ID.make(chat.messageId),
                    sessionId: chat.id,
                    senderId: chat.createdBy,
                    continues: true,
                    note: { type: "brainReplaced", stoppedSubagents: [], isFilesLost: chat.losesFiles },
                  },
                ]
              : [],
          ),
        )
        yield* transaction
          .update(chats)
          .set({ continue_message_id: null })
          .where(
            inArray(
              chats.id,
              marked.map((chat) => chat.id),
            ),
          )
      }),
    )
    .pipe(Effect.orDie, Effect.withSpan("SessionNotes.adoptMarks"))
