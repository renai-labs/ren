export * as SpaceBrain from "./space-brain.js"

import { Database } from "@ren/db/database"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import type { MachineProvider } from "@ren/schema/machine-provider"
import type { SessionHand } from "@ren/schema/session-hand"
import { Space } from "@ren/schema/space"
import { SpaceChanges } from "@ren/schema/space-changes"
import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm"
import { Array, Context, DateTime, Duration, Effect, Layer, Option, Predicate, Ref, Schedule, Schema } from "effect"
import { WorkflowEngine } from "effect/workflow"
import { BrainHost } from "./brain-host.js"
import { BrainRegistry } from "./brain-registry.js"
import { Brains } from "./brains.js"
import { DurableRunner } from "./durable-runner.js"
import { HandChoices } from "./hand-choices.js"
import { MachineRows } from "./machine-rows.js"
import { Machines } from "./machines.js"
import { SessionNotes } from "./session-notes.js"
import { SpaceCompute } from "./space-compute.js"
import { SpaceQueries } from "./space/queries.js"
import { StandardHand } from "./standard-hand.js"
import { WorkMoves } from "./work-moves.js"

// oxlint-disable-next-line ren/no-comments -- One run per request: Space.changeBrain takes the next epoch, and a run whose epoch is no longer the space's ends without another step.
const Run = DurableRunner.make("SpaceBrainChange", {
  payload: { spaceId: Space.ID, epoch: Schema.Int },
  idempotencyKey: (payload) => `brain-change:${payload.spaceId}:${payload.epoch}`,
})

type Payload = typeof Run.payloadSchema.Type

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- Starts the run of the change that Space.changeBrain marked; nothing when none is marked.
  readonly start: (spaceId: Space.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- As start, for every marked change, such as those of one `ren infra apply`.
  readonly startAll: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/SpaceBrain") {}

const spaces = Database.Schema.space
const brains = Database.Schema.brain
const chats = Database.Schema.agent_session
const machines = Database.Schema.machine
const hands = Database.Schema.session_hand

const nothingChanged = "Nothing has changed, and all chats work as before."

const endedLate =
  "Ren had stopped the brains by then. Each one starts again at its next message, but the files that this change was allowed to delete can be gone."

const checkEvery = Duration.seconds(1)

const earlierName = (machine: { readonly id: string }, earlier: Machine.Previous) =>
  `${machine.id}/${earlier.generation}`

export interface Limits {
  // oxlint-disable-next-line ren/no-comments -- How long a change waits until the providers destroyed the earlier machines that Ren kept for the work of chats. The chats of the space wait that long too.
  readonly earlierMachines: Duration.Duration
  // oxlint-disable-next-line ren/no-comments -- How long a change waits for a provider that this Ren lacks. During a deploy, the run can be on a server that does not have the new or the old one until the next server takes it.
  readonly missingProvider: Duration.Duration
}

// oxlint-disable-next-line ren/no-comments -- What becomes of a hand with the new brain, if it changes. What the new brain cannot use becomes Ren's standard machine.
const handAfter = (
  registry: Machines.Providers,
  input: SpaceChanges.ChangeBrainInput,
  placement: MachineProvider.Placement,
  wanted: SessionHand.Choice | undefined,
): SessionHand.Choice | undefined => {
  const kind = StandardHand.brainKindOf(registry, input.brain.provider)
  const isStandard =
    StandardHand.isAvailable(registry) && StandardHand.placementFor(kind, wanted?.placement ?? placement) === "standard"
  return isStandard ? { placement: "standard" } : wanted
}

// oxlint-disable-next-line ren/no-comments -- A space whose default is another hand keeps it: only the brain's own machine goes or comes with the brain.
const defaultAfter = (
  registry: Machines.Providers,
  space: typeof spaces.$inferSelect,
  input: SpaceChanges.ChangeBrainInput,
) => {
  const isOwnHand = space.hand_placement === "colocated"
  const wanted = input.hand ? Space.choiceOf(input.hand) : undefined
  return handAfter(registry, input, space.hand_placement, wanted ?? (isOwnHand ? input.ownHandTo : undefined))
}

const decodeInput = Schema.decodeUnknownEffect(SpaceChanges.ChangeBrainInput)

// oxlint-disable-next-line ren/no-comments -- A run changes the brain of a space in three steps, and each one can run again after Ren stops: `files` counts the chats that would lose files, `stop` ends every brain of the space, and `switch` gives each chat its new brain in one transaction. From `stop` until the commit of `switch`, Ren sends no message to a brain of the space and wakes none.
const make = (limits: Limits) =>
  Effect.gen(function* () {
    const database = yield* Database.Service
    const brainHost = yield* BrainHost.Service
    const service = yield* Brains.Service
    const compute = yield* SpaceCompute.Service
    const registry = yield* Machines.Registry
    const engine = yield* WorkflowEngine.WorkflowEngine
    const oldMachines = WorkMoves.oldMachines(database, registry)

    const isCurrent = (payload: Payload) =>
      and(
        eq(spaces.id, payload.spaceId),
        eq(spaces.brain_change_epoch, payload.epoch),
        isNotNull(spaces.brain_change_state),
      )

    const inputOf = Effect.fnUntraced(function* (payload: Payload) {
      const row = (yield* database.db
        .select({ input: spaces.brain_change_input })
        .from(spaces)
        .where(isCurrent(payload))
        .pipe(Effect.orDie)).at(0)
      return row ? Option.some(yield* decodeInput(row.input).pipe(Effect.orDie)) : Option.none()
    })

    const enter = (payload: Payload, step: Space.BrainChange["step"]) =>
      database.db
        .update(spaces)
        .set({ brain_change_step: step })
        .where(isCurrent(payload))
        .returning({ id: spaces.id })
        .pipe(
          Effect.orDie,
          Effect.map((rows) => rows.length > 0),
        )

    const finished = (
      space: typeof spaces.$inferSelect,
      report: Omit<Space.BrainChangeReport, "finishedAt">,
      options: { readonly hasStopped: boolean },
    ) =>
      Effect.map(DateTime.now, (at) => {
        const finishedAt = DateTime.formatIso(at)
        const stoppedAt = options.hasStopped ? finishedAt : space.brain_change_report?.stoppedAt
        return {
          brain_change_state: null,
          brain_change_step: null,
          brain_change_input: null,
          brain_change_started_at: null,
          brain_change_report: { ...report, finishedAt, ...(stoppedAt && { stoppedAt }) },
        }
      })

    const ofSpace = (payload: Payload) => and(eq(brains.space_id, payload.spaceId), eq(machines.kind, "brain"))

    // oxlint-disable-next-line ren/no-comments -- `problems` gets what the old brains could not confirm, for the report. A restart of Ren in this step forgets what it had heard. Gives the brains that could not save their chats, which still work.
    const stopAll = (payload: Payload, problems: Ref.Ref<ReadonlyArray<string>>) =>
      Effect.gen(function* () {
        if (Option.isNone(yield* inputOf(payload))) return Option.some([])
        const running = yield* database.db
          .select({ id: brains.id })
          .from(brains)
          .innerJoin(machines, eq(machines.id, brains.machine_id))
          .where(and(ofSpace(payload), ne(machines.phase, "stopped")))
          .pipe(Effect.orDie)
        const stopped = yield* Effect.forEach(
          running,
          (brain) =>
            brainHost.stop(brain.id, "move").pipe(
              Effect.map((unconfirmed) => ({ unconfirmed, unsaved: [] })),
              Effect.catchTag("BrainUnsaved", (error) =>
                Effect.as(Effect.logWarning(error.message, error.cause), { unconfirmed: [], unsaved: [brain.id] }),
              ),
            ),
          { concurrency: "unbounded" },
        )
        yield* Ref.update(problems, (all) => [...all, ...stopped.flatMap((each) => each.unconfirmed)])
        const unsaved = stopped.flatMap((each) => each.unsaved)
        return unsaved.length > 0 || running.length === 0 ? Option.some(unsaved) : Option.none()
      }).pipe(
        Effect.repeat({ until: Option.isSome, schedule: Schedule.spaced(checkEvery) }),
        Effect.map(Option.getOrElse((): ReadonlyArray<Brain.ID> => [])),
      )

    const endUnsaved = (payload: Payload, unsaved: ReadonlyArray<Brain.ID>) =>
      database.transaction((transaction) =>
        Effect.gen(function* () {
          const { space } = yield* lock(transaction, payload)
          if (!space) return
          const count = yield* transaction.$count(
            chats,
            and(inArray(chats.brain_id, [...unsaved]), isNull(chats.parent_id)),
          )
          yield* transaction
            .update(spaces)
            .set(
              yield* finished(
                space,
                { isChanged: false, chatsNotCopied: 0, problems: [SpaceQueries.notSaved(count), endedLate] },
                { hasStopped: true },
              ),
            )
            .where(eq(spaces.id, space.id))
        }),
      )

    const earlierOf = (payload: Payload) =>
      database.db
        .select({ machine: machines })
        .from(machines)
        .innerJoin(brains, eq(machines.id, brains.machine_id))
        .where(and(ofSpace(payload), or(isNotNull(machines.previous), sql`${machines.kept} <> '[]'`)))
        .pipe(
          Effect.orDie,
          Effect.map((rows) => rows.map((row) => row.machine)),
        )

    // oxlint-disable-next-line ren/no-comments -- A person agreed to lose the work on the earlier machines that Ren kept. They go while no brain runs: a brain that keeps its row would keep them for days, at the provider that the space left, and old files could come back into a chat. Gives the generations that did not go in time.
    const dropEarlier = Effect.fnUntraced(function* (payload: Payload, problems: Ref.Ref<ReadonlyArray<string>>) {
      const isDone = yield* Effect.gen(function* () {
        if (Option.isNone(yield* inputOf(payload))) return true
        const left = yield* earlierOf(payload)
        yield* Effect.forEach(
          left.flatMap((machine) => machine.kept.map((kept) => ({ machine, generation: kept.generation }))),
          (each) =>
            oldMachines
              .expire(each.machine, each.generation)
              .pipe(Effect.catchCause((cause) => Effect.logWarning("An earlier machine did not go yet", cause))),
          { concurrency: 10, discard: true },
        )
        return left.length === 0
      }).pipe(
        Effect.repeat({ until: (isDone) => isDone, schedule: Schedule.spaced(checkEvery) }),
        Effect.timeoutOption(limits.earlierMachines),
      )
      if (Option.isSome(isDone)) return new Set<string>()
      const left = (yield* earlierOf(payload)).flatMap((machine) =>
        [...machine.kept, ...(machine.previous ? [machine.previous] : [])].map((each) => ({
          name: earlierName(machine, each),
          provider: each.provider,
        })),
      )
      const unconfirmed = left.map(
        (each) =>
          `The provider ${each.provider} did not confirm that the earlier machine ${each.name} is destroyed. Ren tries again by itself.`,
      )
      yield* Ref.update(problems, (all) => [...new Set([...all, ...unconfirmed])])
      return new Set(left.map((each) => each.name))
    })

    // oxlint-disable-next-line ren/no-comments -- A save and a wake lock the brain, then its machine, then the space. A new chat locks the space first, so `phases` reads the brains again once the space is locked.
    const lock = Effect.fnUntraced(function* (transaction: Database.Transaction, payload: Payload) {
      const held = yield* transaction
        .select({ id: brains.id })
        .from(brains)
        .where(eq(brains.space_id, payload.spaceId))
        .orderBy(brains.id)
        .for("no key update")
      const phases = transaction
        .select({ id: machines.id, phase: machines.phase, previous: machines.previous, kept: machines.kept })
        .from(machines)
        .where(and(eq(machines.space_id, payload.spaceId), eq(machines.kind, "brain")))
        .orderBy(machines.id)
        .for("no key update")
      yield* phases
      const space = (yield* transaction.select().from(spaces).where(isCurrent(payload)).for("update")).at(0)
      return { space, brains: held.length, phases }
    })

    // oxlint-disable-next-line ren/no-comments -- False when a brain of the space runs again, or has an earlier machine that `stays` does not name: an older Ren next to this one, or a chat made a moment ago, started it after the last look.
    const switchAll = Effect.fnUntraced(function* (
      payload: Payload,
      input: SpaceChanges.ChangeBrainInput,
      outcome: { readonly problems: ReadonlyArray<string>; readonly stays: ReadonlySet<string> },
    ) {
      const provider = input.brain.provider
      if (!provider) return yield* Effect.die(new Error(`The brain change of ${payload.spaceId} names no provider`))
      return yield* database.transaction((transaction) =>
        Effect.gen(function* () {
          const locked = yield* lock(transaction, payload)
          if (!locked.space) return true
          const space = locked.space
          const found = yield* locked.phases
          if (found.length !== locked.brains || found.some((row) => row.phase !== "stopped")) return false
          const earlier = found.flatMap((row) =>
            [...row.kept, ...(row.previous ? [row.previous] : [])].map((each) => earlierName(row, each)),
          )
          if (earlier.some((name) => !outcome.stays.has(name))) return false
          const wanted = input.brainScope ?? space.brain_scope
          const scope = Machines.scopeOf(registry, { provider, scope: wanted })
          yield* assignAll(transaction, { space, scope, provider })
          yield* giveNewHands(transaction, space.id, input)
          const hand = defaultAfter(registry, space, input)
          yield* transaction
            .update(spaces)
            .set({
              ...SpaceQueries.brainColumns(SpaceQueries.brainMachineOf(input.brain)),
              ...(hand && SpaceQueries.handColumns(hand)),
              brain_scope: wanted,
              compute_revision: sql`${spaces.compute_revision} + 1`,
              ...(yield* finished(
                space,
                { isChanged: true, chatsNotCopied: 0, problems: outcome.problems },
                { hasStopped: true },
              )),
            })
            .where(eq(spaces.id, payload.spaceId))
          return true
        }),
      )
    })

    // oxlint-disable-next-line ren/no-comments -- Every chat of the space moves, also archived ones and those of subagents. The brains stay `stopped`: the next message, or the note of a stopped turn, starts each one. A brain without chats keeps its row, because a chat may come back to it.
    const assignAll = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      to: {
        readonly space: typeof spaces.$inferSelect
        readonly scope: typeof brains.$inferSelect.scope
        readonly provider: MachineProvider.ID
      },
    ) {
      const owner = { organization_id: to.space.organization_id, space_id: to.space.id }
      const roots = yield* transaction
        .selectDistinct({ id: chats.root_id })
        .from(chats)
        .where(eq(chats.space_id, to.space.id))
      const shared = roots.length > 0 ? [Brain.ID.create()] : []
      const wanted = to.scope === "session" ? roots.map((root) => Brain.ofSession(root.id)) : shared
      yield* Effect.forEach(
        Array.chunksOf(wanted, 1000),
        Effect.fnUntraced(function* (ids) {
          const made = yield* transaction
            .insert(brains)
            .values(ids.map((id) => ({ id, ...owner, scope: to.scope })))
            .onConflictDoNothing()
            .returning({ id: brains.id })
          if (made.length === 0) return
          yield* transaction.insert(machines).values(
            made.map((brain) => ({
              id: Machine.ofBrain(brain.id),
              kind: "brain" as const,
              ...owner,
              phase: "stopped" as const,
              generation: BrainRegistry.firstGeneration(brain.id),
            })),
          )
          yield* transaction
            .update(brains)
            .set({ machine_id: sql`'mch_' || substr(${brains.id}, 5)` })
            .where(
              inArray(
                brains.id,
                made.map((brain) => brain.id),
              ),
            )
        }),
        { discard: true },
      )
      yield* transaction.update(machines).set({ provider: to.provider }).where(MachineRows.isOf("brain", owner))
      yield* transaction
        .update(chats)
        .set({
          brain_id:
            to.scope === "session"
              ? sql`'brn_' || substr(${chats.root_id}, 5)`
              : sql`(select id from brain where brain.space_id = ${to.space.id} and brain.scope = 'space')`,
        })
        .where(eq(chats.space_id, to.space.id))
    })

    // oxlint-disable-next-line ren/no-comments -- A chat keeps its hand. Only one on the machine of its old brain, or one without a hand on a brain that needs one, gets another.
    const giveNewHands = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      spaceId: Space.ID,
      input: SpaceChanges.ChangeBrainInput,
    ) {
      yield* Effect.forEach(
        ["colocated", "none"] as const,
        Effect.fnUntraced(function* (placement) {
          const next = handAfter(registry, input, placement, placement === "colocated" ? input.ownHandTo : undefined)
          if (!next || next.placement === placement) return
          const found = yield* transaction
            .delete(hands)
            .where(
              and(
                eq(hands.state, "current"),
                eq(hands.placement, placement),
                inArray(
                  hands.session_id,
                  transaction.select({ id: chats.id }).from(chats).where(eq(chats.space_id, spaceId)),
                ),
              ),
            )
            .returning({ id: hands.session_id })
          if (found.length === 0) return
          yield* HandChoices.give(
            transaction,
            found.map((chat) => chat.id),
            next,
          )
        }),
        { discard: true },
      )
    })

    // oxlint-disable-next-line ren/no-comments -- A chat that an older Ren started has no hand of its own yet, only the one that its old brain applied. A brain forgets that one when it stops, so this runs before; and again after, for a chat that came meanwhile.
    const giveMissingHands = Effect.fnUntraced(function* (payload: Payload) {
      const found = yield* database.db
        .select({ id: brains.id })
        .from(brains)
        .where(eq(brains.space_id, payload.spaceId))
      yield* Effect.forEach(found, (brain) => compute.giveHands(brain.id), { discard: true })
    })

    const change = Effect.fnUntraced(function* (payload: Payload) {
      const input = yield* inputOf(payload)
      if (Option.isSome(input)) yield* apply(payload, input.value)
      const waiting = yield* database.db
        .select({ id: brains.id })
        .from(brains)
        .innerJoin(spaces, eq(spaces.id, brains.space_id))
        .where(
          and(
            eq(spaces.id, payload.spaceId),
            eq(spaces.brain_change_epoch, payload.epoch),
            isNull(spaces.brain_change_state),
            SessionNotes.isContinuing(brains.id),
          ),
        )
        .pipe(Effect.orDie)
      yield* Effect.forEach(waiting, (brain) => service.continueChats(brain.id), { discard: true })
    })

    const isMissing = (provider: string) => Option.isNone(Machines.brain(registry, provider))

    // oxlint-disable-next-line ren/no-comments -- Counts the chats that would lose files under the same locks as the step from which Ren holds the messages of the space. False when the change ended here: nothing is deleted that nobody agreed to.
    const begin = (payload: Payload, input: SpaceChanges.ChangeBrainInput, missing: ReadonlyArray<string>) =>
      database.transaction((transaction) =>
        Effect.gen(function* () {
          const { space } = yield* lock(transaction, payload)
          if (!space) return false
          const losing = yield* SpaceQueries.chatsThatLoseFiles(transaction, space.id, input)
          // oxlint-disable-next-line ren/no-comments -- Ren starts no move while the change runs. An older Ren next to this one can. People who cannot open the chats see the report, so it names none.
          const moving = yield* SpaceQueries.movingChats(transaction, space.id)
          const hasStopped = space.brain_change_step !== "files"
          const reasons = [
            ...(missing.length > 0
              ? [
                  `This Ren has no provider ${missing.join(", ")}, which the change needs. Ask whoever runs this Ren to add it, or choose another one.`,
                ]
              : []),
            ...(losing.length > 0 ? [SpaceQueries.fileLoss(losing)] : []),
            ...(moving.length > 0 ? [SpaceQueries.stillMoving(moving, { isNamed: false })] : []),
          ]
          yield* transaction
            .update(spaces)
            .set(
              reasons.length === 0
                ? { brain_change_step: "stop" }
                : yield* finished(
                    space,
                    {
                      isChanged: false,
                      chatsNotCopied: losing.length,
                      problems: [...reasons, hasStopped ? endedLate : nothingChanged],
                    },
                    { hasStopped },
                  ),
            )
            .where(eq(spaces.id, space.id))
          // oxlint-disable-next-line ren/no-comments -- These brains have no machine, so nothing of them runs. Only their space names where the next one would be, and Ren cannot ask a provider that it lacks.
          if (reasons.length === 0 && space.brain_provider && isMissing(space.brain_provider))
            yield* transaction
              .update(machines)
              .set({
                phase: "stopped",
                phase_since: sql`now()`,
                generation: sql`${machines.generation} + 1`,
                attempt: sql`${machines.attempt} + 1`,
              })
              .where(
                and(
                  eq(machines.space_id, space.id),
                  eq(machines.kind, "brain"),
                  ne(machines.phase, "stopped"),
                  isNull(machines.provider),
                  isNull(machines.binding),
                ),
              )
          return reasons.length === 0
        }),
      )

    // oxlint-disable-next-line ren/no-comments -- Without the new provider, the brains would get the wrong scope. Without the one of a brain that runs, Ren could not stop it.
    const missingProviders = Effect.fnUntraced(function* (payload: Payload, input: SpaceChanges.ChangeBrainInput) {
      if (Option.isNone(yield* inputOf(payload))) return []
      const running = yield* database.db
        .selectDistinct({ provider: machines.provider })
        .from(machines)
        .where(and(eq(machines.space_id, payload.spaceId), eq(machines.kind, "brain"), ne(machines.phase, "stopped")))
        .pipe(Effect.orDie)
      const needed = [input.brain.provider, ...running.map((row) => row.provider)].filter(Predicate.isNotNull)
      return [...new Set(needed)].filter(isMissing)
    })

    const apply = Effect.fnUntraced(function* (payload: Payload, input: SpaceChanges.ChangeBrainInput) {
      const missing = yield* missingProviders(payload, input).pipe(
        Effect.tap((found) =>
          found.length > 0
            ? Effect.logWarning(
                `The brain change of ${payload.spaceId} waits: this Ren has no provider ${found.join(", ")}`,
              )
            : Effect.void,
        ),
        Effect.repeat({
          until: (found) => found.length === 0,
          schedule: Schedule.spaced(Duration.min(Duration.minutes(1), limits.missingProvider)).pipe(
            Schedule.upTo({ duration: limits.missingProvider }),
          ),
        }),
      )
      const problems = yield* Ref.make<ReadonlyArray<string>>([])
      yield* Effect.gen(function* () {
        if (!(yield* begin(payload, input, missing).pipe(Effect.orDie))) return true
        yield* giveMissingHands(payload)
        const unsaved = yield* stopAll(payload, problems)
        if (unsaved.length > 0) return yield* Effect.as(endUnsaved(payload, unsaved).pipe(Effect.orDie), true)
        const stays = yield* dropEarlier(payload, problems)
        if (!(yield* enter(payload, "switch"))) return true
        yield* giveMissingHands(payload)
        return yield* switchAll(payload, input, { problems: yield* Ref.get(problems), stays })
      }).pipe(Effect.repeat({ until: (isDone) => isDone }))
    })

    // oxlint-disable-next-line ren/no-comments -- The messages of the space wait until the change ends, so a defect, such as a lost database, is tried again too.
    yield* DurableRunner.register(Run, (payload) =>
      DurableRunner.supervise(
        `brain-change:${payload.spaceId}:${payload.epoch}`,
        change(payload).pipe(Effect.catchDefect((defect) => Effect.fail(defect))),
      ),
    )

    const start = (where: ReturnType<typeof and>) =>
      database.db
        .select({ spaceId: spaces.id, epoch: spaces.brain_change_epoch })
        .from(spaces)
        .where(where)
        .pipe(
          Effect.orDie,
          Effect.flatMap((running) =>
            Effect.forEach(running, (each) => DurableRunner.ensure(Run, each), { discard: true }),
          ),
          Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
        )

    // oxlint-disable-next-line ren/no-comments -- A change that was marked but whose run never started, because Ren stopped between the two, starts when Ren starts.
    const startAll = start(isNotNull(spaces.brain_change_state))
    yield* startAll

    return Service.of({
      startAll,
      start: (spaceId) => start(and(eq(spaces.id, spaceId), isNotNull(spaces.brain_change_state))),
    })
  })

export const layerWith = (limits: Limits) => Layer.effect(Service, make(limits)).pipe(Layer.provide(SpaceCompute.layer))

export const defaults: Limits = { earlierMachines: Duration.minutes(1), missingProvider: Duration.minutes(10) }

export const layer = layerWith(defaults)
