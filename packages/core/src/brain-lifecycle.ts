export * as BrainLifecycle from "./brain-lifecycle.js"

import { Observability } from "@ren/schema/observability"
import { Database } from "@ren/db/database"
import type { CallingBrain, PullSession } from "@ren/brain-api/ren-api"
import { Brain } from "@ren/schema/brain"
import { Bundle } from "@ren/schema/bundle"
import { Machine } from "@ren/schema/machine"
import { Signature } from "@ren/schema/signature"
import type { Session } from "@ren/schema/session"
import { and, eq, exists, gt, inArray, isNotNull, isNull, lt, lte, not, or, sql, type SQL } from "drizzle-orm"
import {
  Cause,
  Clock,
  Config,
  Context,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Ref,
  Result,
  Schedule,
  Schema,
  Stream,
  Struct,
} from "effect"
import { WorkflowEngine } from "effect/workflow"
import { HttpClientError } from "effect/http"
import { BrainClient } from "./brain-client.js"
import { BrainPlace } from "./brain-place.js"
import { Bundles } from "./bundles.js"
import { DurableRunner } from "./durable-runner.js"
import { Deployment } from "./deployment.js"
import { MachineNetwork } from "./machine-network.js"
import { MachineRemoval } from "./machine-removal.js"
import { MachineRows } from "./machine-rows.js"
import { Hands } from "./hands.js"
import { MachineLifecycle } from "./machine-lifecycle.js"
import { MachineProvider } from "./machine-provider.js"
import { MachineState } from "./machine-state.js"
import { Machines } from "./machines.js"
import { OpenCodeStore } from "./session/opencode-store.js"
import { MachineEgress } from "./machine-egress.js"
import { PendingWork } from "./pending-work.js"
import { SessionNotes } from "./session-notes.js"
import { SpaceCompute } from "./space-compute.js"

export type Access = Machines.Access<BrainClient.Target>

export type StopReason = "shutdown" | "move"

export interface Interface extends Machines.Interface<Brain.ID, BrainClient.Target> {
  readonly ready: (
    brainId: Brain.ID,
  ) => Effect.Effect<BrainClient.Target, MachineLifecycle.Unavailable | MachineLifecycle.Starting>
  readonly awake: (brainId: Brain.ID) => Effect.Effect<Option.Option<BrainClient.Target>>
  // oxlint-disable-next-line ren/no-comments -- False when Ren retired the calling machine meanwhile. Then its report changes nothing.
  readonly observe: (caller: CallingBrain["Service"], sessions: ReadonlyArray<PullSession>) => Effect.Effect<boolean>
  // oxlint-disable-next-line ren/no-comments -- The brain's own machine as its chats' hand. It is behind the egress when its brain is.
  readonly hand: (brainId: Brain.ID) => Effect.Effect<Option.Option<Hands.Hand>>
  readonly refreshNetwork: (brainId: Brain.ID) => Effect.Effect<void>
  readonly cleanup: Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Stops the brain: an awake one refuses new work and saves within timing.stop; then Ren retires its generation, destroys its machine and keeps it stopped until new work. After a shutdown no turn continues; after a move each cut-off turn continues on the next brain. Returns what it could not confirm. A brain that runs and cannot save within timing.save does not move: it works on as before.
  readonly stop: (
    brainId: Brain.ID,
    reason: StopReason,
  ) => Effect.Effect<ReadonlyArray<string>, MachineLifecycle.Unsaved>
  readonly onInterrupted: (listener: (interrupted: Interrupted) => Effect.Effect<void>) => Effect.Effect<void>
}

// oxlint-disable-next-line ren/no-comments -- The chats that a lost machine stopped mid-turn. A repeated loss (within 30 minutes of the last one) fails them instead, so the next step is a person's, not another sandbox that dies the same way.
export interface Interrupted {
  readonly brainId: Brain.ID
  readonly sessionIds: ReadonlyArray<Session.ID>
  readonly repeated: boolean
}

export const timing = {
  stop: Duration.millis(MachineState.limitsMs.stop),
  pull: Duration.seconds(90),
  // oxlint-disable-next-line ren/no-comments -- How long a stop waits for a brain that could not save everything. Only the brain has those messages, so Ren does not delete them. The chats take no message meanwhile, so after this time the stop ends and they work on where they are. An outage or a deploy is normally over by then.
  save: Duration.minutes(10),
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/BrainLifecycle") {}

const CleanupRun = DurableRunner.make("BrainCleanup", {
  payload: { day: Schema.String },
  idempotencyKey: (payload) => `cleanup:${payload.day}`,
})

const BrainRun = DurableRunner.make("BrainRun", {
  payload: { brainId: Brain.ID, epoch: Schema.Int },
  idempotencyKey: (payload) => `brain:${payload.brainId}:${payload.epoch}`,
})

const brains = Database.Schema.brain
const table = Database.Schema.machine

const ownMachine = eq(table.id, brains.machine_id)

const bigParts = ["dependencies", "claude"] as const

const restarting = (error: unknown) =>
  HttpClientError.isHttpClientError(error) &&
  (error.reason._tag === "TransportError" ||
    ("response" in error.reason && [502, 503, 504].includes(error.reason.response.status)))

type Row = Omit<typeof table.$inferSelect, "id" | "space_id"> & typeof brains.$inferSelect

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const registry = yield* Machines.Registry
    const client = yield* BrainClient.Service
    const engine = yield* WorkflowEngine.WorkflowEngine
    const hands = yield* Hands.Service
    const compute = yield* SpaceCompute.Service
    const egress = yield* MachineEgress.Service
    const code = yield* Bundles.Service
    const wakeWithin = yield* Config.Duration("BRAIN_WAKE_TIMEOUT").pipe(
      Config.withDefault(MachineLifecycle.timing.wake),
    )
    const bootWithin = yield* Config.Duration("BRAIN_BOOT_TIMEOUT").pipe(
      Config.withDefault(MachineLifecycle.timing.boot),
    )
    const pullWithin = yield* Config.Duration("BRAIN_PULL_TIMEOUT").pipe(Config.withDefault(timing.pull))
    const savesWithin = yield* Config.Duration("BRAIN_SAVE_TIMEOUT").pipe(Config.withDefault(timing.save))
    const machineVariables = yield* Deployment.machineVariables
    const scope = yield* Effect.scope
    const interruptedListeners = yield* Ref.make<ReadonlyArray<(interrupted: Interrupted) => Effect.Effect<void>>>([])
    const network = yield* MachineNetwork.Service

    const rowOf = (found: {
      readonly brain: typeof brains.$inferSelect
      readonly machine: typeof table.$inferSelect
    }): Row => ({ ...found.machine, ...found.brain })

    const find = (brainId: Brain.ID) =>
      database.db
        .select({ brain: brains, machine: table })
        .from(brains)
        .innerJoin(table, ownMachine)
        .where(eq(brains.id, brainId))
        .pipe(
          Effect.orDie,
          Effect.map((rows) => Option.map(Option.fromNullishOr(rows.at(0)), rowOf)),
        )

    const read = (brainId: Brain.ID) =>
      Effect.flatMap(
        find(brainId),
        Option.match({
          onNone: () => Effect.die(new Error(`Brain ${brainId} does not exist`)),
          onSome: Effect.succeed,
        }),
      )

    const update = (
      row: MachineLifecycle.Owned<Brain.ID>,
      values: Partial<MachineLifecycle.Row<Brain.ID>>,
      only?: Pick<Row, "phase" | "generation">,
    ) =>
      MachineRows.update(
        database.db,
        Machine.ofBrain(row.id),
        Struct.omit(values, ["id", "organization_id", "space_id"]),
        and(
          MachineRows.isOf("brain", row),
          only && and(eq(table.phase, only.phase), eq(table.generation, only.generation)),
        ),
      ).pipe(Effect.orDie, Effect.asVoid)

    const pulled = Effect.fnUntraced(function* (target: BrainClient.Target) {
      yield* database.db
        .update(brains)
        .set({ last_pulled_at: yield* now })
        .from(table)
        .where(and(eq(brains.id, target.brainId), ownMachine, eq(table.generation, target.generation)))
        .pipe(Effect.orDie)
    })

    const expectedVersion = (parts: Bundle.Versions) =>
      Bundle.brainVersion(
        `${parts.brain}-${parts.dependencies}`,
        parts.starter ?? "",
        parts.claude ?? "",
        Bundle.executorVersion(`${parts.executor}-${parts.dependencies}`, parts.starter ?? ""),
      )

    // oxlint-disable-next-line ren/no-comments -- A brain that was made for a remote hand before every brain ran the executor names none. Its next update brings one.
    const isWhole = (row: Row, version: string, parts: Bundle.Versions) =>
      (row.hand_placement === "remote" && !parts.executor) || version === expectedVersion(parts)

    const targetOf = (row: Row): Option.Option<BrainClient.Target> =>
      row.url
        ? Option.some({
            brainId: row.id,
            generation: row.generation,
            organizationId: row.organization_id,
            url: row.url,
            keyIds: row.key_ids,
            egress: row.egress,
          })
        : Option.none()

    const now = Effect.map(Clock.currentTimeMillis, (millis) => new Date(millis))

    const tellInterrupted = (interrupted: Interrupted) =>
      Effect.flatMap(Ref.get(interruptedListeners), (listeners) =>
        Effect.forEach(
          listeners,
          (listener) =>
            listener(interrupted).pipe(
              Effect.catchCause((cause) => Effect.logError("A lost machine's chats could not be handled", cause)),
            ),
          { discard: true },
        ),
      ).pipe(Effect.withErrorReporting, Effect.forkIn(scope), Effect.asVoid)

    // oxlint-disable-next-line ren/no-comments -- A person shut the brain down, or nothing uses it: no chat of it continues by itself.
    const endChats = Effect.fnUntraced(function* (transaction: Database.Transaction, brainId: Brain.ID, at: Date) {
      yield* SessionNotes.dropContinuing(transaction, brainId)
      yield* OpenCodeStore.endBusyTurns(transaction, brainId, at, "interrupted", [])
      yield* transaction.update(brains).set({ hand: null }).where(eq(brains.id, brainId))
    })

    // oxlint-disable-next-line ren/no-comments -- What a change of the brain's machine does to its chats, in the same transaction. A generation that ends also ends its busy turns; each of them continues on the next machine, unless the machine was lost twice or a person shut it down.
    const changeChats = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      row: Row,
      change: MachineLifecycle.Change<Brain.ID>,
      at: Date,
    ) {
      const isEnding = Boolean(change.values.generation) && change.values.generation !== row.generation
      const outcome = change.chats.flatMap((action) => (action._tag === "InterruptChats" ? [action.outcome] : [])).at(0)
      if (change.chats.some((action) => action._tag === "NoteBusyChats"))
        yield* SessionNotes.noteBusyChats(transaction, row.id)
      if (!isEnding && Option.isNone(change.interrupted)) return Option.none<Interrupted>()
      if (isEnding) yield* SessionNotes.noteLostMessages(transaction, row.id)
      if (outcome === "shutdown") {
        yield* endChats(transaction, row.id, at)
        return Option.none<Interrupted>()
      }
      if (Option.isSome(change.interrupted))
        yield* SessionNotes.continueOnly(transaction, row.id, change.interrupted.value)
      if (!isEnding) return Option.none<Interrupted>()
      const sessionIds = yield* SessionNotes.interruptChats(transaction, row.id, {
        at,
        outcome: outcome ?? "interrupted",
        isDecided: Option.isSome(change.interrupted),
      })
      // oxlint-disable-next-line ren/no-comments -- After the notes, which read from the hand whether the files are lost.
      if (change.values.phase === "stopped")
        yield* transaction.update(brains).set({ hand: null }).where(eq(brains.id, row.id))
      if (!outcome) return Option.none<Interrupted>()
      yield* Effect.logWarning(`Brain ${row.id} is replaced; its busy chats are ${outcome}`)
      return Option.some<Interrupted>({ brainId: row.id, sessionIds, repeated: outcome === "failed" })
    })

    const change = Effect.fn("BrainLifecycle.change")(function* (
      owned: MachineLifecycle.Owned<Brain.ID>,
      decide: (row: Row) => Effect.Effect<MachineLifecycle.Change<Brain.ID>>,
    ) {
      const at = yield* now
      const changed = yield* MachineRows.change(database, (transaction) =>
        Effect.gen(function* () {
          const found = (yield* transaction
            .select({ brain: brains, machine: table })
            .from(brains)
            .innerJoin(table, ownMachine)
            .where(and(eq(brains.id, owned.id), MachineRows.isOf("brain", owned)))
            .for("no key update")).at(0)
          if (!found) return Option.none()
          const row = rowOf(found)
          const decided = yield* decide(row)
          if (Object.keys(decided.values).length > 0)
            yield* MachineRows.update(transaction, Machine.ofBrain(owned.id), Struct.omit(decided.values, ["id"]))
          // oxlint-disable-next-line ren/no-comments -- Before the notes, which say whether the files are lost.
          yield* PendingWork.follow(
            transaction,
            { machineId: Machine.ofBrain(owned.id), brainId: owned.id },
            row,
            decided.values,
          )
          return Option.some({
            row,
            interrupted: yield* changeChats(transaction, row, decided, at),
          })
        }),
      )
      if (Option.isSome(changed) && Option.isSome(changed.value.interrupted))
        yield* tellInterrupted(changed.value.interrupted.value)
      return Option.map(changed, (found) => found.row)
    })

    // oxlint-disable-next-line ren/no-comments -- The brains that Ren makes machines for. The others can have a row here too, in a phase that means nothing for a machine.
    const isMade = not(BrainPlace.isOnDemand(registry))

    // oxlint-disable-next-line ren/no-comments -- A new brain gets its space's brain provider, else the deployment's first. The start of a create stores it, and the brain keeps it until its generation ends: that provider can have made the machine already. Ren does not start when a brain runs on one it does not register, and a brain without a machine then gets another one.
    const providerOf = Effect.fnUntraced(function* (row: Row): Effect.fn.Return<MachineProvider.Provider> {
      const space = (yield* database.db
        .select({ provider: Database.Schema.space.brain_provider })
        .from(Database.Schema.space)
        .where(eq(Database.Schema.space.id, row.space_id))
        .pipe(Effect.orDie)).at(0)
      const isKept = Machines.brains(registry).some(
        (provider) => provider.id === row.provider && !Machines.isOnDemand(provider),
      )
      const chosen = BrainPlace.providerOf(
        { ...row, binding: row.binding ?? isKept, spaceProvider: space?.provider ?? null },
        registry,
      )
      if (!chosen) return yield* Effect.die(new Error("This Ren registers no provider for brains"))
      return yield* registry.get(chosen).pipe(Effect.orDie)
    })

    // oxlint-disable-next-line ren/no-comments -- A brain with a host list reaches the machines of its chats' hands too.
    const withHandHosts = Effect.fnUntraced(function* (limited: Option.Option<ReadonlyArray<string>>, row: Row) {
      if (Option.isNone(limited)) return limited
      const handHosts = yield* hands.handHosts(row.id, row.space_id)
      return Option.some([...new Set([...limited.value, ...handHosts])].toSorted())
    })

    // oxlint-disable-next-line ren/no-comments -- A space's brain template, whatever its hand: the brain's machine runs the template's last image that built, and keeps to its host list. Read only at a start or wake.
    const desiredSetup = Effect.fnUntraced(function* (row: Row) {
      const templates = Database.Schema.machine_template
      const found = (yield* database.db
        .select({
          id: templates.id,
          image: templates.image,
          config: templates.image_config,
          system: templates.image_system,
          networking: templates.networking,
        })
        .from(Database.Schema.space)
        .leftJoin(
          templates,
          and(eq(templates.id, Database.Schema.space.brain_template_id), isNull(templates.archived_at)),
        )
        .where(eq(Database.Schema.space.id, row.space_id))
        .pipe(Effect.orDie)).at(0)
      if (!found?.id || !found.networking)
        return { config: {}, image: Option.none(), hosts: Option.none() } satisfies MachineLifecycle.DesiredSetup
      const template = { machineTemplateId: found.id, config: found.config }
      const hosts = yield* withHandHosts(
        yield* network.hostsOf({ kind: "brain", id: row.id, generation: row.generation }, found.networking),
        row,
      )
      return {
        config: {},
        image: Option.map(
          Option.all({ name: Option.fromNullishOr(found.image), config: Option.fromNullishOr(template.config) }),
          (built) => ({
            name: built.name,
            template: {
              machineTemplateId: template.machineTemplateId,
              config: built.config,
              system: found.system,
            },
          }),
        ),
        hosts,
      } satisfies MachineLifecycle.DesiredSetup
    })

    // oxlint-disable-next-line ren/no-comments -- The live host list of the template the brain applied, not of a newer setting that waits for its wake.
    const appliedHosts = Effect.fnUntraced(function* (row: Row) {
      const templateId = row.image_template?.machineTemplateId
      if (!templateId) return Option.none<ReadonlyArray<string>>()
      const found = (yield* database.db
        .select({ networking: Database.Schema.machine_template.networking })
        .from(Database.Schema.machine_template)
        .where(eq(Database.Schema.machine_template.id, templateId))
        .pipe(Effect.orDie)).at(0)
      if (!found) return Option.none<ReadonlyArray<string>>()
      return yield* withHandHosts(
        yield* network.hostsOf({ kind: "brain", id: row.id, generation: row.generation }, found.networking),
        row,
      )
    })

    const machines = MachineLifecycle.make<Brain.ID, Row, BrainClient.Target, unknown, MachineRows.Contended>({
      kind: "brain",
      egress,
      workload: (row) => ({ kind: "brain", id: row.id, generation: row.generation }),
      providerOf,
      bootWithin,
      wakeWithin,
      savesWithin,
      find,
      update,
      change,
      isNeeded: (brainId) =>
        database.db
          .select({ id: brains.id })
          .from(brains)
          .where(and(eq(brains.id, brainId), SessionNotes.isContinuing(brains.id)))
          .pipe(
            Effect.orDie,
            Effect.map((rows) => rows.length > 0),
          ),
      staysStopped: (row) =>
        database.db
          .select({ state: Database.Schema.space.shutdown_state })
          .from(Database.Schema.space)
          .where(eq(Database.Schema.space.id, row.space_id))
          .pipe(
            Effect.orDie,
            Effect.map((rows) => Boolean(rows.at(0)?.state)),
          ),
      hasWork: (brainId) => PendingWork.hasChats(database, { machineId: Machine.ofBrain(brainId), brainId }),
      moveWork: (row, previous) =>
        DurableRunner.ensure(
          PendingWork.MoveRun,
          PendingWork.payloadOf({ id: Machine.ofBrain(row.id), generation: row.generation }, previous),
        ).pipe(Effect.provideService(WorkflowEngine.WorkflowEngine, engine)),
      remove: (life, machine) => MachineRemoval.destroy(database, life, machine),
      providerNamed: (id) => registry.get(id).pipe(Effect.orDie),
      start: (row) =>
        DurableRunner.ensure(BrainRun, { brainId: row.id, epoch: row.run_epoch }).pipe(
          Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
        ),
      hasEnded: (row) =>
        DurableRunner.hasEnded(BrainRun, { brainId: row.id, epoch: row.run_epoch }).pipe(
          Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
        ),
      desiredSetup,
      appliedHosts,
      applySettings: (row) =>
        compute.applySettings(row.id, { machine: "running" }).pipe(Effect.map((plan) => plan._tag === "Apply")),
      startup: Effect.fnUntraced(function* (row, format) {
        const bundles = yield* code[format]
        yield* compute.applySettings(row.id, { machine: "new" })
        const variables = {
          REN_URL: client.renUrl,
          REN_BRAIN_ID: row.id,
          REN_BRAIN_GENERATION: String(row.generation),
          BRAIN_PUBLIC_KEYS: Schema.encodeSync(Signature.PublicKeys)(client.publicKeys),
          ...machineVariables({
            "ren.organization.id": row.organization_id,
            "ren.space.id": row.space_id,
            "ren.brain.id": row.id,
            "ren.brain.generation": String(row.generation),
          }),
          ...(yield* hands.executorVariables(Machine.ofBrain(row.id), row.generation)),
          ...(Option.isSome(bundles) && {
            REN_BUNDLES: Schema.encodeSync(Bundle.Downloads)(yield* code.downloads(bundles.value)),
          }),
        }
        return {
          variables,
          bundles: Option.match(bundles, { onNone: () => null, onSome: Bundle.versionsOf }),
          created: database.db
            .update(brains)
            .set({ key_ids: client.publicKeys.map((key) => key.id) })
            .from(table)
            .where(
              and(eq(brains.id, row.id), ownMachine, eq(table.phase, "creating"), eq(table.generation, row.generation)),
            )
            .pipe(Effect.orDie, Effect.asVoid),
        }
      }),
      target: targetOf,
      running: Effect.fnUntraced(function* (target, row) {
        const api = yield* client.brain(target)
        const found = yield* api.brain["brain.state"]().pipe(
          Effect.retry({ schedule: Schedule.spaced(MachineLifecycle.timing.poll) }),
          Effect.repeat({
            until: (state) => !state.version.endsWith("-pending"),
            schedule: Schedule.spaced(MachineLifecycle.timing.poll),
          }),
          Effect.mapError(
            () => new MachineLifecycle.Unreachable({ message: "did not answer the running release probe" }),
          ),
        )
        if (found.brain !== row.id || found.generation !== row.generation)
          return yield* new MachineProvider.Failed({
            message: "A different brain or generation answered the release probe",
          })
        if (row.bundles && found.version === expectedVersion(row.bundles)) return row.bundles
        const parts = Bundles.reported("brain", found.version)
        if (parts && isWhole(row, found.version, parts))
          return { ...parts, executor: parts.executor || row.bundles?.executor || "" }
        if (row.provider === "local" && row.bundles) return row.bundles
        return yield* new MachineProvider.Failed({
          message: "The brain reported an incomplete release. Retry the wake.",
        })
      }),
      boot: Effect.fnUntraced(function* (target, within, row) {
        const api = yield* client.brain(target)
        // oxlint-disable-next-line ren/no-comments -- Local runs the checkout directly. A legacy image reports only the source and dependencies tree.
        const wanted = row.bundles?.brain && row.provider !== "local" ? expectedVersion(row.bundles) : undefined
        // oxlint-disable-next-line ren/no-comments -- Ready means the brain answers and has reached Ren with a pull, so a brain whose path to Ren is broken (egress, CA, DNS) fails with that reason instead of looking ready. The last try's reason is the one reported. An older brain does not report pulledAt.
        const booted = yield* api.brain["brain.state"]().pipe(
          Effect.mapError(() => `The brain did not answer within ${Duration.format(within)}`),
          Effect.flatMap((found) => {
            if (found.brain !== row.id || found.generation !== row.generation || (wanted && found.version !== wanted))
              return Effect.fail(`The brain did not start the requested release within ${Duration.format(within)}`)
            // ast-grep-ignore: no-nullish-comparison, -- null is "not yet pulled"; an older brain leaves pulledAt out and is not waited for
            return found.pulledAt === null
              ? Effect.fail(`The brain answers but did not reach Ren within ${Duration.format(within)}`)
              : Effect.void
          }),
          Effect.timeoutOrElse({
            duration: MachineLifecycle.timing.probeTimeout,
            orElse: () => Effect.fail(`The brain did not answer within ${Duration.format(within)}`),
          }),
          Effect.retry({
            schedule: Schedule.spaced(MachineLifecycle.timing.poll).pipe(Schedule.upTo({ duration: within })),
          }),
          Effect.result,
        )
        if (Result.isFailure(booted)) return Option.some(booted.failure)
        return yield* pulled(target).pipe(Effect.as(Option.none()))
      }),
      wake: Effect.fnUntraced(function* (target, within) {
        const api = yield* client.brain(target)
        const woke = yield* api.brain["brain.wake"]().pipe(
          Effect.retry({ schedule: Schedule.spaced(MachineLifecycle.timing.poll) }),
          Effect.timeoutOption(within),
        )
        if (Option.isSome(woke)) return yield* pulled(target).pipe(Effect.as(true))
        // oxlint-disable-next-line ren/no-comments -- A slow wake is not a dead brain: Ren replaces it only when /ren/state does not answer either.
        const answers = yield* api.brain["brain.state"]().pipe(Effect.timeoutOption("10 seconds"), Effect.option)
        if (Option.isNone(answers) || Option.isNone(answers.value)) {
          yield* Effect.logWarning(
            `Brain ${target.brainId} did not confirm its wake in time and does not answer; Ren replaces it`,
          )
          return false
        }
        yield* Effect.logWarning(
          `Brain ${target.brainId} answers but did not confirm its wake within ${Duration.format(within)}`,
        )
        return yield* pulled(target).pipe(Effect.as(true))
      }),
      changeAtWake: Effect.fnUntraced(function* (row, format) {
        const plan = yield* compute.check(row.id)
        if (plan._tag === "Replace") {
          yield* Effect.logInfo(`Brain ${row.id} is replaced at its wake: ${plan.reason}`)
          return "replace" as const
        }
        const bundles = yield* code[format]
        if (Option.isNone(bundles)) return "current" as const
        if (!row.bundles) return "replace" as const
        return Bundles.matches("brain", row.bundles, Bundle.versionsOf(bundles.value))
          ? ("current" as const)
          : ("update" as const)
      }),
      updateInPlace: Effect.fnUntraced(function* (row, target, steps, format) {
        const bundles = Option.getOrElse(yield* code[format], () => [])
        const versions = Bundle.versionsOf(bundles)
        const isLong = steps.length > 0 || bigParts.some((kind) => row.bundles?.[kind] !== versions[kind])
        const api = yield* client.brain(target)
        const tree = Bundle.treeOf(bundles, "brain")
        const wanted = expectedVersion(versions)
        const install = Effect.fnUntraced(function* (
          parts: ReadonlyArray<Bundle.Info>,
          commands: typeof steps,
          expected: string,
        ) {
          yield* api.brain["brain.update"]({
            payload: { bundles: yield* code.downloads(parts), steps: commands, ...(row.image && { image: row.image }) },
          }).pipe(
            Effect.retry({
              while: restarting,
              schedule: Schedule.spaced(MachineLifecycle.timing.poll).pipe(Schedule.upTo({ duration: bootWithin })),
            }),
            Effect.mapError((error) => error.message),
          )
          if (!parts.length) return
          yield* api.brain["brain.state"]().pipe(
            Effect.retry({ schedule: Schedule.spaced(MachineLifecycle.timing.poll) }),
            Effect.mapError((error) => error.message),
            Effect.repeat({
              until: (state) =>
                state.generation === row.generation &&
                state.brain === row.id &&
                (state.version === expected || state.version === wanted),
              schedule: Schedule.spaced(MachineLifecycle.timing.poll),
            }),
            Effect.timeoutOrElse({
              duration: bootWithin,
              orElse: () =>
                Effect.fail(`The brain did not answer with version ${expected} within ${Duration.format(bootWithin)}`),
            }),
          )
        })
        // oxlint-disable-next-line ren/no-comments -- A new image can start the last legacy brain before publication. Its update decoder accepts only three kinds. First start the new brain on those three, then let it install the remaining parts. Both calls use the same release.
        const transition = Boolean(versions.starter && !row.bundles?.starter)
        const installed = yield* Effect.gen(function* () {
          if (transition) {
            const running = yield* api.brain["brain.state"]().pipe(
              Effect.retry({ while: restarting, schedule: Schedule.spaced(MachineLifecycle.timing.poll) }),
              Effect.timeout(bootWithin),
              Effect.mapError(() => "Could not determine the running brain release"),
            )
            if (running.generation !== row.generation || running.brain !== row.id)
              return yield* Effect.fail("Another brain answered the update probe")
            if (running.version === wanted && steps.length === 0) return
            if (!Bundles.reported("brain", running.version)?.starter)
              yield* install(
                bundles.filter((part) => part.kind !== "starter" && part.kind !== "claude"),
                [],
                tree,
              )
          }
          yield* install(bundles, steps, wanted)
        }).pipe(
          Effect.timeoutOrElse({
            duration: isLong ? MachineLifecycle.timing.download : bootWithin,
            orElse: () => Effect.fail("the brain did not answer"),
          }),
          Effect.result,
        )
        if (Result.isFailure(installed)) return Option.some(installed.failure)
        if (!bundles.length) return Option.none()
        yield* update(row, { bundles: versions }, { phase: "updating", generation: row.generation })
        return Option.none()
      }),
      // oxlint-disable-next-line ren/no-comments -- A brain that does not read the reason, such as one of this release, does a shutdown for each: it ends its turns, and Ren's marks continue them.
      askToStop: (target, reason) =>
        client.brain(target).pipe(
          Effect.flatMap((api) => api.brain["brain.stop"]({ query: { reason } })),
          Effect.timeout(timing.stop),
          Effect.map((answer) => ({
            problems: answer.drained ? [] : [`Brain ${target.brainId} did not sync all its chats before it stopped`],
            interrupted: Option.fromUndefinedOr(answer.interrupted),
          })),
          Effect.catchCause((cause) =>
            Effect.succeed({
              problems: [
                `Brain ${target.brainId} did not confirm that it stopped and synced: ${String(Cause.squash(cause))}`,
              ],
              interrupted: Option.none(),
            }),
          ),
        ),
      // oxlint-disable-next-line ren/no-comments -- A brain answers only while it also reaches Ren. One that answers Ren but has not pulled within pullWithin counts as silent, so it is replaced after `silent` like one that does not answer. An older brain leaves pulledAt out.
      answers: (target) =>
        client.brain(target).pipe(
          Effect.flatMap((api) => api.brain["brain.state"]()),
          Effect.timeoutOption(MachineLifecycle.timing.probeTimeout),
          Effect.option,
          Effect.flatMap((answered) =>
            Effect.map(DateTime.now, (at) => {
              if (Option.isNone(answered) || Option.isNone(answered.value)) return false
              const state = answered.value.value
              if (!("pulledAt" in state)) return true
              return Option.exists(Option.fromNullishOr(state.pulledAt), (pulledAt) =>
                Duration.isLessThan(DateTime.distance(pulledAt, at), pullWithin),
              )
            }),
          ),
        ),
    })

    yield* Stream.mergeAll(
      registry.providers.flatMap((provider) => (provider.lost ? [provider.lost] : [])),
      { concurrency: "unbounded" },
    ).pipe(
      Stream.runForEach((lost) =>
        lost.kind === "brain" ? machines.gone({ id: lost.id, generation: lost.generation }) : Effect.void,
      ),
      Effect.withErrorReporting,
      Effect.forkScoped,
    )

    // oxlint-disable-next-line ren/no-comments -- An awake brain pulls every 30 s, also when no person or call uses it. A ready brain whose keep-alive runs and that has not pulled within pullWithin is checked, so a frozen sandbox or a silent brain is found without an access. Right after Ren starts, no pull has reached it yet, so it waits one pullWithin first.
    yield* Effect.gen(function* () {
      yield* SessionNotes.adoptMarks(database)
      const at = yield* now
      const chats = Database.Schema.agent_session
      // oxlint-disable-next-line ren/no-comments -- Only Ren extends the keep-alive of a brain in a turn, so a brain can pause in its turn while Ren is away. Its pulls then stopped before its keep-alive did. One whose turn is stuck pulled until its end: it stays asleep, or this would wake it without end.
      const pausedInTurn = and(
        lte(table.keep_alive_until, at),
        or(
          isNull(brains.last_pulled_at),
          lt(
            brains.last_pulled_at,
            sql`${table.keep_alive_until} - ${Duration.toMillis(pullWithin)}::float8 * interval '1 millisecond'`,
          ),
        ),
        exists(
          database.db
            .select({ id: chats.id })
            .from(chats)
            .innerJoin(Database.Schema.space, eq(Database.Schema.space.id, chats.space_id))
            .where(
              and(
                eq(chats.brain_id, brains.id),
                isNull(chats.archived_at),
                isNull(Database.Schema.space.archived_at),
                OpenCodeStore.isBusy(chats.id),
              ),
            ),
        ),
      )
      const before = (duration: Duration.Duration) => MachineLifecycle.earlier(at, duration)
      const silent = yield* database.db
        .select({ id: brains.id })
        .from(brains)
        .innerJoin(table, ownMachine)
        .where(
          and(
            isMade,
            eq(table.phase, "ready"),
            or(
              pausedInTurn,
              and(
                gt(table.keep_alive_until, at),
                or(
                  isNull(brains.last_pulled_at),
                  lt(brains.last_pulled_at, before(pullWithin)),
                  // oxlint-disable-next-line ren/no-comments -- One that lost an answer is asked again, so an answer ends the silence that Ren counts.
                  gt(table.unanswered_since, before(Duration.millis(MachineState.limitsMs.silent))),
                ),
              ),
            ),
          ),
        )
        .pipe(Effect.orDie)
      yield* Effect.forEach(silent, (row) => machines.check(row.id), { concurrency: 8, discard: true })
      yield* Effect.forEach(
        yield* database.db
          .select({ id: brains.id })
          .from(brains)
          .innerJoin(table, ownMachine)
          .where(and(isMade, MachineRows.isOverdue(at)))
          .pipe(Effect.orDie),
        (row) => machines.recover(row.id),
        { concurrency: 8, discard: true },
      )
      // oxlint-disable-next-line ren/no-comments -- A brain that failed and whose retry time passed, or that Ren lost, starts again with no access when a chat waits to continue on it; access does the start.
      const due = yield* database.db
        .select({ id: brains.id })
        .from(brains)
        .innerJoin(table, ownMachine)
        .where(
          and(
            isMade,
            or(and(eq(table.phase, "failed"), lt(table.retry_at, at)), eq(table.phase, "creating")),
            SessionNotes.isContinuing(brains.id),
          ),
        )
        .pipe(Effect.orDie)
      yield* Effect.forEach(due, (row) => machines.access(row.id), { concurrency: 8, discard: true })
    }).pipe(
      // oxlint-disable-next-line ren/no-comments -- One failed round, such as a lost database connection, must not end the next ones.
      Effect.catchCause((cause) => Effect.logError("The sweep of the brains failed", cause)),
      Effect.repeat(Schedule.spaced(Duration.divideUnsafe(pullWithin, 3))),
      Effect.delay(pullWithin),
      Effect.withErrorReporting,
      Effect.forkScoped,
    )

    // oxlint-disable-next-line ren/no-comments -- At boot, Ren reaches each running brain once, so its Ren token carries Ren's current address. Asleep brains learn it at their wake.
    yield* Effect.gen(function* () {
      yield* SessionNotes.adoptMarks(database)
      const running = yield* database.db
        .select({ brain: brains, machine: table })
        .from(brains)
        .innerJoin(table, ownMachine)
        .where(and(eq(table.phase, "ready"), gt(table.keep_alive_until, yield* now)))
        .pipe(Effect.orDie)
      yield* Effect.forEach(
        running.map(rowOf),
        (row) =>
          Option.match(targetOf(row), {
            onNone: () => Effect.void,
            onSome: (target) =>
              client.brain(target).pipe(
                Effect.flatMap((api) => api.brain["brain.state"]()),
                Effect.timeout(MachineLifecycle.timing.wake),
                Effect.catchCause((cause) =>
                  Effect.logWarning(`Brain ${row.id} did not answer Ren's boot call`, cause),
                ),
              ),
          }),
        { concurrency: 8, discard: true },
      )
    }).pipe(Effect.withErrorReporting, Effect.forkScoped)

    const cleanup = Effect.gen(function* () {
      const chats = Database.Schema.agent_session
      const hasChats = exists(
        database.db
          .select({ id: chats.id })
          .from(chats)
          .where(and(eq(chats.brain_id, brains.id), isNull(chats.archived_at))),
      )
      const hourAgo = MachineLifecycle.earlier(yield* now, "1 hour")
      const unused = (only?: SQL) =>
        database.db
          .select({ brain: brains, machine: table })
          .from(brains)
          .innerJoin(table, ownMachine)
          .innerJoin(Database.Schema.space, eq(Database.Schema.space.id, brains.space_id))
          .where(
            and(
              only,
              isMade,
              // oxlint-disable-next-line ren/no-comments -- An unused brain rests in `creating` with no machine. One that came there just now can have its machine on the way.
              or(
                isNotNull(table.binding),
                inArray(table.phase, ["capacity", "replacing"]),
                and(eq(table.phase, "creating"), gt(table.phase_since, hourAgo)),
              ),
              or(isNotNull(Database.Schema.space.archived_at), not(hasChats)),
            ),
          )
          .pipe(Effect.orDie)
      // oxlint-disable-next-line ren/no-comments -- Each destroy waits for a provider, and a person can begin to use the next brain meanwhile. So Ren asks for each one again just before its destroy.
      yield* Effect.forEach(
        yield* unused(),
        Effect.fnUntraced(function* (found) {
          const still = (yield* unused(eq(brains.id, found.brain.id))).map(rowOf).at(0)
          if (!still) return
          const reason = yield* MachineRemoval.whyNot(
            database.db,
            { kind: "brain", id: still.id, generation: still.generation, owner: still },
            { endsRow: true },
          )
          if (Option.isSome(reason))
            return yield* Effect.logDebug(`The machine of brain ${still.id} stays: ${reason.value.text}`)
          yield* machines.destroyIdle(still)
          // oxlint-disable-next-line ren/no-comments -- A chat can come after the question above. The run that its message started ended with the machine, so this starts the next one.
          const needed = yield* database.db
            .select({ id: brains.id })
            .from(brains)
            .innerJoin(Database.Schema.space, eq(Database.Schema.space.id, brains.space_id))
            .where(and(eq(brains.id, still.id), isNull(Database.Schema.space.archived_at), hasChats))
            .pipe(Effect.orDie)
          if (needed.length > 0) yield* machines.ensure(still.id)
        }),
        { discard: true },
      )
      yield* MachineProvider.destroyStray(registry.providers, "brain", (life, machine) =>
        MachineRemoval.destroy(database, life, machine),
      )
      const busy = yield* database.db
        .selectDistinct({ brainId: chats.brain_id })
        .from(chats)
        .innerJoin(brains, eq(brains.id, chats.brain_id))
        .innerJoin(table, ownMachine)
        .where(and(OpenCodeStore.isBusy(chats.id), isMade))
        .pipe(Effect.orDie)
      yield* Effect.forEach(busy, (each) => machines.check(each.brainId), { discard: true })
      yield* hands.cleanup
    }).pipe(Effect.withSpan("BrainLifecycle.cleanup"))

    yield* DurableRunner.register(CleanupRun, (payload) => DurableRunner.supervise(`cleanup:${payload.day}`, cleanup))

    yield* Effect.gen(function* () {
      const day = DateTime.formatIsoDateUtc(yield* DateTime.now)
      yield* DurableRunner.ensure(CleanupRun, { day })
    }).pipe(
      Effect.repeat(Schedule.spaced("1 hour")),
      Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
      Effect.withErrorReporting,
      Effect.forkScoped,
    )

    yield* DurableRunner.register(BrainRun, (payload) =>
      DurableRunner.supervise(
        `brain:${payload.brainId}`,
        machines
          .run(payload.brainId, payload.epoch)
          .pipe(Observability.Trace.brainRun, Effect.annotateSpans("ren.brain.id", payload.brainId)),
      ),
    )

    return Service.of({
      ensure: machines.ensure,
      access: machines.access,
      check: machines.check,
      retry: machines.retry,
      awake: machines.awake,
      ready: machines.ready,
      refreshNetwork: machines.refreshNetwork,
      observe: Effect.fn("BrainLifecycle.observe")(function* (
        caller: CallingBrain["Service"],
        sessions: ReadonlyArray<PullSession>,
      ) {
        const at = yield* now
        const busy = sessions.filter((session) => session.busy)
        const observed = yield* MachineRows.change(database, (transaction) =>
          Effect.gen(function* () {
            const found = (yield* MachineRows.lockBrain(transaction, caller)).at(0)
            if (!found) return Option.none<Row>()
            const row = rowOf(found)
            const progressed = busy.some((session) => row.progress?.[session.id] !== session.progress)
            yield* transaction
              .update(brains)
              .set({
                progress: Object.fromEntries(sessions.map((session) => [session.id, session.progress])),
                last_pulled_at: at,
              })
              .where(eq(brains.id, row.id))
            if (!progressed) return Option.some(row)
            yield* MachineRows.update(transaction, found.machine.id, { last_progress_at: at })
            return Option.some({ ...row, last_progress_at: at })
          }),
        )
        if (Option.isNone(observed)) return false
        const row = observed.value
        const background = sessions.filter((session) => session.background === true).map((session) => session.id)
        yield* machines.keepAwake(row, { isBusy: busy.length > 0, hasBackground: background.length > 0 })
        if (row.last_progress_at) yield* hands.keepAwake(background, row.last_progress_at)
        return true
      }),
      cleanup,
      stop: machines.stop,
      onInterrupted: Effect.fn("BrainLifecycle.onInterrupted")(function* (
        listener: (interrupted: Interrupted) => Effect.Effect<void>,
      ) {
        yield* Ref.update(interruptedListeners, (listeners) => [...listeners, listener])
      }),
      hand: Effect.fn("BrainLifecycle.hand")(function* (brainId: Brain.ID) {
        const row = yield* read(brainId)
        // oxlint-disable-next-line ren/no-comments -- An older Ren made some brains without an executor, so their own machine is no hand until its next wake replaces it.
        if (!row.binding || row.hand_placement === "remote") return Option.none()
        const provider = yield* providerOf(row)
        if (provider.brain?._tag !== "HasOwnHand") return Option.none()
        const own = provider.brain.ownHand(row.binding)
        return Option.some<Hands.Hand>({
          brainId,
          generation: row.generation,
          hasOldId: Boolean(row.old_id),
          url: own.url,
          renUrl: own.renUrl,
          readySince: row.phase_since,
          workspace: own.root,
          egress: row.egress,
          canMount: provider.canMount,
        })
      }),
    })
  }),
).pipe(Layer.provide(SpaceCompute.layer))
