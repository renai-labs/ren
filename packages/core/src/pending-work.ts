export * as PendingWork from "./pending-work.js"

import { Database } from "@ren/db/database"
import type { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import { SessionHand } from "@ren/schema/session-hand"
import { and, eq, exists, inArray, isNotNull, isNull, notExists, or, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { DateTime, Duration, Effect, Option, Schema, Struct } from "effect"
import { DurableRunner } from "./durable-runner.js"
import { OpenCodeStore } from "./session/opencode-store.js"
import { SessionNotes } from "./session-notes.js"
import { StandardHand } from "./standard-hand.js"

const hands = Database.Schema.session_hand
const chats = Database.Schema.agent_session
const brains = Database.Schema.brain
const machines = Database.Schema.machine
const templates = Database.Schema.machine_template

type Client = Pick<Database.Transaction, "select">

// oxlint-disable-next-line ren/no-comments -- Moves the unpushed work of the chats of a machine from an earlier generation to this one. Here and not beside its handler, because the run of a machine starts it.
export const MoveRun = DurableRunner.make("WorkMoveRun", {
  payload: { machineId: Machine.ID, generation: Schema.Int, from: Schema.Int, epoch: Schema.Int },
  idempotencyKey: (payload) => `work:${payload.machineId}:${payload.generation}:${payload.from}:${payload.epoch}`,
})
export type Payload = typeof MoveRun.payloadSchema.Type

export const payloadOf = (
  machine: { readonly id: Machine.ID; readonly generation: number },
  from: Machine.Previous,
): Payload => ({ machineId: machine.id, generation: machine.generation, from: from.generation, epoch: from.epoch })

const isCurrent = eq(hands.state, "current")

// oxlint-disable-next-line ren/no-comments -- A chat that moved away without its files was told that they are still there, for this long.
const isLeft = and(eq(hands.state, "leaving"), sql`${hands.reserved_until} > now()`)

const next = alias(hands, "next")

// oxlint-disable-next-line ren/no-comments -- The rows of chats that have files on the machine. A chat that came back has one folder there, so its older row does not count.
const onMachine = (client: Client, place: Place) => {
  const isHere = (row: typeof hands | typeof next) =>
    place.brainId ? eq(row.placement, "colocated") : eq(row.machine_id, place.machineId)
  return client
    .select({ id: hands.id, sessionId: hands.session_id })
    .from(hands)
    .innerJoin(chats, eq(chats.id, hands.session_id))
    .where(
      and(
        isHere(hands),
        isNull(chats.archived_at),
        place.brainId ? eq(chats.brain_id, place.brainId) : undefined,
        or(
          isCurrent,
          and(
            isLeft,
            notExists(
              client
                .select({ id: next.id })
                .from(next)
                .where(and(eq(next.session_id, hands.session_id), eq(next.state, "current"), isHere(next))),
            ),
          ),
        ),
      ),
    )
}

// oxlint-disable-next-line ren/no-comments -- The top chats of a brain that have no row yet and work where their brain does, on its own machine.
const withoutRow = (client: Client, brainId: Brain.ID) =>
  client
    .select({ id: chats.id })
    .from(chats)
    .innerJoin(brains, eq(brains.id, chats.brain_id))
    .leftJoin(hands, and(eq(hands.session_id, chats.id), isCurrent))
    .where(
      and(
        eq(chats.brain_id, brainId),
        isNull(chats.parent_id),
        isNull(chats.archived_at),
        isNull(hands.id),
        sql`coalesce(${brains.hand} ->> 'placement', 'colocated') = 'colocated'`,
      ),
    )

export interface Place {
  readonly machineId: Machine.ID
  // oxlint-disable-next-line ren/no-comments -- For a brain's own machine.
  readonly brainId?: Brain.ID
}

export const hasChats = Effect.fnUntraced(function* (database: Database.Interface, place: Place) {
  const found = yield* onMachine(database.db, place).limit(1).pipe(Effect.orDie)
  if (found.length > 0 || !place.brainId) return found.length > 0
  return (yield* withoutRow(database.db, place.brainId).limit(1).pipe(Effect.orDie)).length > 0
})

// oxlint-disable-next-line ren/no-comments -- The waiting chats of a machine: of a hand, and of the brain whose own machine it is.
const waitingOn = (client: Client, machineId: Machine.ID) =>
  and(
    hands.is_work_pending,
    or(
      eq(hands.machine_id, machineId),
      and(
        eq(hands.placement, "colocated"),
        inArray(
          hands.session_id,
          client
            .select({ id: chats.id })
            .from(chats)
            .innerJoin(brains, eq(brains.id, chats.brain_id))
            .where(eq(brains.machine_id, machineId)),
        ),
      ),
    ),
  )

export const waiting = (client: Client, machineId: Machine.ID) =>
  client
    .select({
      handId: hands.id,
      sessionId: chats.id,
      brainId: chats.brain_id,
      askedAt: hands.reserved_until,
      activeAt: OpenCodeStore.state.updatedAt,
      isCurrent: sql<boolean>`${isCurrent}`,
      isContinuing: SessionNotes.hasContinuing(chats.id),
    })
    .from(hands)
    .innerJoin(chats, eq(chats.id, hands.session_id))
    .leftJoin(OpenCodeStore.chat, OpenCodeStore.join)
    .where(waitingOn(client, machineId))

// oxlint-disable-next-line ren/no-comments -- The machine of a hand. A hand on the brain's own machine names none.
const machineOf = sql<Machine.ID | null>`case when ${hands.placement} = 'colocated' then ${brains.machine_id} else ${hands.machine_id} end`

const tellLeft = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  sessionIds: ReadonlyArray<Session.ID>,
  machineId: Machine.ID,
) {
  if (sessionIds.length === 0) return
  const from = (yield* transaction
    .select({ name: templates.name })
    .from(machines)
    .leftJoin(templates, eq(templates.id, machines.template_id))
    .where(and(eq(machines.id, machineId), eq(machines.kind, "hand")))).at(0)
  const left = yield* transaction
    .select({ sessionId: chats.id, senderId: chats.created_by })
    .from(chats)
    .where(inArray(chats.id, [...sessionIds]))
  yield* SessionNotes.noteLeftFiles(
    transaction,
    left.map((chat) => ({
      sessionId: chat.sessionId,
      senderId: chat.senderId,
      from: from ? (from.name ?? StandardHand.name) : "Space device",
    })),
  )
})

export type Outcome = SessionNotes.Outcome | { readonly work: "nothing" }

// oxlint-disable-next-line ren/no-comments -- Ends the wait of these hands and tells their chats what happened to the files. `nothing`: there were none. A chat that works elsewhere was told that its files are still there, so it hears only when they are gone.
export const settle = Effect.fn("PendingWork.settle")(function* (
  transaction: Database.Transaction,
  machineId: Machine.ID,
  handIds: ReadonlyArray<string>,
  outcome: Outcome,
) {
  if (handIds.length === 0) return
  const ids = handIds.map((id) => SessionHand.ID.make(id))
  const settled = yield* transaction
    .update(hands)
    .set({ is_work_pending: false })
    .where(inArray(hands.id, ids))
    .returning({ id: hands.id, sessionId: hands.session_id, state: hands.state })
  if (outcome.work === "nothing") return
  yield* SessionNotes.noteReplacedHand(
    transaction,
    settled.flatMap((hand) => (hand.state === "current" ? [hand.sessionId] : [])),
    outcome,
  )
  if (outcome.work === "lost")
    yield* tellLeft(
      transaction,
      settled.flatMap((hand) => (hand.state === "leaving" ? [hand.sessionId] : [])),
      machineId,
    )
})

// oxlint-disable-next-line ren/no-comments -- The work that an earlier machine kept for these chats is gone. A chat can have moved away since then.
export const loseHeld = Effect.fn("PendingWork.loseHeld")(function* (
  transaction: Database.Transaction,
  machineId: Machine.ID,
  held: ReadonlyArray<string>,
  options: { readonly hasEnded?: true } = {},
) {
  if (held.length === 0) return
  const ids = held.map((id) => Session.ID.make(id))
  const here = new Set(
    (yield* transaction
      .select({ sessionId: chats.id })
      .from(hands)
      .innerJoin(chats, eq(chats.id, hands.session_id))
      .innerJoin(brains, eq(brains.id, chats.brain_id))
      .where(and(isCurrent, inArray(chats.id, ids), sql`${machineOf} = ${machineId}`))).map((chat) => chat.sessionId),
  )
  yield* SessionNotes.noteReplacedHand(transaction, [...here], { work: "lost", ...options })
  yield* tellLeft(
    transaction,
    ids.filter((id) => !here.has(id)),
    machineId,
  )
})

// oxlint-disable-next-line ren/no-comments -- What a chat is told each time that its work stays on an earlier machine or waits there again: 7 days from then.
export const keptUntil = Effect.map(DateTime.now, (now) =>
  DateTime.formatIso(DateTime.addDuration(now, Duration.days(7))),
)

// oxlint-disable-next-line ren/no-comments -- A person tries again to get the work that an earlier machine still keeps. Not while the chat works: the folder that it has now gets another name when the files arrive.
export const retry = Effect.fn("PendingWork.retry")(function* (
  transaction: Database.Transaction,
  sessionId: Session.ID,
) {
  const hand = (yield* transaction
    .select({
      id: hands.id,
      machineId: machineOf,
      isBusy: OpenCodeStore.isBusy(chats.id),
      isWaiting: hands.is_work_pending,
    })
    .from(hands)
    .innerJoin(chats, eq(chats.id, hands.session_id))
    .innerJoin(brains, eq(brains.id, chats.brain_id))
    .where(and(eq(hands.session_id, sessionId), isCurrent))).at(0)
  if (!hand?.machineId || hand.isBusy || hand.isWaiting) return Option.none<Payload>()
  const machine = (yield* transaction.select().from(machines).where(eq(machines.id, hand.machineId)).for("update")).at(
    0,
  )
  const from = machine?.kept.find((each) => each.held.includes(sessionId))
  // oxlint-disable-next-line ren/no-comments -- One machine at a time gives work: a replace moves the newer work first.
  if (!machine || !from || machine.previous || machine.phase !== "ready" || machine.stopping)
    return Option.none<Payload>()
  const next = Struct.assign(from, {
    epoch: from.epoch + 1,
    triedMs: 0,
    beatAt: null,
    until: yield* keptUntil,
    moving: [...from.moving, sessionId],
    held: from.held.filter((id) => id !== sessionId),
  })
  yield* transaction
    .update(machines)
    .set({ kept: machine.kept.map((each) => (each === from ? next : each)) })
    .where(eq(machines.id, machine.id))
  yield* transaction.update(hands).set({ is_work_pending: true }).where(eq(hands.id, hand.id))
  return Option.some(payloadOf(machine, next))
})

// oxlint-disable-next-line ren/no-comments -- The machine of today has newer work than a kept one, and moves first. A person can ask for the older work again after that.
const stopRetries = Effect.fnUntraced(function* (transaction: Database.Transaction, machineId: Machine.ID) {
  const kept =
    (yield* transaction.select({ kept: machines.kept }).from(machines).where(eq(machines.id, machineId))).at(0)?.kept ??
    []
  if (kept.every((each) => each.moving.length === 0)) return
  yield* transaction
    .update(machines)
    .set({
      kept: kept.map((each) => Struct.assign(each, { moving: [], beatAt: null, held: [...each.held, ...each.moving] })),
    })
    .where(eq(machines.id, machineId))
})

interface Sources {
  readonly previous: Machine.Previous | null
  readonly kept: ReadonlyArray<Machine.Previous>
}

const sourcesOf = (machine: Sources) => [...(machine.previous ? [machine.previous] : []), ...machine.kept]

const mapSources = (machine: Sources, change: (source: Machine.Previous) => Machine.Previous): Sources => ({
  previous: machine.previous && change(machine.previous),
  kept: machine.kept.map(change),
})

// oxlint-disable-next-line ren/no-comments -- What the earlier machines know after the work of a chat on one of them, `from`, is settled. Work that had arrived there from a still older one went on with it, or is lost with it: then the older one has the last copy, and a person can ask for it.
export const settledIn = (
  machine: Sources & { readonly generation: number },
  sessionId: Session.ID,
  from: number,
  outcome: Outcome,
): Sources =>
  mapSources(machine, (source) => {
    const others = (source.arrived ?? []).filter((each) => each.sessionId !== sessionId)
    const arrived = [...others, { sessionId, generation: machine.generation }]
    if (source.generation !== from) {
      const isCarried = source.arrived?.some((each) => each.sessionId === sessionId && each.generation === from)
      if (!isCarried || outcome.work === "kept") return source
      return outcome.work === "lost"
        ? Struct.assign(source, { arrived: others, held: [...new Set([...source.held, sessionId])] })
        : Struct.assign(source, { arrived })
    }
    const isHeld = outcome.work === "kept" || (outcome.work === "moved" && Boolean(outcome.leftBehind?.length))
    return Struct.assign(source, {
      moving: source.moving.filter((id) => id !== sessionId),
      held: [...source.held.filter((id) => id !== sessionId), ...(isHeld ? [sessionId] : [])],
      ...(outcome.work === "moved" && { arrived }),
    })
  })

// oxlint-disable-next-line ren/no-comments -- An earlier machine is gone, and work that had arrived there from a still older one with it.
export const lostWith = (machine: Sources, generation: number) =>
  mapSources(machine, (source) => {
    const lost = (source.arrived ?? []).filter((each) => each.generation === generation)
    if (lost.length === 0) return source
    return Struct.assign(source, {
      arrived: source.arrived?.filter((each) => !lost.includes(each)) ?? [],
      held: [...new Set([...source.held, ...lost.map((each) => each.sessionId)])],
    })
  })

// oxlint-disable-next-line ren/no-comments -- The machine where this work had arrived is lost. The newest of the earlier machines that still has it gives it again, and an older version waits for a person.
const sendAgain = Effect.fnUntraced(function* (transaction: Database.Transaction, place: Place) {
  const machine = (yield* transaction
    .select({ previous: machines.previous, kept: machines.kept })
    .from(machines)
    .where(eq(machines.id, place.machineId))).at(0)
  if (!machine) return
  const known = new Set(sourcesOf(machine).map((source) => source.generation))
  const lostOf = (source: Machine.Previous) =>
    (source.arrived ?? []).flatMap((each) => (known.has(each.generation) ? [] : [each.sessionId]))
  if (sourcesOf(machine).every((source) => lostOf(source).length === 0)) return
  const here = new Map((yield* onMachine(transaction, place)).map((hand) => [String(hand.sessionId), hand.id]))
  const generations = sourcesOf(machine)
    .toSorted((one, other) => other.generation - one.generation)
    .map((source) => ({ generation: source.generation, lost: lostOf(source) }))
  // oxlint-disable-next-line ren/no-comments -- One machine at a time gives work: what a kept one has waits while the last one moves.
  const givesAgain = (source: Machine.Previous, id: string) =>
    here.has(id) &&
    (!machine.previous || source.generation === machine.previous.generation) &&
    generations.find((each) => each.lost.includes(id))?.generation === source.generation
  const again = new Set(sourcesOf(machine).flatMap((source) => lostOf(source).filter((id) => givesAgain(source, id))))
  const until = yield* keptUntil
  const next = mapSources(machine, (source) => {
    const lost = lostOf(source)
    if (lost.length === 0) return source
    const moving = lost.filter((id) => givesAgain(source, id))
    const known = Struct.assign(source, {
      until: source.until && until,
      arrived: (source.arrived ?? []).filter((each) => !lost.includes(each.sessionId)),
      held: [
        ...source.held.filter((id) => !lost.includes(id)),
        ...lost.filter((id) => here.has(id) && !moving.includes(id)),
      ],
    })
    // oxlint-disable-next-line ren/no-comments -- The last machine moves the work of every chat that waits.
    if (moving.length === 0 || source.generation === machine.previous?.generation) return known
    return Struct.assign(known, {
      moving: [...source.moving, ...moving],
      epoch: source.epoch + 1,
      triedMs: 0,
      beatAt: null,
    })
  })
  yield* transaction.update(machines).set(next).where(eq(machines.id, place.machineId))
  const older = new Set(generations.flatMap((each) => each.lost.filter((id) => here.has(id) && !again.has(id))))
  yield* SessionNotes.noteReplacedHand(
    transaction,
    [...older].map((id) => Session.ID.make(id)),
    { work: "kept" },
  )
  const waits = [...again].flatMap((id) => here.get(id) ?? [])
  if (waits.length > 0) yield* transaction.update(hands).set({ is_work_pending: true }).where(inArray(hands.id, waits))
})

// oxlint-disable-next-line ren/no-comments -- In the transaction that changes a machine: the chats wait from the moment that the old machine is kept for them, and stop waiting when it is not any more.
export const follow = Effect.fn("PendingWork.follow")(function* (
  transaction: Database.Transaction,
  place: Place,
  row: { readonly previous: Machine.Previous | null; readonly generation: number },
  values: {
    readonly previous?: Machine.Previous | null
    readonly generation?: number
    readonly phase?: Machine.Phase
  },
) {
  const before = row.previous
  if ((values.generation ?? row.generation) !== row.generation && values.phase !== "stopped")
    yield* sendAgain(transaction, place)
  if (!("previous" in values)) return
  if (!values.previous) {
    if (!before) return
    // oxlint-disable-next-line ren/no-comments -- The machine is stopped or not used any more, and everything on it goes.
    const left = yield* waiting(transaction, place.machineId)
    yield* settle(
      transaction,
      place.machineId,
      left.map((chat) => chat.handId),
      { work: "lost" },
    )
    yield* loseHeld(transaction, place.machineId, before.held)
    return
  }
  if (before) return
  yield* stopRetries(transaction, place.machineId)
  const added = place.brainId ? yield* withoutRow(transaction, place.brainId) : []
  if (added.length > 0)
    yield* transaction
      .insert(hands)
      .values(
        added.map((chat) => ({ id: SessionHand.ID.create(), session_id: chat.id, placement: "colocated" as const })),
      )
      .onConflictDoNothing({ target: hands.session_id, where: sql`${hands.state} = 'current'` })
  const found = yield* onMachine(transaction, place)
  if (found.length === 0) return
  const marked = yield* transaction
    .update(hands)
    .set({ is_work_pending: true })
    .where(
      inArray(
        hands.id,
        found.map((hand) => hand.id),
      ),
    )
    .returning({ sessionId: hands.session_id, state: hands.state })
  yield* SessionNotes.keepFiles(
    transaction,
    marked.flatMap((hand) => (hand.state === "current" ? [hand.sessionId] : [])),
  )
})

// oxlint-disable-next-line ren/no-comments -- Chats that wait for a machine that keeps nothing for them: an older server can have deleted or stopped it.
export const orphans = (client: Client) =>
  client
    .select({ id: hands.id, machineId: sql<Machine.ID>`coalesce(${machineOf}, '')` })
    .from(hands)
    .innerJoin(chats, eq(chats.id, hands.session_id))
    .innerJoin(brains, eq(brains.id, chats.brain_id))
    .where(
      and(
        hands.is_work_pending,
        sql`not ${exists(
          client
            .select({ id: machines.id })
            .from(machines)
            .where(
              and(
                or(
                  isNotNull(machines.previous),
                  sql`exists (select 1 from jsonb_array_elements(${machines.kept}) earlier where earlier.value -> 'moving' ? ${hands.session_id})`,
                ),
                sql`${machines.id} = ${machineOf}`,
              ),
            ),
        )}`,
      ),
    )
