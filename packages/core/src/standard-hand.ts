export * as StandardHand from "./standard-hand.js"

import { Database } from "@ren/db/database"
import { MachineProvider } from "@ren/schema/machine-provider"
import type { SessionHand } from "@ren/schema/session-hand"
import { and, eq, gt, inArray, isNull, or } from "drizzle-orm"
import { Effect, Layer, Option, Schedule } from "effect"
import { Machines } from "./machines.js"

type Registry = Machines.Providers

const spaces = Database.Schema.space
const chats = Database.Schema.agent_session
const brains = Database.Schema.brain
const machines = Database.Schema.machine
const hands = Database.Schema.session_hand

// oxlint-disable-next-line ren/no-comments -- Whether this Ren can make its standard machine.
export const isAvailable = (registry: Registry) => Option.isSome(registry.standardHand)

export const name = "Ren cloud device"

export const missing =
  "This Ren has no standard machine, so the chats have no file and shell tools. Pick a machine of a template."

// oxlint-disable-next-line ren/no-comments -- What the brains of a provider can use as a hand. Null is the deployment's own provider, and a Ren that runs brains on Cloudflare has none. None: this Ren does not know the provider, so nobody may change the hands of its brains.
export const brainKindOf = (registry: Registry, provider: string | null): Option.Option<MachineProvider.BrainKind> =>
  Option.match(provider ? Machines.brain(registry, provider) : registry.defaultBrain, {
    onNone: () => (provider ? Option.none() : Option.some("NeedsHand")),
    onSome: (found) => Option.some(found.brain._tag),
  })

// oxlint-disable-next-line ren/no-comments -- A brain that needs a hand never runs without one: what it cannot use reads as the standard machine.
export const placementFor = (kind: Option.Option<MachineProvider.BrainKind>, placement: MachineProvider.Placement) =>
  Option.exists(kind, (found) => !MachineProvider.handChoices(found).includes(placement))
    ? ("standard" as const)
    : placement

// oxlint-disable-next-line ren/no-comments -- What a space stores for a hand. Where the standard machine is the default of a space that names no provider, the space stores no choice: it reads the same, and when the deployment goes back to brains with their own machine, those machines and their files stay.
export const storedFor = (
  registry: Registry,
  brainProvider: string | null,
  hand: SessionHand.Choice,
): SessionHand.Choice =>
  hand.placement === "standard" && !brainProvider && Option.contains(brainKindOf(registry, null), "NeedsHand")
    ? { placement: "colocated" }
    : hand

// oxlint-disable-next-line ren/no-comments -- What a brain that needs a hand cannot use.
export const unusable = ["none", "colocated"] as const

const batch = 500

// oxlint-disable-next-line ren/no-comments -- Stores the standard machine for each chat whose brain needs a hand and that has none, or names the brain's own machine, and for each such space that names its provider (`storedFor`). Ren reads them that way already, so this can stop anywhere and run on several servers. A chat that an older server next to this one starts later gets its machine at the next pull of its brain (`SpaceCompute.giveHands`). A chat whose brain still runs on a machine of its own keeps it, with its files.
export const store = Effect.gen(function* () {
  const database = yield* Database.Service
  const registry = yield* Machines.Registry
  if (!isAvailable(registry)) return { chats: 0, spaces: 0 }
  const needsHand = (provider: string | null) => Option.contains(brainKindOf(registry, provider), "NeedsHand")
  const ids = Machines.brains(registry)
    .map((provider) => provider.id)
    .filter(needsHand)
  const isDefault = needsHand(null)
  const isNamed = inArray(spaces.brain_provider, ids)
  if (ids.length === 0 && !isDefault) return { chats: 0, spaces: 0 }

  const ofSpace = or(isNamed, isDefault ? isNull(spaces.brain_provider) : undefined)
  const isWaitingChat = and(
    eq(hands.state, "current"),
    inArray(hands.placement, unusable),
    ofSpace,
    or(isNull(machines.provider), inArray(machines.provider, ids)),
  )
  // oxlint-disable-next-line ren/no-comments -- The rows of a batch lock in the order of their ids, so two servers wait for each other and never deadlock. The second one finds nothing left to change.
  const each = Effect.fnUntraced(function* <Id extends string>(
    after: (id: Id | undefined) => Effect.Effect<ReadonlyArray<Id>, unknown>,
    change: (ids: ReadonlyArray<Id>) => Effect.Effect<number, unknown>,
  ) {
    let changed = 0
    let found = yield* after(undefined)
    while (found.length > 0) {
      changed += yield* change(found)
      found = yield* after(found.at(-1))
    }
    return changed
  })

  const storedChats = yield* each(
    (id: (typeof hands.$inferSelect)["id"] | undefined) =>
      database.db
        .select({ id: hands.id })
        .from(hands)
        .innerJoin(chats, eq(chats.id, hands.session_id))
        .innerJoin(spaces, eq(spaces.id, chats.space_id))
        .innerJoin(brains, eq(brains.id, chats.brain_id))
        .innerJoin(machines, eq(machines.id, brains.machine_id))
        .where(and(isWaitingChat, id && gt(hands.id, id)))
        .orderBy(hands.id)
        .limit(batch)
        .pipe(Effect.map((rows) => rows.map((row) => row.id))),
    (found) =>
      database.db.transaction((transaction) =>
        Effect.gen(function* () {
          const locked = yield* transaction
            .select({ id: hands.id })
            .from(hands)
            .innerJoin(chats, eq(chats.id, hands.session_id))
            .innerJoin(spaces, eq(spaces.id, chats.space_id))
            .innerJoin(brains, eq(brains.id, chats.brain_id))
            .innerJoin(machines, eq(machines.id, brains.machine_id))
            .where(and(inArray(hands.id, [...found]), isWaitingChat))
            .orderBy(hands.id)
            .for("no key update", { of: hands })
          if (locked.length === 0) return 0
          yield* transaction
            .update(hands)
            .set({ placement: "standard", template_id: null })
            .where(
              inArray(
                hands.id,
                locked.map((row) => row.id),
              ),
            )
          return locked.length
        }),
      ),
  )
  const storedSpaces = yield* each(
    (id: (typeof spaces.$inferSelect)["id"] | undefined) =>
      database.db
        .select({ id: spaces.id })
        .from(spaces)
        .where(and(inArray(spaces.hand_placement, unusable), isNamed, id && gt(spaces.id, id)))
        .orderBy(spaces.id)
        .limit(batch)
        .pipe(Effect.map((rows) => rows.map((row) => row.id))),
    (found) =>
      database.db.transaction((transaction) =>
        Effect.gen(function* () {
          const locked = yield* transaction
            .select({ id: spaces.id })
            .from(spaces)
            .where(and(inArray(spaces.id, [...found]), inArray(spaces.hand_placement, unusable), isNamed))
            .orderBy(spaces.id)
            .for("no key update")
          if (locked.length === 0) return 0
          yield* transaction
            .update(spaces)
            .set({ hand_placement: "standard", hand_template_id: null })
            .where(
              inArray(
                spaces.id,
                locked.map((row) => row.id),
              ),
            )
          return locked.length
        }),
      ),
  )
  return { chats: storedChats, spaces: storedSpaces }
}).pipe(Effect.withSpan("StandardHand.store"))

// oxlint-disable-next-line ren/no-comments -- Runs `store` at each start of Ren, beside its first requests.
export const layer = Layer.effectDiscard(
  store.pipe(
    Effect.retry({ times: 3, schedule: Schedule.exponential("5 seconds") }),
    Effect.flatMap((stored) =>
      stored.chats + stored.spaces > 0
        ? Effect.logInfo(`${stored.chats} chats and ${stored.spaces} spaces now have Ren's standard machine`)
        : Effect.void,
    ),
    Effect.catchCause((cause) =>
      Effect.logError("The chats without a hand were not stored; the next start tries again", cause),
    ),
    Effect.forkScoped,
  ),
)
