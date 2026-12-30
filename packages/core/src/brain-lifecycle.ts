export * as BrainLifecycle from "./brain-lifecycle.js"

import { Observability } from "@ren/schema/observability"
import { Database } from "@ren/db/database"
import type { PullSession } from "@ren/brain-api/ren-api"
import { Brain } from "@ren/schema/brain"
import { Bundle } from "@ren/schema/bundle"
import { Machine } from "@ren/schema/machine"
import type { MachineTemplate } from "@ren/schema/machine-template"
import { Signature } from "@ren/schema/signature"
import type { Session } from "@ren/schema/session"
import { and, eq, exists, gt, inArray, isNotNull, isNull, lt, notExists, notInArray, or, sql } from "drizzle-orm"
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
import { Bundles } from "./bundles.js"
import { DurableRunner } from "./durable-runner.js"
import { Deployment } from "./deployment.js"
import { MachineNetwork } from "./machine-network.js"
import { MachineRows } from "./machine-rows.js"
import { Hands } from "./hands.js"
import type { MachineAccess } from "./machine-access.js"
import { MachineLifecycle } from "./machine-lifecycle.js"
import { MachineProvider } from "./machine-provider.js"
import { BrainProvider } from "./brain-provider.js"
import { OpenCodeStore } from "./session/opencode-store.js"
import { MachineEgress } from "./machine-egress.js"
import { SpaceCompute } from "./space-compute.js"

export type Access = MachineAccess.Access<BrainClient.Target>

export interface Interface extends MachineAccess.Interface<Brain.ID, BrainClient.Target> {
  readonly ready: (
    brainId: Brain.ID,
  ) => Effect.Effect<BrainClient.Target, MachineLifecycle.Unavailable | MachineLifecycle.Starting>
  readonly awake: (brainId: Brain.ID) => Effect.Effect<Option.Option<BrainClient.Target>>
  readonly observe: (brainId: Brain.ID, sessions: ReadonlyArray<PullSession>) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- The brain's own machine as its chats' hand. It is behind the egress when its brain is.
  readonly hand: (brainId: Brain.ID) => Effect.Effect<Option.Option<Hands.Hand>>
  readonly refreshNetwork: (brainId: Brain.ID) => Effect.Effect<void>
  readonly cleanup: Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- A shutdown of the brain: an awake brain refuses new work and syncs within stopWithin; then Ren retires its generation, stops it until new work and destroys its machine. Returns what it could not confirm.
  readonly stop: (brainId: Brain.ID) => Effect.Effect<ReadonlyArray<string>>
  readonly onInterrupted: (listener: (interrupted: Interrupted) => Effect.Effect<void>) => Effect.Effect<void>
}

// oxlint-disable-next-line ren/no-comments -- The chats that a lost machine stopped mid-turn. A repeated loss (within timing.relapse of the last one) fails them instead, so the next step is a person's, not another sandbox that dies the same way.
export interface Interrupted {
  readonly brainId: Brain.ID
  readonly sessionIds: ReadonlyArray<Session.ID>
  readonly repeated: boolean
}

export const timing = {
  stop: Duration.seconds(60),
  pull: Duration.seconds(90),
  relapse: Duration.minutes(30),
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
    const registry = yield* BrainProvider.Registry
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
      row: Pick<Row, "id" | "organization_id" | "space_id">,
      values: Partial<MachineLifecycle.Row<Brain.ID>>,
      only?: Partial<Pick<Row, "phase" | "generation">>,
    ) =>
      MachineRows.update(
        database.db,
        Machine.ofBrain(row.id),
        Struct.omit(values, ["id", "organization_id", "space_id"]),
        and(
          MachineRows.isOf("brain", row),
          only?.phase ? eq(table.phase, only.phase) : undefined,
          only?.generation ? eq(table.generation, only.generation) : undefined,
        ),
      ).pipe(Effect.orDie)

    const pulled = Effect.fnUntraced(function* (brainId: Brain.ID) {
      yield* database.db
        .update(brains)
        .set({ last_pulled_at: yield* now })
        .where(eq(brains.id, brainId))
        .pipe(Effect.orDie)
    })

    const expectedVersion = (row: Row, parts: Bundle.Versions) =>
      Bundle.brainVersion(
        `${parts.brain}-${parts.dependencies}`,
        parts.starter ?? "",
        parts.claude ?? "",
        row.hand_placement === "remote"
          ? ""
          : Bundle.executorVersion(`${parts.executor}-${parts.dependencies}`, parts.starter ?? ""),
      )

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

    // oxlint-disable-next-line ren/no-comments -- Unless the loss repeats, each top chat of the brain that was mid-turn is marked to get one message that continues it on the new machine; then its busy chats end with the outcome. A waiting item alone marks nothing: a person's queued message waits behind a turn, so its chat is busy, and Ren's own notices wait with resume: false until a turn reads them.
    const interruptBusy = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      brainId: Brain.ID,
      at: Date,
      outcome: "interrupted" | "failed",
    ) {
      const chats = Database.Schema.agent_session
      if (outcome === "interrupted")
        yield* transaction
          .update(chats)
          .set({ continue_message_id: sql`'msg_' || replace(gen_random_uuid()::text, '-', '')` })
          .where(
            and(
              eq(chats.brain_id, brainId),
              isNull(chats.parent_id),
              isNull(chats.continue_message_id),
              OpenCodeStore.isBusy(chats.id),
            ),
          )
      return yield* OpenCodeStore.endBusyTurns(transaction, brainId, at, outcome)
    })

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

    const forceReplace = Effect.fn("BrainLifecycle.forceReplace")(function* (
      brainId: Brain.ID,
      generation: number,
      at: Date,
    ) {
      const machineId = Machine.ofBrain(brainId)
      const interrupted = yield* database
        .transaction((transaction) =>
          Effect.gen(function* () {
            const found = (yield* transaction
              .select({ lostAt: table.lost_at })
              .from(table)
              .where(
                and(
                  eq(table.id, machineId),
                  eq(table.kind, "brain"),
                  eq(table.generation, generation),
                  notInArray(table.phase, ["creating", "replacing"]),
                ),
              )
              .for("update")).at(0)
            if (!found) return Option.none<Interrupted>()
            yield* MachineRows.update(transaction, machineId, { phase: "replacing", lost_at: at })
            const repeated = Option.exists(
              Option.fromNullishOr(found.lostAt),
              (last) => at.getTime() - last.getTime() < Duration.toMillis(timing.relapse),
            )
            yield* Effect.logWarning(
              repeated
                ? `Brain ${brainId} is replaced again within ${Duration.format(timing.relapse)}; its busy chats fail`
                : `Brain ${brainId} is replaced; its busy chats are interrupted`,
            )
            const sessions = yield* interruptBusy(transaction, brainId, at, repeated ? "failed" : "interrupted")
            return Option.some({ brainId, sessionIds: sessions.map((session) => session.id), repeated })
          }),
        )
        .pipe(Effect.orDie)
      if (Option.isNone(interrupted)) return false
      yield* tellInterrupted(interrupted.value)
      return true
    })

    // oxlint-disable-next-line ren/no-comments -- A new brain gets its space's brain provider, else the deployment's first; an existing one keeps its own. Ren does not start when a brain runs on one it does not register.
    const providerOf = Effect.fnUntraced(function* (row: Row) {
      const chosen =
        row.provider ??
        (yield* database.db
          .select({ provider: Database.Schema.space.brain_provider })
          .from(Database.Schema.space)
          .where(eq(Database.Schema.space.id, row.space_id))
          .pipe(Effect.orDie)).at(0)?.provider
      if (!chosen) return yield* BrainProvider.first.pipe(Effect.provideService(BrainProvider.Registry, registry))
      return yield* Option.match(registry.get(chosen), {
        onNone: () => Effect.die(new Error(`Brain ${row.id} runs on ${chosen}, which this Ren does not register`)),
        onSome: Effect.succeed,
      })
    })

    // oxlint-disable-next-line ren/no-comments -- A brain with a host list reaches the machines of its remote hand's template too.
    const withHandHosts = Effect.fnUntraced(function* (
      limited: Option.Option<ReadonlyArray<string>>,
      handTemplate: Option.Option<MachineTemplate.ID>,
    ) {
      if (Option.isNone(limited)) return limited
      const handHosts = Option.isSome(handTemplate) ? yield* hands.handHosts(handTemplate.value) : []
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
          placement: Database.Schema.space.hand_placement,
          handTemplate: Database.Schema.space.hand_template_id,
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
        found.placement === "remote" ? Option.fromNullishOr(found.handTemplate) : Option.none(),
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

    // oxlint-disable-next-line ren/no-comments -- The live host list of the template and the hand the brain applied, not of a newer setting that waits for its wake.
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
        row.hand?.placement === "remote" ? Option.some(row.hand.version.environmentTemplateId) : Option.none(),
      )
    })

    const machines = MachineLifecycle.make({
      kind: "brain",
      egress,
      workload: (row) => ({ kind: "brain", id: row.id, generation: row.generation }),
      providerOf,
      bootWithin,
      wakeWithin,
      find,
      update,
      replace: (row, at) =>
        database
          .transaction((transaction) =>
            Effect.gen(function* () {
              // oxlint-disable-next-line ren/no-comments -- The next machine is made by the space's brain provider now; the old one was destroyed through its own.
              const isReplaced = yield* MachineRows.update(
                transaction,
                Machine.ofBrain(row.id),
                {
                  generation: sql`${table.generation} + 1`,
                  old_id: null,
                  provider: null,
                  binding: null,
                  url: null,
                  keep_alive_until: null,
                  phase: "creating",
                },
                MachineRows.isOf("brain", row),
              )
              if (!isReplaced) return false
              yield* interruptBusy(transaction, row.id, at, "interrupted")
              return true
            }),
          )
          .pipe(Effect.orDie),
      forceReplace,
      isNeeded: (brainId) =>
        database.db
          .select({ id: Database.Schema.agent_session.id })
          .from(Database.Schema.agent_session)
          .where(
            and(
              eq(Database.Schema.agent_session.brain_id, brainId),
              isNotNull(Database.Schema.agent_session.continue_message_id),
            ),
          )
          .limit(1)
          .pipe(
            Effect.orDie,
            Effect.map((rows) => rows.length > 0),
          ),
      ensure: (row) =>
        DurableRunner.ensure(BrainRun, { brainId: row.id, epoch: row.run_epoch }).pipe(
          Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
        ),
      desiredSetup,
      appliedHosts,
      applySettings: (row) =>
        compute.applySettings(row.id, { machine: "running" }).pipe(Effect.map((plan) => plan._tag === "Apply")),
      startup: Effect.fnUntraced(function* (row, format) {
        const bundles = yield* code[format]
        // oxlint-disable-next-line ren/no-comments -- A new machine applies the space's hand before it starts, so its first pull already has it. A brain for a remote hand runs OpenCode's tool output, files and git on the hand for the life of its process.
        const plan = yield* compute.applySettings(row.id, { machine: "new" })
        const isRemote = plan._tag === "Apply" && plan.hand.placement === "remote"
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
          ...(isRemote && { REN_HAND_PLACEMENT: "remote" }),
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
          Effect.retry({ while: restarting, schedule: Schedule.spaced(MachineLifecycle.timing.poll) }),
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
        if (row.bundles && found.version === expectedVersion(row, row.bundles)) return row.bundles
        const parts = Bundles.reported("brain", found.version)
        if (parts && found.version === expectedVersion(row, parts))
          return { ...parts, executor: parts.executor || row.bundles?.executor || "" }
        if (row.provider === "local" && row.bundles) return row.bundles
        return yield* new MachineProvider.Failed({
          message: "The brain reported an incomplete release. Retry the wake.",
        })
      }),
      boot: Effect.fnUntraced(function* (target, within, row) {
        const api = yield* client.brain(target)
        // oxlint-disable-next-line ren/no-comments -- Local runs the checkout directly. A legacy image reports only the source and dependencies tree.
        const wanted = row.bundles?.brain && row.provider !== "local" ? expectedVersion(row, row.bundles) : undefined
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
        return yield* pulled(target.brainId).pipe(Effect.as(Option.none()))
      }),
      wake: Effect.fnUntraced(function* (target, within) {
        const api = yield* client.brain(target)
        const woke = yield* api.brain["brain.wake"]().pipe(
          Effect.retry({ schedule: Schedule.spaced(MachineLifecycle.timing.poll) }),
          Effect.timeoutOption(within),
        )
        if (Option.isSome(woke)) return yield* pulled(target.brainId).pipe(Effect.as(true))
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
        return yield* pulled(target.brainId).pipe(Effect.as(true))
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
        const wanted = expectedVersion(row, versions)
        const install = Effect.fnUntraced(function* (
          parts: ReadonlyArray<Bundle.Info>,
          commands: typeof steps,
          expected: string,
        ) {
          yield* api.brain["brain.update"]({
            payload: { bundles: yield* code.downloads(parts), steps: commands },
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
      registry.providers.map((provider) => provider.lost),
      { concurrency: "unbounded" },
    ).pipe(
      Stream.runForEach((lost) =>
        lost.kind === "brain"
          ? machines.forceReplace({ id: lost.id, generation: lost.generation }, "its machine is gone")
          : Effect.void,
      ),
      Effect.withErrorReporting,
      Effect.forkScoped,
    )

    // oxlint-disable-next-line ren/no-comments -- An awake brain pulls every 30 s, also when no person or call uses it. A ready brain whose keep-alive runs and that has not pulled within pullWithin is checked, so a frozen sandbox or a silent brain is found without an access. Right after Ren starts, no pull has reached it yet, so it waits one pullWithin first.
    yield* Effect.gen(function* () {
      const at = yield* now
      const silent = yield* database.db
        .select({ id: brains.id })
        .from(brains)
        .innerJoin(table, ownMachine)
        .where(
          and(
            eq(table.phase, "ready"),
            gt(table.keep_alive_until, at),
            or(
              isNull(brains.last_pulled_at),
              lt(
                brains.last_pulled_at,
                DateTime.toDateUtc(DateTime.subtractDuration(DateTime.makeUnsafe(at), pullWithin)),
              ),
            ),
          ),
        )
        .pipe(Effect.orDie)
      yield* Effect.forEach(silent, (row) => machines.check(row.id), { concurrency: 8, discard: true })
      // oxlint-disable-next-line ren/no-comments -- A failed brain whose retry time passed starts again with no access when a chat waits to continue on it; access does the restart.
      const due = yield* database.db
        .select({ id: brains.id })
        .from(brains)
        .innerJoin(table, ownMachine)
        .where(
          and(
            eq(table.phase, "failed"),
            lt(table.retry_at, at),
            exists(
              database.db
                .select({ id: Database.Schema.agent_session.id })
                .from(Database.Schema.agent_session)
                .where(
                  and(
                    eq(Database.Schema.agent_session.brain_id, brains.id),
                    isNotNull(Database.Schema.agent_session.continue_message_id),
                  ),
                ),
            ),
          ),
        )
        .pipe(Effect.orDie)
      yield* Effect.forEach(due, (row) => machines.access(row.id), { concurrency: 8, discard: true })
      // oxlint-disable-next-line ren/no-comments -- An awake brain whose chats still wait for their note after a replace, because the first try failed or Ren restarted, is told again. The brain takes each message id once.
      const marked = yield* database.db
        .select({ brainId: brains.id, sessionId: Database.Schema.agent_session.id })
        .from(Database.Schema.agent_session)
        .innerJoin(brains, eq(brains.id, Database.Schema.agent_session.brain_id))
        .innerJoin(table, ownMachine)
        .where(
          and(
            isNotNull(Database.Schema.agent_session.continue_message_id),
            eq(table.phase, "ready"),
            gt(table.keep_alive_until, at),
          ),
        )
        .pipe(Effect.orDie)
      yield* Effect.forEach(
        Map.groupBy(marked, (row) => row.brainId),
        ([brainId, rows]) =>
          tellInterrupted({ brainId, sessionIds: rows.map((row) => row.sessionId), repeated: false }),
        { discard: true },
      )
    }).pipe(
      Effect.repeat(Schedule.spaced(Duration.divideUnsafe(pullWithin, 3))),
      Effect.delay(pullWithin),
      Effect.withErrorReporting,
      Effect.forkScoped,
    )

    // oxlint-disable-next-line ren/no-comments -- At boot, Ren reaches each running brain once, so its Ren token carries Ren's current address. Asleep brains learn it at their wake.
    yield* Effect.gen(function* () {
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
      const resting = yield* database.db
        .select({ brain: brains, machine: table })
        .from(brains)
        .innerJoin(table, ownMachine)
        .innerJoin(Database.Schema.space, eq(Database.Schema.space.id, brains.space_id))
        .where(
          and(
            isNotNull(table.binding),
            or(
              isNotNull(Database.Schema.space.archived_at),
              notExists(
                database.db
                  .select({ id: chats.id })
                  .from(chats)
                  .where(and(eq(chats.brain_id, brains.id), isNull(chats.archived_at))),
              ),
            ),
          ),
        )
        .pipe(Effect.orDie)
      yield* Effect.forEach(
        resting.map(rowOf),
        (row) =>
          machines
            .destroyIdle(row)
            .pipe(Effect.catch((error) => Effect.logWarning(`Cleanup of brain ${row.id} failed`, error))),
        { discard: true },
      )
      yield* MachineProvider.destroyStray(registry.providers, "brain", (ids) =>
        database.db
          .select({ id: brains.id, generation: table.generation })
          .from(brains)
          .innerJoin(table, ownMachine)
          .where(
            inArray(
              brains.id,
              ids.map((id) => Brain.ID.make(id)),
            ),
          )
          .pipe(
            Effect.orDie,
            Effect.map((rows) => new Map(rows.map((row) => [row.id, row.generation]))),
          ),
      )
      const busy = yield* database.db
        .selectDistinct({ brainId: chats.brain_id })
        .from(chats)
        .where(OpenCodeStore.isBusy(chats.id))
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
          .run(payload.brainId)
          .pipe(Observability.Trace.brainRun, Effect.annotateSpans("ren.brain.id", payload.brainId)),
      ).pipe(
        Effect.andThen(
          MachineRows.update(
            database.db,
            Machine.ofBrain(payload.brainId),
            { run_epoch: payload.epoch + 1 },
            and(eq(table.kind, "brain"), eq(table.run_epoch, payload.epoch)),
          ).pipe(Effect.orDie, Effect.asVoid),
        ),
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
      observe: Effect.fn("BrainLifecycle.observe")(function* (brainId: Brain.ID, sessions: ReadonlyArray<PullSession>) {
        const row = yield* read(brainId)
        const at = yield* now
        const previous = row.progress ?? {}
        const busy = sessions.filter((session) => session.busy)
        const progressed = busy.some((session) => previous[session.id] !== session.progress)
        const lastProgress = progressed ? at : row.last_progress_at
        yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            yield* transaction
              .update(brains)
              .set({
                progress: Object.fromEntries(sessions.map((session) => [session.id, session.progress])),
                last_pulled_at: at,
              })
              .where(eq(brains.id, brainId))
            if (progressed)
              yield* MachineRows.update(
                transaction,
                Machine.ofBrain(brainId),
                { last_progress_at: at },
                MachineRows.isOf("brain", row),
              )
          }),
        )
        const background = sessions.filter((session) => session.background === true).map((session) => session.id)
        yield* machines.keepAwake(
          { ...row, last_progress_at: lastProgress },
          { isBusy: busy.length > 0, hasBackground: background.length > 0 },
        )
        if (lastProgress) yield* hands.keepAwake(background, lastProgress)
      }),
      cleanup,
      stop: Effect.fn("BrainLifecycle.stop")(function* (brainId: Brain.ID) {
        const awake = yield* machines.awake(brainId)
        const synced = yield* Option.match(awake, {
          onNone: () => Effect.succeed<ReadonlyArray<string>>([]),
          onSome: (target) =>
            client.brain(target).pipe(
              Effect.flatMap((api) => api.brain["brain.stop"]()),
              Effect.timeout(timing.stop),
              Effect.map((answer): ReadonlyArray<string> =>
                answer.drained ? [] : [`Brain ${brainId} did not sync all its chats before it stopped`],
              ),
              Effect.catchCause((cause) =>
                Effect.succeed([
                  `Brain ${brainId} did not confirm that it stopped and synced: ${String(Cause.squash(cause))}`,
                ]),
              ),
            ),
        })
        // oxlint-disable-next-line ren/no-comments -- One transaction retires the generation, so the old machine's brain token, pulls and late syncs fail from here, and stops the brain until new work or a person's Retry.
        const old = yield* database
          .transaction((transaction) =>
            Effect.gen(function* () {
              const machineId = Machine.ofBrain(brainId)
              const found = (yield* transaction
                .select({ brain: brains, machine: table })
                .from(brains)
                .innerJoin(table, ownMachine)
                .where(eq(brains.id, brainId))
                .for("update")).at(0)
              if (!found) return Option.none<Row>()
              const row = rowOf(found)
              yield* MachineRows.update(transaction, machineId, {
                generation: row.generation + 1,
                old_id: null,
                binding: null,
                url: null,
                keep_alive_until: null,
                phase: "stopped",
                failure: null,
                failures: 0,
                retry_at: null,
              })
              yield* transaction.update(brains).set({ hand: null }).where(eq(brains.id, brainId))
              yield* transaction
                .update(Database.Schema.agent_session)
                .set({ continue_message_id: null })
                .where(eq(Database.Schema.agent_session.brain_id, brainId))
              return Option.some(row)
            }),
          )
          .pipe(Effect.orDie)
        if (Option.isNone(old)) return synced
        yield* egress.retire({ kind: "brain", id: brainId, generation: old.value.generation })
        if (!old.value.binding) return synced
        const binding = old.value.binding
        const destroyed = yield* providerOf(old.value).pipe(
          Effect.flatMap((provider) => provider.destroy(binding)),
          Effect.as<ReadonlyArray<string>>([]),
          Effect.catchCause((cause) =>
            Effect.succeed([
              `The machine of brain ${brainId} was not destroyed; the daily cleanup tries again: ${String(Cause.squash(cause))}`,
            ]),
          ),
        )
        return [...synced, ...destroyed]
      }),
      onInterrupted: Effect.fn("BrainLifecycle.onInterrupted")(function* (
        listener: (interrupted: Interrupted) => Effect.Effect<void>,
      ) {
        yield* Ref.update(interruptedListeners, (listeners) => [...listeners, listener])
      }),
      hand: Effect.fn("BrainLifecycle.hand")(function* (brainId: Brain.ID) {
        const row = yield* read(brainId)
        // oxlint-disable-next-line ren/no-comments -- A brain made for remote hands runs no executor, so its own machine is no hand.
        if (!row.binding || row.hand_placement === "remote") return Option.none()
        const provider = yield* providerOf(row)
        if (Option.isNone(provider.hand)) return Option.none()
        const own = yield* provider.hand.value(row.binding).pipe(Effect.orDie)
        return Option.some<Hands.Hand>({
          brainId,
          generation: row.generation,
          hasOldId: Boolean(row.old_id),
          url: own.url,
          workspace: own.workspace,
          egress: row.egress,
          canMount: provider.canMount,
        })
      }),
    })
  }),
).pipe(Layer.provide(SpaceCompute.layer))
