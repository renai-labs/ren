export * as SpaceCompute from "./space-compute.js"

import { Database } from "@ren/db/database"
import type { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import type { SessionHand } from "@ren/schema/session-hand"
import type { Space } from "@ren/schema/space"
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm"
import { Context, Effect, Layer, Option, Struct } from "effect"
import { BrainPlace } from "./brain-place.js"
import { HandChoices } from "./hand-choices.js"
import { Hands } from "./hands.js"
import { MachineRows } from "./machine-rows.js"
import { Machines } from "./machines.js"
import { StandardHand } from "./standard-hand.js"

// oxlint-disable-next-line ren/no-comments -- What a brain's start or wake does with the space's settings: apply them to the running machine, or replace the machine first because it cannot run them.
export type Plan = { readonly _tag: "Apply" } | { readonly _tag: "Replace"; readonly reason: string }

// oxlint-disable-next-line ren/no-comments -- The machine a brain runs on now. None for a new machine, or a brain with no machine of its own, such as one on Cloudflare: either runs the desired settings as they are.
export interface Running {
  readonly provider: string | null
  // oxlint-disable-next-line ren/no-comments -- An older Ren made the machine for a brain whose chats all ran their tools elsewhere, so it has no executor and cannot be the hand of a chat.
  readonly hasNoHand: boolean
}

export const plan = (machine: Option.Option<Running>, provider: string | null): Plan => {
  if (Option.isNone(machine)) return { _tag: "Apply" }
  const running = machine.value
  if (running.provider && provider && running.provider !== provider)
    return { _tag: "Replace", reason: `the brain provider changed from ${running.provider} to ${provider}` }
  return running.hasNoHand
    ? { _tag: "Replace", reason: "its machine cannot run the tools of a chat" }
    : { _tag: "Apply" }
}

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- Applies the space's settings to the brain, in one transaction with the machine versions of its chats' hands, unless the plan is to replace its machine. No chat gets another hand.
  readonly applySettings: (
    brainId: Brain.ID,
    options: { readonly machine: "new" | "running" | "none" },
  ) => Effect.Effect<Plan, MachineRows.Contended>
  readonly check: (brainId: Brain.ID) => Effect.Effect<Plan>
  // oxlint-disable-next-line ren/no-comments -- Gives a hand to each chat of the brain that has none that works: the one that it used until now, if an older Ren started it, the default of the space, if an admin archived its machine template, or the standard machine, if its brain cannot use the one that it names.
  readonly giveHands: (brainId: Brain.ID) => Effect.Effect<void, MachineRows.Contended>
  // oxlint-disable-next-line ren/no-comments -- A number that changes when a chat of the brain gets another hand than the one it started with, or when the brain applies a new setting. A brain from before each chat had its own hand then drops its connections.
  readonly revision: (brainId: Brain.ID) => Effect.Effect<number>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/SpaceCompute") {}

const spaces = Database.Schema.space
const brains = Database.Schema.brain
const chats = Database.Schema.agent_session
const hands = Database.Schema.session_hand
const templates = Database.Schema.machine_template

const standard = { placement: "standard" } as const

const choiceOf = (applied: Space.AppliedHand): SessionHand.Choice =>
  applied.placement === "remote"
    ? { placement: "remote", machineTemplateId: applied.version.environmentTemplateId }
    : applied

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const handService = yield* Hands.Service
    const registry = yield* Machines.Registry

    const lockBrain = Effect.fnUntraced(function* (transaction: Database.Transaction, brainId: Brain.ID) {
      const brain = (yield* transaction
        .select({ spaceId: brains.space_id, machineId: brains.machine_id, hand: brains.hand })
        .from(brains)
        .where(eq(brains.id, brainId))
        .for("no key update")).at(0)
      if (!brain) return yield* Effect.die(new Error(`Brain ${brainId} does not exist`))
      return brain
    })

    // oxlint-disable-next-line ren/no-comments -- What the chats of the brain can use as a hand. Where the brain runs decides, not a newer setting of the space: a brain on its own machine keeps it, with its files, and one that names a platform needs hands, also when its space has machines.
    const kindOf = Effect.fnUntraced(function* (client: Pick<Database.Transaction, "select">, brainId: Brain.ID) {
      if (!StandardHand.isAvailable(registry)) return Option.none()
      const machine = Database.Schema.machine
      const found = (yield* client
        .select({ machine: machine.provider, space: spaces.brain_provider })
        .from(brains)
        .innerJoin(spaces, eq(spaces.id, brains.space_id))
        .leftJoin(machine, eq(machine.id, brains.machine_id))
        .where(eq(brains.id, brainId))).at(0)
      return StandardHand.brainKindOf(registry, found?.machine ?? found?.space ?? null)
    })

    // oxlint-disable-next-line ren/no-comments -- The top chats of the brain that have no hand, or one that is gone or that the brain cannot use. An older Ren next to this one can still write the last kind at any time.
    const withoutHand = (
      client: Pick<Database.Transaction, "select">,
      brainId: Brain.ID,
      kind: Effect.Success<ReturnType<typeof kindOf>>,
    ) => {
      const cannotUse = StandardHand.unusable.filter(
        (placement) => StandardHand.placementFor(kind, placement) === "standard",
      )
      return client
        .select({ id: chats.id, handId: hands.id, archived: templates.name, placement: hands.placement })
        .from(chats)
        .leftJoin(hands, and(eq(hands.session_id, chats.id), eq(hands.state, "current")))
        .leftJoin(templates, eq(templates.id, hands.template_id))
        .where(
          and(
            eq(chats.brain_id, brainId),
            isNull(chats.parent_id),
            or(
              isNull(hands.id),
              and(eq(hands.placement, "remote"), isNotNull(templates.archived_at)),
              inArray(hands.placement, cannotUse),
            ),
          ),
        )
    }

    const giveMissing = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      brainId: Brain.ID,
      brain: { readonly spaceId: Space.ID; readonly hand: Space.AppliedHand | null },
    ) {
      const kind = yield* kindOf(transaction, brainId)
      const found = yield* withoutHand(transaction, brainId, kind).for("key share", { of: chats })
      const archived = Map.groupBy(
        found.filter((chat) => chat.archived),
        (chat) => chat.archived ?? "",
      )
      const next = yield* HandChoices.defaultOf(registry, transaction, brain.spaceId)
      yield* Effect.forEach(
        archived,
        Effect.fnUntraced(function* ([replacedName, chatsOn]) {
          yield* MachineRows.lockHands(
            transaction,
            chatsOn.map((chat) => chat.id),
            { noWait: true },
          )
          // oxlint-disable-next-line ren/no-comments -- Only the hand that was read: a person can have picked another one before the lock.
          const replaced = yield* transaction
            .delete(hands)
            .where(
              and(
                inArray(
                  hands.id,
                  chatsOn.flatMap((chat) => chat.handId ?? []),
                ),
                eq(hands.state, "current"),
              ),
            )
            .returning({ sessionId: hands.session_id })
          if (replaced.length === 0) return
          yield* HandChoices.give(
            transaction,
            replaced.map((hand) => hand.sessionId),
            next,
            { replacedName },
          )
        }),
        { discard: true },
      )
      const unusable = found.filter((chat) => chat.placement && !chat.archived).map((chat) => chat.id)
      if (unusable.length > 0)
        yield* transaction
          .update(hands)
          .set({ placement: "standard", template_id: null })
          .where(
            and(
              inArray(hands.session_id, unusable),
              eq(hands.state, "current"),
              inArray(hands.placement, StandardHand.unusable),
            ),
          )
      const missing = found.filter((chat) => !chat.placement).map((chat) => chat.id)
      if (missing.length === 0) return
      const used = brain.hand ? choiceOf(brain.hand) : next
      const hand = StandardHand.placementFor(kind, used.placement) === "standard" ? standard : used
      yield* HandChoices.give(transaction, missing, hand, {
        ...(brain.hand?.placement === "remote" && { version: Machine.versionOf(brain.hand.version) }),
      })
    })

    const decide = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      brainId: Brain.ID,
      machine: "new" | "running" | "none",
    ) {
      const brain = yield* lockBrain(transaction, brainId)
      const row = (yield* transaction
        .select({ provider: Database.Schema.machine.provider, placement: brains.hand_placement })
        .from(brains)
        .innerJoin(Database.Schema.machine, eq(Database.Schema.machine.id, brains.machine_id))
        .where(eq(brains.id, brainId))
        .for("no key update", { of: Database.Schema.machine })).at(0)
      const space = (yield* transaction
        .select({ provider: spaces.brain_provider, revision: spaces.compute_revision })
        .from(spaces)
        .where(eq(spaces.id, brain.spaceId))
        .for("share")).at(0)
      if (!row || !space) return yield* Effect.die(new Error(`Brain ${brainId} has no machine or no space`))
      const running =
        machine === "running"
          ? Option.some({ provider: row.provider, hasNoHand: row.placement === "remote" })
          : Option.none<Running>()
      // oxlint-disable-next-line ren/no-comments -- Of its next start: a machine that runs now does not count.
      const provider = BrainPlace.providerOf(
        { binding: null, provider: row.provider, spaceProvider: space.provider },
        registry,
      )
      return { brain, plan: plan(running, provider), revision: space.revision }
    })

    // oxlint-disable-next-line ren/no-comments -- The default of the space, as a server from before each chat had its own hand reads it. It knows no device.
    const oldHandOf = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      hand: SessionHand.Choice,
    ): Effect.fn.Return<Space.AppliedHand, Effect.Error<ReturnType<typeof HandChoices.versionOf>>> {
      if (hand.placement !== "remote") return { placement: hand.placement === "none" ? "none" : "colocated" }
      const version = yield* HandChoices.versionOf(transaction, hand.machineTemplateId)
      return {
        placement: "remote",
        version: { ...Struct.omit(version, ["machineTemplateId"]), environmentTemplateId: version.machineTemplateId },
      }
    })

    return Service.of({
      applySettings: Effect.fn("SpaceCompute.applySettings")(function* (brainId, options) {
        return yield* MachineRows.writeHands(database, (transaction) =>
          Effect.gen(function* () {
            const decided = yield* decide(transaction, brainId, options.machine)
            if (decided.plan._tag === "Replace") return decided.plan
            yield* giveMissing(transaction, brainId, decided.brain)
            const hand = yield* HandChoices.defaultOf(registry, transaction, decided.brain.spaceId)
            yield* transaction
              .update(brains)
              .set({
                hand: yield* oldHandOf(transaction, hand),
                compute_revision: decided.revision,
                ...(options.machine === "new" && { hand_placement: "colocated" }),
              })
              .where(eq(brains.id, brainId))
            yield* handService.updateVersions(transaction, brainId)
            return decided.plan
          }),
        )
      }),
      check: Effect.fn("SpaceCompute.check")(function* (brainId) {
        return (yield* database.transaction((transaction) => decide(transaction, brainId, "running"))).plan
      }),
      giveHands: Effect.fn("SpaceCompute.giveHands")(function* (brainId) {
        const kind = yield* kindOf(database.db, brainId).pipe(Effect.orDie)
        const missing = yield* withoutHand(database.db, brainId, kind).limit(1).pipe(Effect.orDie)
        if (missing.length === 0) return
        yield* MachineRows.writeHands(database, (transaction) =>
          Effect.flatMap(lockBrain(transaction, brainId), (brain) => giveMissing(transaction, brainId, brain)),
        )
      }),
      revision: Effect.fn("SpaceCompute.revision")(function* (brainId) {
        const found = yield* database.db
          .select({
            revision: sql<number>`${brains.compute_revision} + coalesce((
              select hashtext(string_agg(${hands.id}, ',' order by ${hands.id})) from ${hands}
              join ${chats} on ${chats.id} = ${hands.session_id}
              where ${chats.brain_id} = ${brains.id} and ${hands.state} = 'current'
                and ${hands.created_at} > ${chats.created_at}
            ), 0)::bigint`.mapWith(Number),
          })
          .from(brains)
          .where(eq(brains.id, brainId))
          .pipe(Effect.orDie)
        return found.at(0)?.revision ?? 0
      }),
    })
  }),
)
