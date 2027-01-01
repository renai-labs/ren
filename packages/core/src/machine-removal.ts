export * as MachineRemoval from "./machine-removal.js"

import { Database } from "@ren/db/database"
import { Identifier } from "@ren/schema/identifier"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import { and, eq, gt, inArray, isNull, type SQL } from "drizzle-orm"
import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core"
import type { PgTable } from "drizzle-orm/pg-core"
import { Clock, Duration, Effect, Option, type Schema } from "effect"
import type { MachineProvider } from "./machine-provider.js"

const machines = Database.Schema.machine
const hands = Database.Schema.session_hand
const chats = Database.Schema.agent_session
const brains = Database.Schema.brain
const spaces = Database.Schema.space
const moves = Database.Schema.session_move

type Client = Pick<Database.Transaction, "select">

// oxlint-disable-next-line ren/no-comments -- One machine at its provider. `id` is the one of its labels: a machine from before the machine table has its old id there for ever, also when its row forgot it.
export interface Labelled {
  readonly kind: Machine.Kind
  readonly id: string
  readonly generation: number
  // oxlint-disable-next-line ren/no-comments -- Whose machine it is, if the caller knows. After a row is deleted, another space can have a new one with its ID, which says nothing about this machine.
  readonly owner?: Owner | undefined
  // oxlint-disable-next-line ren/no-comments -- The provider that has it, if the caller found it there.
  readonly provider?: string | null | undefined
}

type Owner = Pick<typeof Database.Schema.machine.$inferSelect, "organization_id" | "space_id">

export interface Reason {
  readonly text: string
  // oxlint-disable-next-line ren/no-comments -- No case that Ren knows, so somebody must look at it.
  readonly isUnknown?: boolean
}

const has = (client: Client, table: PgTable, where: SQL | undefined) =>
  client
    .select()
    .from(table)
    .where(where)
    .limit(1)
    .pipe(Effect.map((rows) => rows.length > 0))

const isWaitedFor = Effect.fnUntraced(function* (client: Client, id: Machine.ID) {
  if (yield* has(client, hands, and(eq(hands.machine_id, id), hands.is_work_pending))) return true
  const own = yield* client
    .select({ id: hands.id })
    .from(hands)
    .innerJoin(chats, eq(chats.id, hands.session_id))
    .innerJoin(brains, eq(brains.id, chats.brain_id))
    .where(and(eq(brains.machine_id, id), eq(hands.placement, "colocated"), hands.is_work_pending))
    .limit(1)
  return own.length > 0
})

const isHeld = (client: Client, held: ReadonlyArray<string>) =>
  has(
    client,
    chats,
    and(
      isNull(chats.archived_at),
      inArray(
        chats.id,
        held.map((id) => Session.ID.make(id)),
      ),
    ),
  )

const stays = (reason: Reason) => Option.some(reason)

// oxlint-disable-next-line ren/no-comments -- The chats that still need an earlier machine: their work has to move, could not move, or arrived on a machine that is not the one of today. Only one that owes nothing may go.
export const owedBy = (earlier: Machine.Previous, generation: number) => [
  ...new Set([
    ...earlier.moving,
    ...earlier.held,
    ...(earlier.arrived ?? []).flatMap((each) => (each.generation === generation ? [] : [each.sessionId])),
  ]),
]

// oxlint-disable-next-line ren/no-comments -- A run that said nothing for this long is lost, and the next one takes its place.
const runIsLostAfter = Duration.toMillis(Duration.minutes(3))

export const hasRun = (earlier: Machine.Previous, now: number) =>
  Boolean(earlier.beatAt && now - Date.parse(earlier.beatAt) <= runIsLostAfter)

const whyKept = Effect.fnUntraced(function* (
  client: Client,
  kept: Machine.Previous,
  generation: number,
  now: number,
  options: { readonly tellsChats?: boolean },
): Effect.fn.Return<Option.Option<Reason>, EffectDrizzleQueryError> {
  if (hasRun(kept, now)) return stays({ text: "its work moves again" })
  if (!(yield* isHeld(client, owedBy(kept, generation)))) return Option.none()
  if (!kept.until) return stays({ text: "it is kept without a date", isUnknown: true })
  if (Date.parse(kept.until) > now) return stays({ text: `it keeps the work of chats until ${kept.until}` })
  return options.tellsChats ? Option.none() : stays({ text: "its chats must hear first that their work goes" })
})

const whyUsed = Effect.fnUntraced(function* (
  client: Client,
  row: typeof machines.$inferSelect,
  now: number,
): Effect.fn.Return<Option.Option<Reason>, EffectDrizzleQueryError> {
  if (row.previous || row.kept.length > 0) return stays({ text: "an earlier machine of it still has work" })
  if (yield* isWaitedFor(client, row.id)) return stays({ text: "a chat waits for its files" })
  if (row.kind === "brain") {
    const awake = yield* client
      .select({ id: chats.id })
      .from(chats)
      .innerJoin(brains, eq(brains.id, chats.brain_id))
      .innerJoin(spaces, eq(spaces.id, brains.space_id))
      .where(and(eq(brains.machine_id, row.id), isNull(chats.archived_at), isNull(spaces.archived_at)))
      .limit(1)
    return awake.length > 0 ? stays({ text: "its brain has chats" }) : Option.none()
  }
  if (yield* has(client, hands, and(eq(hands.machine_id, row.id), gt(hands.reserved_until, new Date(now)))))
    return stays({ text: "a chat has a place on it" })
  if (yield* has(client, moves, and(eq(moves.to_machine_id, row.id), isNull(moves.failed_at))))
    return stays({ text: "a chat moves to it" })
  return Option.none()
})

// oxlint-disable-next-line ren/no-comments -- A create that began at another provider can leave a second machine of the same generation there. An older server stores the provider only once the machine is made, so a row without one says nothing about it.
const isAtOtherProvider = (row: typeof machines.$inferSelect, labelled: Labelled) =>
  labelled.generation === row.generation &&
  Boolean(labelled.provider && row.provider && row.provider !== labelled.provider)

const isOf = (row: typeof machines.$inferSelect, labelled: Labelled) =>
  row.kind === labelled.kind &&
  !isAtOtherProvider(row, labelled) &&
  (!labelled.owner ||
    (row.organization_id === labelled.owner.organization_id && row.space_id === labelled.owner.space_id))

// oxlint-disable-next-line ren/no-comments -- The one place that decides whether a machine must stay, for everything that destroys one: a machine has files that exist nowhere else. No reason: it may go. `endsRow`: the caller gives up the machine that the row has today, and not only one that the row does not use any more. `tellsChats`: the caller tells the chats of a kept machine whose date is over, in the same transaction.
export const whyNot = Effect.fn("MachineRemoval.whyNot")(function* (
  client: Client,
  labelled: Labelled,
  options: { readonly endsRow?: boolean; readonly tellsChats?: boolean } = {},
): Effect.fn.Return<Option.Option<Reason>> {
  const id = Machine.ID.make(`mch_${Identifier.suffix(labelled.id)}`)
  const now = yield* Clock.currentTimeMillis
  const row = (yield* client.select().from(machines).where(eq(machines.id, id)).pipe(Effect.orDie)).at(0)
  if (!row || !isOf(row, labelled)) return Option.none()
  if (labelled.generation > row.generation)
    return stays({ text: `Ren knows only its generations up to ${row.generation}`, isUnknown: true })
  if (labelled.generation === row.generation)
    return options.endsRow
      ? yield* whyUsed(client, row, now).pipe(Effect.orDie)
      : stays({ text: "it is the machine that Ren uses now" })
  const kept = row.kept.find((each) => each.generation === labelled.generation)
  if (kept) return yield* whyKept(client, kept, row.generation, now, options).pipe(Effect.orDie)
  if (row.previous?.generation !== labelled.generation) return Option.none()
  if (yield* isWaitedFor(client, id).pipe(Effect.orDie)) return stays({ text: "chats wait for the files on it" })
  if (yield* isHeld(client, owedBy(row.previous, row.generation)).pipe(Effect.orDie))
    return stays({ text: "it has work that could not move" })
  return Option.none()
})

// oxlint-disable-next-line ren/no-comments -- Destroys a machine that nothing needs. False: it stays. Only the shutdown of a space goes past the question, because a person asked for the end of everything there.
export const destroy = Effect.fn("MachineRemoval.destroy")(function* (
  database: Database.Interface,
  life: MachineProvider.Managed<Schema.Json, Schema.Json>,
  machine: Labelled & { readonly binding: Schema.Json },
  options: { readonly isShutdown?: boolean } = {},
) {
  const reason = options.isShutdown ? Option.none() : yield* whyNot(database.db, machine)
  if (Option.isSome(reason)) {
    const message = `The machine ${machine.id} of generation ${machine.generation} stays: ${reason.value.text}`
    yield* reason.value.isUnknown ? Effect.logWarning(message) : Effect.logDebug(message)
    return false
  }
  yield* life.destroy(machine.binding)
  return true
})

// oxlint-disable-next-line ren/no-comments -- Ends the row of a hand that nothing needs, in the transaction of the caller. Its machine can be destroyed after the commit: a crash in between leaves it to the daily cleanup.
export const forget = Effect.fn("MachineRemoval.forget")(function* (
  transaction: Database.Transaction,
  id: Machine.ID,
  options: { readonly isShutdown?: boolean } = {},
) {
  const row = (yield* transaction
    .select()
    .from(machines)
    .where(and(eq(machines.id, id), eq(machines.kind, "hand")))
    .for("update")).at(0)
  if (!row) return
  if (!options.isShutdown && Option.isSome(yield* whyNot(transaction, row, { endsRow: true }))) return
  yield* transaction.delete(machines).where(eq(machines.id, id))
  return row
})
