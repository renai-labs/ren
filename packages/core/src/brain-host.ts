export * as BrainHost from "./brain-host.js"

import { Database } from "@ren/db/database"
import type { Stopped } from "@ren/brain-api/brain-api"
import { type CallingBrain, type EgressLogin, Feature, type PullRequest } from "@ren/brain-api/ren-api"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import type { Session } from "@ren/schema/session"
import { and, eq, gt, isNull, lt, ne, not, notExists, type SQL, sql } from "drizzle-orm"
import {
  Cache,
  Cause,
  Clock,
  Config,
  Context,
  DateTime,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Ref,
  Schedule,
  Schema,
} from "effect"
import { WorkflowEngine } from "effect/workflow"
import { BrainClient } from "./brain-client.js"
import { BrainErase } from "./brain-erase.js"
import { BrainLifecycle } from "./brain-lifecycle.js"
import { BrainPlace } from "./brain-place.js"
import { DurableRunner } from "./durable-runner.js"
import { Hands } from "./hands.js"
import { MachineEgress } from "./machine-egress.js"
import { MachineRows } from "./machine-rows.js"
import { Machines } from "./machines.js"
import { SessionNotes } from "./session-notes.js"
import { OpenCodeStore } from "./session/opencode-store.js"

export class BrainUnavailable extends Schema.TaggedError<BrainUnavailable>()("BrainUnavailable", {
  cause: Schema.Defect(),
}) {}

export class BrainFailed extends Schema.TaggedError<BrainFailed>()("BrainFailed", { reason: Schema.String }) {}

export class BrainUnsaved extends Schema.TaggedError<BrainUnsaved>()("BrainUnsaved", {
  brainId: Brain.ID,
  cause: Schema.Defect(),
}) {
  override get message() {
    return `Brain ${this.brainId} could not save its last messages, so Ren did not delete them`
  }
}

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- Whether Ren manages the brains' machines, so a brain applies its space's settings at its start and wake. A Cloudflare brain has no wake of its own.
  readonly isManaged: (brainId: Brain.ID) => Effect.Effect<boolean>
  readonly target: (brainId: Brain.ID) => Effect.Effect<BrainClient.Target, BrainUnavailable | BrainFailed>
  // oxlint-disable-next-line ren/no-comments -- The brain when it runs now. It wakes nothing.
  readonly awake: (brainId: Brain.ID) => Effect.Effect<Option.Option<BrainClient.Target>>
  readonly access: (brainId: Brain.ID) => Effect.Effect<BrainLifecycle.Access>
  readonly ensure: (brainId: Brain.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- What a pull says about the brain's chats. False when Ren retired the calling machine meanwhile, so the report counts for nothing.
  readonly observe: (caller: CallingBrain["Service"], sessions: PullRequest["sessions"]) => Effect.Effect<boolean>
  readonly hand: (brainId: Brain.ID) => Effect.Effect<Option.Option<Hands.Hand>>
  // oxlint-disable-next-line ren/no-comments -- Sends an awake brain's machine its new host list. A Cloudflare brain has none.
  readonly refreshNetwork: (brainId: Brain.ID) => Effect.Effect<void>
  readonly unavailable: (brainId: Brain.ID) => Effect.Effect<void>
  readonly retry: (brainId: Brain.ID) => Effect.Effect<void>
  readonly notify: (brainId: Brain.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Stops the brain until new work. After a shutdown no turn continues; after a move each turn that it cut off continues on the next brain. Returns what it could not confirm. After BrainUnsaved, the brain works on as before.
  readonly stop: (
    brainId: Brain.ID,
    reason: BrainLifecycle.StopReason,
  ) => Effect.Effect<ReadonlyArray<string>, BrainUnsaved>
  // oxlint-disable-next-line ren/no-comments -- The egress login of a brain that calls the forward entry itself, because Ren cannot send the traffic of its machine there. It also decides whether the apps of the brain can sign in. A managed brain has none: its machine has the login.
  readonly egressLogin: (
    brain: CallingBrain["Service"],
    asked: Pick<PullRequest, "features" | "refusedLogin">,
  ) => Effect.Effect<Option.Option<EgressLogin>>
  // oxlint-disable-next-line ren/no-comments -- Runs each day: removes the brains and the hands that nothing uses.
  readonly cleanup: Effect.Effect<void>
  readonly onInterrupted: (
    listener: (interrupted: BrainLifecycle.Interrupted) => Effect.Effect<void>,
  ) => Effect.Effect<void>
}

// oxlint-disable-next-line ren/no-comments -- A push never waits more than 2 s for a brain, and a failure is ignored: the brain's next timed pull brings the change.
const notifyWithin = Duration.seconds(2)

const pushTo = (
  client: BrainClient.Interface,
  brainId: Brain.ID,
  target: Effect.Effect<Option.Option<BrainClient.Target>>,
) =>
  target.pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.void,
        onSome: (found) => client.brain(found).pipe(Effect.flatMap((brain) => brain.brain["brain.pull"]())),
      }),
    ),
    Effect.timeout(notifyWithin),
    Effect.catchCause((cause) =>
      Effect.logWarning(`A push to brain ${brainId} failed; it gets the change at its next timed pull`, cause),
    ),
    Effect.asVoid,
  )

// oxlint-disable-next-line ren/no-comments -- What one round of the app waits at most for a brain on Cloudflare that does not answer. The app asks again.
const opensWithin = Duration.seconds(5)

// oxlint-disable-next-line ren/no-comments -- A brain that just answered Ren has a token for 2 hours and gets its next changes by a push, so opening its chats calls it at most once per this time.
const answersFor = Duration.minutes(5)

// oxlint-disable-next-line ren/no-comments -- A save that fails answers at once, so a count would end the stop during a short outage.
const stopAgain = { schedule: Schedule.spaced("2 seconds") }

// oxlint-disable-next-line ren/no-comments -- How long a stop waits for a brain that could not save everything. Only the object has those messages, so Ren does not erase it. The chats take no message meanwhile, so after this time the stop ends and they work on where they are. An outage or a deploy is normally over by then.
const saveWithin = Duration.minutes(10)

// oxlint-disable-next-line ren/no-comments -- A brain gets its row before its chat, so a new row without a chat is not an unused one.
const unusedAfter = Duration.days(1)

const eraseEvery = Duration.minutes(1)

// oxlint-disable-next-line ren/no-comments -- A brain that does not take its note is woken less and less often, because each wake costs. After a day it is not woken for it any more: the note waits for the next person who opens the chat.
const wakes = { every: Duration.seconds(30), atMost: Duration.minutes(5), giveUpAfter: sql`interval '1 day'` }

const CleanupRun = DurableRunner.make("BrainObjectCleanup", {
  payload: { day: Schema.String },
  idempotencyKey: (payload) => `cleanup:${payload.day}`,
})

export class Service extends Context.Service<Service, Interface>()("@ren/core/BrainHost") {}

interface Found {
  readonly target: BrainClient.Target
  readonly owner: Parameters<typeof MachineRows.isOf>[1]
}

export const layerCloudflare = Layer.effect(
  Service,
  Effect.gen(function* () {
    const registry = yield* Machines.Registry
    const platform = Machines.brains(registry).find(Machines.isOnDemand)
    if (platform?.life._tag !== "OnDemand")
      return yield* Effect.die(new Error("This Ren registers no provider whose platform starts brains"))
    const life = platform.life
    const database = yield* Database.Service
    const client = yield* BrainClient.Service
    const hands = yield* Hands.Service
    const egress = yield* MachineEgress.Service
    const engine = yield* WorkflowEngine.WorkflowEngine
    const machines = Database.Schema.machine
    const objects = yield* BrainErase.make
    const savesWithin = yield* Config.Duration("BRAIN_SAVE_TIMEOUT").pipe(Config.withDefault(saveWithin))
    const find = Effect.fnUntraced(function* (brainId: Brain.ID) {
      const row = (yield* database.db
        .select({
          organizationId: Database.Schema.brain.organization_id,
          spaceId: Database.Schema.brain.space_id,
          generation: machines.generation,
          phase: machines.phase,
          keyIds: Database.Schema.brain.key_ids,
        })
        .from(Database.Schema.brain)
        .innerJoin(machines, eq(machines.id, Database.Schema.brain.machine_id))
        .where(eq(Database.Schema.brain.id, brainId))
        .pipe(Effect.orDie)).at(0)
      if (!row) return yield* Effect.die(new Error(`Brain ${brainId} does not exist`))
      const target = {
        brainId,
        generation: row.generation,
        organizationId: row.organizationId,
        url: (yield* life.address({ kind: "brain", id: brainId, ...row }).pipe(Effect.orDie)).url,
        keyIds: row.keyIds,
        // oxlint-disable-next-line ren/no-comments -- A Cloudflare brain has no egress in front of it: it always holds its own token and model keys, also when it calls the egress itself for its apps.
        egress: false,
      } satisfies BrainClient.Target
      const owner = { organization_id: row.organizationId, space_id: row.spaceId }
      return { target, owner, isStopped: row.phase === "stopped" }
    })
    // oxlint-disable-next-line ren/no-comments -- The machine that `find` read. The brain can be deleted during a wait, and another space can have a new one with its ID.
    const isFound = (found: Found) =>
      and(eq(machines.id, Machine.ofBrain(found.target.brainId)), MachineRows.isOf("brain", found.owner))
    const target = (brainId: Brain.ID) => Effect.map(find(brainId), (found) => found.target)
    const awake = (brainId: Brain.ID) =>
      Effect.map(find(brainId), (found) => (found.isStopped ? Option.none() : Option.some(found.target)))
    // oxlint-disable-next-line ren/no-comments -- Only a call from Ren brings the object its token and may raise its generation. Without this call, a person's prompt would reach an object that was erased, or slept until its token expired, and that cannot call Ren.
    const opened = yield* Cache.makeWith(
      (found: BrainClient.Target) =>
        client.brain(found).pipe(
          Effect.flatMap((api) => api.brain["brain.pull"]()),
          Effect.timeout(opensWithin),
        ),
      { capacity: 10_000, timeToLive: (exit) => (Exit.isSuccess(exit) ? answersFor : 0) },
    )
    // oxlint-disable-next-line ren/no-comments -- From here Ren refuses every token, pull and save of the old generation, and knows what the object still has to erase. None when the brain is gone, or when a move finds a newer generation: its erase is recorded already. A shutdown ends each generation, because a person wants no turn to go on.
    const retire = Effect.fnUntraced(function* (
      found: Found,
      reason: BrainLifecycle.StopReason,
      interrupted: Option.Option<ReadonlyArray<Session.ID>>,
    ) {
      const at = DateTime.toDateUtc(yield* DateTime.now)
      return yield* MachineRows.change(database, (transaction) =>
        Effect.gen(function* () {
          const row = (yield* transaction
            .update(machines)
            .set({
              generation: sql`${machines.generation} + 1`,
              old_id: null,
              phase: "stopped",
              phase_since: at,
              stopping: null,
              stopping_since: null,
            })
            .where(
              and(isFound(found), reason === "move" ? eq(machines.generation, found.target.generation) : undefined),
            )
            .returning({ generation: machines.generation, provider: machines.provider })).at(0)
          if (!row) return Option.none<BrainErase.Retired>()
          const brainId = found.target.brainId
          yield* SessionNotes.noteLostMessages(transaction, brainId)
          if (reason === "shutdown") {
            yield* SessionNotes.dropContinuing(transaction, brainId)
            yield* OpenCodeStore.endBusyTurns(transaction, brainId, at, "interrupted", [])
          } else {
            if (Option.isSome(interrupted)) yield* SessionNotes.continueOnly(transaction, brainId, interrupted.value)
            yield* SessionNotes.interruptChats(transaction, brainId, {
              at,
              outcome: "interrupted",
              isDecided: Option.isSome(interrupted),
            })
          }
          const retired = {
            brainId,
            organizationId: found.target.organizationId,
            provider: row.provider ?? platform.id,
            nextGeneration: row.generation,
          }
          yield* objects.record(transaction, retired)
          return Option.some<BrainErase.Retired>(retired)
        }),
      )
    })
    // oxlint-disable-next-line ren/no-comments -- Marked before the brain ends its turns, because its last save says that no chat is busy. While it stops, it gets none of the notes that are for the next brain. Gives when the stop began: a Ren that restarted goes on with it. None when another stop ended meanwhile.
    const markStopping = (found: Found, reason: BrainLifecycle.StopReason) =>
      MachineRows.change(database, (transaction) =>
        Effect.gen(function* () {
          const at = DateTime.toDateUtc(yield* DateTime.now)
          const marked = (yield* transaction
            .update(machines)
            .set({
              stopping: reason,
              stopping_since: sql`coalesce(${machines.stopping_since}, ${sql.param(at, machines.stopping_since)})`,
            })
            .where(and(isFound(found), eq(machines.generation, found.target.generation)))
            .returning({ since: machines.stopping_since })).at(0)
          if (marked && reason === "move") yield* SessionNotes.noteBusyChats(transaction, found.target.brainId)
          return Option.fromNullishOr(marked?.since)
        }),
      )
    // oxlint-disable-next-line ren/no-comments -- A brain that never reached Ren since it began here has no message that Ren lacks, so a space can leave a Cloudflare that never worked.
    const hasPulled = (found: Found) =>
      database.db
        .select({ id: machines.id })
        .from(machines)
        .innerJoin(Database.Schema.brain, eq(Database.Schema.brain.machine_id, machines.id))
        .where(
          and(
            isFound(found),
            sql`coalesce(${Database.Schema.brain.last_pulled_at} >= ${machines.phase_since}, ${Database.Schema.brain.key_ids} <> '{}')`,
          ),
        )
        .pipe(
          Effect.orDie,
          Effect.map((rows) => rows.length > 0),
        )
    // oxlint-disable-next-line ren/no-comments -- Asks again while the brain could not save everything, and keeps its last answer. Without a `problem`, it saved everything.
    const askToStop = Effect.fnUntraced(function* (found: Found, reason: BrainLifecycle.StopReason, since: Date) {
      const last = yield* Ref.make(Option.none<typeof Stopped.Type>())
      const ask = (within: Duration.Duration) =>
        client.brain(found.target).pipe(
          Effect.flatMap((api) => api.brain["brain.stop"]({ query: { reason } })),
          Effect.timeout(BrainLifecycle.timing.stop),
          Effect.tap((answer) => Ref.set(last, Option.some(answer))),
          Effect.filterOrFail(
            (answer) => answer.drained,
            () => new Error("it did not save all its chats"),
          ),
          Effect.retry(stopAgain),
          Effect.timeout(within),
          Effect.as(Option.none<unknown>()),
          Effect.catchCause((cause) => Effect.succeed(Option.some(Cause.squash(cause)))),
        )
      const first = yield* ask(Duration.min(BrainLifecycle.timing.stop, savesWithin))
      const left = Duration.subtract(
        savesWithin,
        Duration.millis((yield* Clock.currentTimeMillis) - DateTime.toEpochMillis(DateTime.fromDateUnsafe(since))),
      )
      const mayHaveMore = Option.isSome(first) && (Option.isSome(yield* Ref.get(last)) || (yield* hasPulled(found)))
      const problem = mayHaveMore && Duration.isPositive(left) ? yield* ask(left) : first
      return {
        problem,
        mayHaveMore: mayHaveMore && Option.isSome(problem),
        interrupted: Option.flatMap(yield* Ref.get(last), (answer) => Option.fromUndefinedOr(answer.interrupted)),
      }
    })
    // oxlint-disable-next-line ren/no-comments -- The brain keeps its generation and its chats. Its next pull tells it to work again, and it goes on by itself with the turns that the stop cut off.
    const giveUpStop = Effect.fnUntraced(function* (found: Found) {
      const brainId = found.target.brainId
      yield* MachineRows.change(database, (transaction) =>
        Effect.gen(function* () {
          const changed = yield* transaction
            .update(machines)
            .set({ stopping: null, stopping_since: null })
            .where(and(isFound(found), eq(machines.generation, found.target.generation)))
            .returning({ id: machines.id })
          if (changed.length > 0) yield* SessionNotes.continueOnly(transaction, brainId, [])
        }),
      )
      yield* Cache.invalidate(opened, found.target)
      yield* pushTo(client, brainId, Effect.succeedSome(found.target))
    })
    // oxlint-disable-next-line ren/no-comments -- The messages of a deleted chat must not stay in its object either. Deleting its rows records what is left to erase, as it does when a person deletes an organization.
    const cleanup = Effect.gen(function* () {
      const brains = Database.Schema.brain
      const sessions = Database.Schema.agent_session
      const at = yield* DateTime.now
      const unused = yield* database.db
        .select({ id: brains.id, organization_id: brains.organization_id, space_id: brains.space_id })
        .from(brains)
        .innerJoin(machines, eq(machines.id, brains.machine_id))
        .leftJoin(sessions, eq(sessions.brain_id, brains.id))
        .where(
          and(
            isNull(sessions.id),
            BrainPlace.isOnDemand(registry),
            lt(brains.created_at, DateTime.toDateUtc(DateTime.subtractDuration(at, unusedAfter))),
          ),
        )
        .pipe(Effect.orDie)
      yield* Effect.forEach(
        unused,
        (brain) =>
          database
            .transaction((transaction) =>
              Effect.gen(function* () {
                const gone = yield* transaction
                  .delete(brains)
                  .where(
                    and(
                      eq(brains.id, brain.id),
                      eq(brains.organization_id, brain.organization_id),
                      eq(brains.space_id, brain.space_id),
                      notExists(
                        transaction.select({ id: sessions.id }).from(sessions).where(eq(sessions.brain_id, brain.id)),
                      ),
                    ),
                  )
                  .returning({ id: brains.id })
                if (gone.length > 0)
                  yield* transaction
                    .delete(machines)
                    .where(and(eq(machines.id, Machine.ofBrain(brain.id)), MachineRows.isOf("brain", brain)))
              }),
            )
            .pipe(Effect.catchCause((cause) => Effect.logWarning(`Brain ${brain.id} was not removed`, cause))),
        { concurrency: 8, discard: true },
      )
      yield* objects.sweep
      // oxlint-disable-next-line ren/no-comments -- Beside machines for brains, their daily run cleans the hands.
      if (Machines.brains(registry).every(Machines.isOnDemand)) yield* hands.cleanup
    }).pipe(Effect.withSpan("BrainHost.cleanup"))

    // oxlint-disable-next-line ren/no-comments -- The brains of a deleted organization can still work, so they do not wait for the daily run.
    yield* objects.sweep.pipe(
      Effect.catchCause((cause) => Effect.logError("The brains to erase could not be read", cause)),
      Effect.repeat(Schedule.spaced(eraseEvery)),
      Effect.withErrorReporting,
      Effect.forkScoped,
    )

    // oxlint-disable-next-line ren/no-comments -- A platform starts a brain only for a request, and a brain that lost its pull or its memory asks for nothing. So Ren wakes each brain that has a turn to continue until a save of it confirms the note.
    const woken = new Map<Brain.ID, { readonly at: number; readonly wait: Duration.Duration }>()
    const continuing = (which?: SQL) => {
      const notes = Database.Schema.session_note
      const chats = Database.Schema.agent_session
      return database.db
        .selectDistinct({ id: chats.brain_id })
        .from(notes)
        .innerJoin(chats, eq(chats.id, notes.session_id))
        .innerJoin(Database.Schema.brain, eq(Database.Schema.brain.id, chats.brain_id))
        .innerJoin(machines, eq(machines.id, Database.Schema.brain.machine_id))
        .where(
          and(
            which,
            notes.continues,
            not(SessionNotes.isWorkPending),
            gt(notes.created_at, sql`(now() at time zone 'utc') - ${wakes.giveUpAfter}`),
            ne(machines.phase, "stopped"),
            isNull(machines.stopping),
            BrainPlace.isOnDemand(registry),
          ),
        )
        .pipe(Effect.orDie)
    }
    const wakeContinuing = Effect.gen(function* () {
      const waiting = yield* continuing()
      const now = yield* Clock.currentTimeMillis
      const ids = new Set(waiting.map((brain) => brain.id))
      for (const id of woken.keys()) if (!ids.has(id)) woken.delete(id)
      yield* Effect.forEach(
        [...ids].filter((id) => (woken.get(id)?.at ?? 0) <= now),
        (id) =>
          Effect.suspend(() => {
            const wait = woken.get(id)?.wait ?? wakes.every
            woken.set(id, {
              at: now + Duration.toMillis(wait),
              wait: Duration.min(Duration.times(wait, 2), wakes.atMost),
            })
            return Effect.gen(function* () {
              const found = yield* target(id)
              // oxlint-disable-next-line ren/no-comments -- The call waited in line. The brain can have a machine by now, or be stopped, and a call would start a second one here. The generation is the one of the call: the object refuses it when the brain changes after this look.
              const isStillHere = and(eq(Database.Schema.brain.id, id), eq(machines.generation, found.generation))
              if ((yield* continuing(isStillHere)).length === 0) return
              yield* Effect.flatMap(client.brain(found), (api) => api.brain["brain.pull"]())
            }).pipe(
              Effect.timeout(opensWithin),
              Effect.catchCause((cause) => Effect.logWarning(`Brain ${id} did not wake to continue a turn`, cause)),
            )
          }),
        { concurrency: 8, discard: true },
      )
    })
    // oxlint-disable-next-line ren/no-comments -- Who waited for a stop ends it. When that run failed, for example because the database was away, the brain would refuse work for ever.
    const endLostStops = Effect.gen(function* () {
      const before = DateTime.subtractDuration(
        DateTime.subtractDuration(yield* DateTime.now, savesWithin),
        Duration.times(BrainLifecycle.timing.stop, 2),
      )
      const lost = yield* database.db
        .select({ id: Database.Schema.brain.id })
        .from(Database.Schema.brain)
        .innerJoin(machines, eq(machines.id, Database.Schema.brain.machine_id))
        .where(
          and(
            lt(machines.stopping_since, DateTime.toDateUtc(before)),
            ne(machines.phase, "stopped"),
            BrainPlace.isOnDemand(registry),
          ),
        )
        .pipe(Effect.orDie)
      yield* Effect.forEach(lost, (brain) => Effect.flatMap(find(brain.id), giveUpStop), {
        concurrency: 8,
        discard: true,
      })
    })
    yield* Effect.andThen(endLostStops, wakeContinuing).pipe(
      Effect.withSpan("BrainHost.wakeContinuing"),
      Effect.withErrorReporting,
      Effect.ignoreCause,
      Effect.repeat(Schedule.spaced(wakes.every)),
      Effect.forkScoped,
    )

    yield* DurableRunner.register(CleanupRun, (payload) => DurableRunner.supervise(`cleanup:${payload.day}`, cleanup))
    yield* Effect.gen(function* () {
      yield* DurableRunner.ensure(CleanupRun, { day: DateTime.formatIsoDateUtc(yield* DateTime.now) })
    }).pipe(
      Effect.repeat(Schedule.spaced("1 hour")),
      Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
      Effect.withErrorReporting,
      Effect.forkScoped,
    )

    return Service.of({
      isManaged: () => Effect.succeed(false),
      target,
      awake,
      access: Effect.fn("BrainHost.openObject")(function* (brainId: Brain.ID) {
        const found = yield* find(brainId)
        if (found.isStopped) return { _tag: "Stopped" } as const
        return yield* Cache.get(opened, found.target).pipe(
          Effect.as({ _tag: "Ready", target: found.target } as const),
          Effect.catchCause((cause) =>
            Effect.gen(function* () {
              yield* Effect.logWarning(`Brain ${brainId} did not answer when its chat was opened`, cause)
              return { _tag: "Starting", phase: "waking", since: DateTime.toDateUtc(yield* DateTime.now) } as const
            }),
          ),
        )
      }),
      ensure: () => Effect.void,
      observe: (caller) =>
        database.db
          .update(Database.Schema.brain)
          .set({ last_pulled_at: sql`now()` })
          .where(eq(Database.Schema.brain.id, caller.brainId))
          .pipe(Effect.orDie, Effect.as(true)),
      hand: () => Effect.succeedNone,
      refreshNetwork: () => Effect.void,
      unavailable: (brainId) => Effect.flatMap(target(brainId), (found) => Cache.invalidate(opened, found)),
      // oxlint-disable-next-line ren/no-comments -- The next call of Ren raises the generation of the object, which first erases what an older one left there. A shutdown stops each brain one time, so it must not find one that starts behind it: the lock makes the start of a shutdown wait for this change.
      retry: Effect.fnUntraced(function* (brainId) {
        const found = yield* find(brainId)
        const spaces = Database.Schema.space
        yield* MachineRows.change(database, (transaction) =>
          Effect.gen(function* () {
            const space = (yield* transaction
              .select({ shutdown: spaces.shutdown_state })
              .from(spaces)
              .where(eq(spaces.id, found.owner.space_id))
              .for("share")).at(0)
            if (!space || space.shutdown) return
            yield* transaction
              .update(machines)
              .set({ phase: "ready", phase_since: sql`now()` })
              .where(and(isFound(found), eq(machines.phase, "stopped")))
          }),
        )
      }),
      notify: (brainId) => pushTo(client, brainId, awake(brainId)),
      stop: Effect.fn("BrainHost.stopObject")(function* (brainId: Brain.ID, reason: BrainLifecycle.StopReason) {
        const current = yield* find(brainId)
        if (current.isStopped) return []
        const since = yield* markStopping(current, reason)
        if (Option.isNone(since)) return []
        const answer = yield* askToStop(current, reason, since.value)
        if (answer.mayHaveMore) {
          yield* giveUpStop(current)
          return yield* new BrainUnsaved({ brainId, cause: Option.getOrUndefined(answer.problem) })
        }
        const problems = Option.toArray(answer.problem).map(
          (problem) => `Brain ${brainId} did not confirm that it stopped and saved: ${String(problem)}`,
        )
        const retired = yield* retire(current, reason, answer.interrupted)
        if (Option.isNone(retired)) return problems
        yield* egress.retire({ kind: "brain", id: brainId, generation: current.target.generation })
        const erased = yield* objects.erase(retired.value).pipe(
          Effect.as<ReadonlyArray<string>>([]),
          Effect.catchTag("MachineProvider.Failed", (error) => Effect.succeed([`${error.message}. Ren tries again`])),
        )
        return [...problems, ...erased]
      }),
      egressLogin: Effect.fn("BrainHost.egressLogin")(function* (brain, asked) {
        const workload = { kind: "brain", id: brain.brainId, generation: brain.generation } as const
        const login = asked.features?.includes(Feature.egress)
          ? yield* egress
              .entryFor({ workload, organizationId: brain.organizationId }, Option.fromUndefinedOr(asked.refusedLogin))
              .pipe(Effect.catchTag("CredentialCallers.Retired", () => Effect.succeedNone))
          : Option.none()
        yield* database.db
          .update(machines)
          .set({ egress: Option.isSome(login) })
          .where(
            and(
              eq(machines.id, Machine.ofBrain(brain.brainId)),
              MachineRows.isOf("brain", { organization_id: brain.organizationId, space_id: brain.spaceId }),
              eq(machines.generation, brain.generation),
              ne(machines.egress, Option.isSome(login)),
            ),
          )
          .pipe(Effect.orDie)
        return login
      }),
      cleanup,
      onInterrupted: () => Effect.void,
    })
  }),
)

export const layerManaged = Layer.effect(
  Service,
  Effect.gen(function* () {
    const lifecycle = yield* BrainLifecycle.Service
    const client = yield* BrainClient.Service
    return Service.of({
      isManaged: () => Effect.succeed(true),
      target: (brainId) =>
        lifecycle.ready(brainId).pipe(
          Effect.catchTags({
            "MachineLifecycle.Unavailable": (error) => Effect.fail(new BrainFailed({ reason: error.message })),
            "MachineLifecycle.Starting": (cause) => Effect.fail(new BrainUnavailable({ cause })),
          }),
        ),
      awake: lifecycle.awake,
      access: lifecycle.access,
      ensure: lifecycle.ensure,
      observe: lifecycle.observe,
      hand: lifecycle.hand,
      refreshNetwork: lifecycle.refreshNetwork,
      unavailable: lifecycle.check,
      retry: lifecycle.retry,
      notify: (brainId) => pushTo(client, brainId, lifecycle.awake(brainId)),
      stop: lifecycle.stop,
      egressLogin: () => Effect.succeedNone,
      cleanup: lifecycle.cleanup,
      onInterrupted: lifecycle.onInterrupted,
    })
  }),
)

// oxlint-disable-next-line ren/no-comments -- For a deployment that runs brains on machines and on a platform that starts them itself: each call goes to the host of its brain. A brain that changes its place stops on the old host before its space names the new one.
export const layerEach = Layer.effect(
  Service,
  Effect.gen(function* () {
    const registry = yield* Machines.Registry
    const database = yield* Database.Service
    const managed = Context.get(yield* Layer.build(layerManaged), Service)
    const objects = Context.get(yield* Layer.build(layerCloudflare), Service)
    const hostOf = (brainId: Brain.ID) =>
      BrainPlace.find(registry, brainId).pipe(
        Effect.provideService(Database.Service, database),
        Effect.map((provider) => (Option.exists(provider, Machines.isOnDemand) ? objects : managed)),
      )
    const on =
      <A, E>(call: (host: Interface, brainId: Brain.ID) => Effect.Effect<A, E>) =>
      (brainId: Brain.ID) =>
        Effect.flatMap(hostOf(brainId), (host) => call(host, brainId))
    return Service.of({
      isManaged: on((host, brainId) => host.isManaged(brainId)),
      target: on((host, brainId) => host.target(brainId)),
      awake: on((host, brainId) => host.awake(brainId)),
      access: on((host, brainId) => host.access(brainId)),
      ensure: on((host, brainId) => host.ensure(brainId)),
      observe: (brain, sessions) => Effect.flatMap(hostOf(brain.brainId), (host) => host.observe(brain, sessions)),
      hand: on((host, brainId) => host.hand(brainId)),
      refreshNetwork: on((host, brainId) => host.refreshNetwork(brainId)),
      unavailable: on((host, brainId) => host.unavailable(brainId)),
      retry: on((host, brainId) => host.retry(brainId)),
      notify: on((host, brainId) => host.notify(brainId)),
      stop: (brainId, reason) => Effect.flatMap(hostOf(brainId), (host) => host.stop(brainId, reason)),
      egressLogin: (brain, asked) => Effect.flatMap(hostOf(brain.brainId), (host) => host.egressLogin(brain, asked)),
      cleanup: Effect.andThen(managed.cleanup, objects.cleanup),
      onInterrupted: (listener) => Effect.andThen(managed.onInterrupted(listener), objects.onInterrupted(listener)),
    })
  }),
)
