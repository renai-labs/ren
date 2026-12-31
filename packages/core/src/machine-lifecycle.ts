export * as MachineLifecycle from "./machine-lifecycle.js"

import { HiddenVariables } from "@ren/hand-api/hidden-variables"
import type { Auth } from "@ren/schema/auth"
import type { Hand } from "@ren/schema/hand"
import type { MachineTemplate } from "@ren/schema/machine-template"
import type { Machine } from "@ren/schema/machine"
import type { Session } from "@ren/schema/session"
import type { Space } from "@ren/schema/space"
import type { Workload } from "@ren/schema/workload"
import {
  Array,
  Cause,
  Clock,
  DateTime,
  Duration,
  Effect,
  Equal,
  Equivalence,
  ErrorReporter,
  Option,
  Predicate,
  Schedule,
  Schema,
} from "effect"
import { Machines } from "./machines.js"
import { CredentialCallers } from "./credential-callers.js"
import { DurableRunner } from "./durable-runner.js"
import { MachineEgress } from "./machine-egress.js"
import { MachineProvider } from "./machine-provider.js"
import { MachineState } from "./machine-state.js"

export class Unavailable extends Schema.TaggedError<Unavailable>()("MachineLifecycle.Unavailable", {
  message: Schema.String,
}) {}

export class Starting extends Schema.TaggedError<Starting>()("MachineLifecycle.Starting", {
  message: Schema.String,
}) {}

export class Unreachable extends Schema.TaggedError<Unreachable>()("MachineLifecycle.Unreachable", {
  message: Schema.String,
}) {}

export class Failed extends Schema.TaggedError<Failed>()("MachineLifecycle.Failed", { message: Schema.String }) {}

export class Replaced extends Schema.TaggedError<Replaced>()("MachineLifecycle.Replaced", { message: Schema.String }) {}

export class Frozen extends Schema.TaggedError<Frozen>()("MachineLifecycle.Frozen", {
  message: Schema.String,
  reason: Schema.Literals(["memory", "disk", "unknown"]),
}) {}

export const timing = {
  boot: Duration.millis(MachineState.limitsMs.create),
  download: Duration.millis(MachineState.limitsMs.updateWithDownload),
  wake: Duration.millis(MachineState.limitsMs.resume),
  idle: Duration.millis(MachineState.limitsMs.idle),
  busy: Duration.millis(MachineState.limitsMs.busy),
  stuck: Duration.minutes(30),
  // oxlint-disable-next-line ren/no-comments -- A background process keeps a machine awake until this long after its last turn's progress.
  background: Duration.hours(2),
  poll: Duration.seconds(1),
  probeTimeout: Duration.seconds(3),
  sampleMaxAge: Duration.seconds(60),
  fullShare: 0.95,
  silentCount: Duration.minutes(10),
}

export interface Row<Id extends string> {
  readonly id: Id
  readonly organization_id: Auth.OrganizationID
  readonly space_id: Space.ID
  readonly old_id: Hand.ID | null
  readonly provider: string | null
  readonly binding: Schema.Json | null
  readonly bundles?: Readonly<Record<string, string>> | null
  // oxlint-disable-next-line ren/no-comments -- The image the machine runs, and the template config it was built from when it is a template's image.
  readonly image: string | null
  readonly image_template: TemplateConfig | null
  readonly egress: boolean
  readonly url: string | null
  readonly generation: number
  readonly run_epoch: number
  readonly phase: Machine.Phase
  readonly phase_since: Date
  readonly attempt: number
  readonly stopping: MachineState.StopReason | null
  readonly stopping_since: Date | null
  readonly keeps_work: boolean
  readonly lost_at: Date | null
  readonly failures: number
  readonly failure: string | null
  readonly keep_alive_until: Date | null
  readonly last_active_at: Date | null
  readonly last_progress_at: Date | null
  readonly retry_at: Date | null
  readonly retries: number
  readonly unanswered_since: Date | null
  // oxlint-disable-next-line ren/no-comments -- The host list the provider last got for the machine; null for any host.
  readonly network_hosts: ReadonlyArray<string> | null
}

export type Owned<Id extends string> = Pick<Row<Id>, "id" | "organization_id" | "space_id">

export type Format = "current" | "legacy"

export interface TemplateConfig {
  readonly machineTemplateId: MachineTemplate.ID
  readonly config: Schema.Json
  // oxlint-disable-next-line ren/no-comments -- The system image the template's image was built on. Only a new machine changes it.
  readonly system: string | null
}

// oxlint-disable-next-line ren/no-comments -- What the owner wants for its machine now: the provider config of a new machine, a template's image (none: the provider's own), and the hosts it may reach (none: any).
export interface DesiredSetup {
  readonly config: Schema.Json
  readonly image: Option.Option<{ readonly name: string | null; readonly template: TemplateConfig }>
  readonly hosts: Option.Option<ReadonlyArray<string>>
}

export type ChatAction = Extract<MachineState.Action, { readonly _tag: "NoteBusyChats" | "InterruptChats" }>

export interface Change<Id extends string> {
  readonly values: Partial<Row<Id>>
  readonly chats: ReadonlyArray<ChatAction>
  readonly interrupted: Stopped["interrupted"]
}

export interface Stopped {
  readonly problems: ReadonlyArray<string>
  readonly interrupted: Option.Option<ReadonlyArray<Session.ID>>
}

export interface Definition<Id extends string, R extends Row<Id>, Target, E, SetupError = never> {
  readonly kind: MachineProvider.Labels["kind"]
  readonly egress: MachineEgress.Interface
  // oxlint-disable-next-line ren/no-comments -- The row as the egress and the provider labels know it.
  readonly workload: (row: R) => Workload.Info
  // oxlint-disable-next-line ren/no-comments -- The provider of the row's machine: the one that made it, or for a new machine the one its owner chose.
  readonly providerOf: (row: R) => Effect.Effect<MachineProvider.Provider>
  readonly bootWithin: Duration.Duration
  readonly wakeWithin: Duration.Duration
  readonly find: (id: Id) => Effect.Effect<Option.Option<R>>
  readonly update: (
    row: Owned<Id>,
    values: Partial<Row<Id>>,
    only?: Pick<Row<Id>, "phase" | "generation">,
  ) => Effect.Effect<void>
  readonly change: (row: Owned<Id>, decide: (row: R) => Effect.Effect<Change<Id>>) => Effect.Effect<Option.Option<R>>
  readonly staysStopped?: (row: R) => Effect.Effect<boolean>
  readonly isNeeded: (id: Id) => Effect.Effect<boolean>
  readonly start: (row: R) => Effect.Effect<void>
  readonly hasEnded: (row: R) => Effect.Effect<boolean>
  readonly askToStop?: (target: Target, reason: "shutdown" | "move") => Effect.Effect<Stopped>
  // oxlint-disable-next-line ren/no-comments -- What a new machine starts with, and the write of the kind's own columns that records it. Both come from one read, so the row says what the machine got.
  readonly startup: (
    row: R,
    format: Format,
  ) => Effect.Effect<
    {
      readonly variables: Readonly<Record<string, string>>
      readonly created: Effect.Effect<void>
      readonly bundles?: Readonly<Record<string, string>> | null
    },
    SetupError | MachineProvider.Failed
  >
  readonly desiredSetup: (row: R) => Effect.Effect<DesiredSetup>
  // oxlint-disable-next-line ren/no-comments -- The hosts of the template the running machine applied, which keep to that template's live host list while a newer one waits for the next wake. None: any host.
  readonly appliedHosts: (row: R) => Effect.Effect<Option.Option<ReadonlyArray<string>>>
  // oxlint-disable-next-line ren/no-comments -- Applies the owner's settings to a woken machine before its wake call. False when the machine cannot run them, so it is replaced instead.
  readonly applySettings?: (row: R) => Effect.Effect<boolean, SetupError>
  readonly target: (row: R) => Option.Option<Target>
  readonly running?: (
    target: Target,
    row: R,
  ) => Effect.Effect<Readonly<Record<string, string>>, MachineProvider.Failed | Unreachable>
  // oxlint-disable-next-line ren/no-comments -- The kind's ready check: none when the machine is ready within the time, or the reason it is not.
  readonly boot: (target: Target, within: Duration.Duration, row: R) => Effect.Effect<Option.Option<string>, E>
  // oxlint-disable-next-line ren/no-comments -- The kind's wake call after a resume. It ends within the time with true, or with whether the machine still answers.
  readonly wake: (target: Target, within: Duration.Duration) => Effect.Effect<boolean, E>
  readonly answers: (target: Target) => Effect.Effect<boolean>
  readonly changeAtWake: (
    row: R,
    format: Format,
    options: { readonly hasSteps: boolean },
  ) => Effect.Effect<"current" | "update" | "replace" | "bootstrap" | "keep", MachineProvider.Failed | Unreachable>
  // oxlint-disable-next-line ren/no-comments -- The in-place update of a woken machine: Ren's code when it is out of date, then the steps to its template's new config. None when it worked, or the reason it did not. A kind without it is replaced for any change.
  readonly updateInPlace?: (
    row: R,
    target: Target,
    steps: ReadonlyArray<MachineProvider.Step>,
    format: Format,
  ) => Effect.Effect<Option.Option<string>, E | MachineProvider.Failed>
}

export interface Lifecycle<Id extends string, R, Target> extends Machines.Interface<Id, Target> {
  readonly run: (id: Id, epoch: number) => Effect.Effect<void, unknown>
  readonly ready: (id: Id) => Effect.Effect<Target, Unavailable | Starting>
  readonly awake: (id: Id) => Effect.Effect<Option.Option<Target>>
  readonly keepAwake: (
    row: R,
    activity: { readonly isBusy: boolean; readonly hasBackground: boolean },
  ) => Effect.Effect<void>
  readonly refreshNetwork: (id: Id) => Effect.Effect<void>
  readonly gone: (machine: { readonly id: Id; readonly generation: number }) => Effect.Effect<void>
  readonly recover: (id: Id) => Effect.Effect<void>
  readonly destroyIdle: (row: R) => Effect.Effect<void>
  readonly stop: (id: Id, reason: "shutdown" | "move") => Effect.Effect<ReadonlyArray<string>>
}

const kindNames = {
  brain: { name: "BrainLifecycle", noun: "Brain", annotation: "brain" },
  hand: { name: "HandLifecycle", noun: "Hand", annotation: "environment" },
} satisfies Record<
  MachineProvider.Labels["kind"],
  { readonly name: string; readonly noun: string; readonly annotation: string }
>

const reasonOf = (sample: MachineProvider.Sample | undefined) => {
  if (sample && sample.memory >= timing.fullShare) return "memory" as const
  if (sample && sample.disk >= timing.fullShare) return "disk" as const
  return "unknown" as const
}

export const isUnstarted = (row: Pick<Row<string>, "phase" | "failures" | "phase_since" | "last_active_at">) =>
  row.phase === "creating" &&
  row.failures === 0 &&
  (!row.last_active_at || row.phase_since.getTime() - row.last_active_at.getTime() > unstartedAfterMs)

const startKindOf = (row: Pick<Row<string>, "phase" | "binding" | "lost_at">, at: Date) => {
  if (row.phase === "replacing") return "replace"
  if (row.phase === "creating" && row.lost_at)
    return at.getTime() - row.lost_at.getTime() < MachineState.limitsMs.relapse ? "replace" : "new"
  if (row.phase === "creating" || row.phase === "booting") return "new"
  return row.binding ? "resume" : "new"
}

const now = Effect.map(Clock.currentTimeMillis, (millis) => new Date(millis))

export const later = (at: Date, duration: Duration.Input) =>
  DateTime.toDateUtc(DateTime.addDuration(DateTime.makeUnsafe(at), duration))

export const earlier = (at: Date, duration: Duration.Input) =>
  DateTime.toDateUtc(DateTime.subtractDuration(DateTime.makeUnsafe(at), duration))

const sameHosts = Option.makeEquivalence(Array.makeEquivalence(Equivalence.strictEqual<string>()))

// oxlint-disable-next-line ren/no-comments -- A machine past its keep-alive may be paused.
const isAwake = (row: Pick<Row<string>, "phase" | "stopping" | "keep_alive_until">, at: Date) =>
  row.phase === "ready" && !row.stopping && (row.keep_alive_until?.getTime() ?? 0) > at.getTime()

const isResting = (row: Pick<Row<string>, "phase" | "stopping">) =>
  !row.stopping &&
  (row.phase === "ready" || row.phase === "failed" || row.phase === "stopped" || row.phase === "offline")

const millisOf = (date: Date | null) => date?.getTime() ?? null

const dateOf = (millis: number | null) => (typeof millis === "number" ? new Date(millis) : null)

const stateOf = (row: Row<string>, kind: Machine.Kind): MachineState.State => ({
  kind,
  phase: row.phase,
  phaseSince: row.phase_since.getTime(),
  generation: row.generation,
  attempt: row.attempt,
  isBound: Predicate.isNotNull(row.binding),
  hasPrevious: false,
  keepsWork: row.keeps_work,
  stopping: row.stopping,
  stoppingSince: millisOf(row.stopping_since),
  keepAliveUntil: millisOf(row.keep_alive_until),
  unansweredSince: millisOf(row.unanswered_since),
  failures: row.failures,
  failure: row.failure,
  retries: row.retries,
  retryAt: millisOf(row.retry_at),
  lostAt: millisOf(row.lost_at),
})

const valuesOf = (before: Row<string>, state: MachineState.State, kind: Machine.Kind) => ({
  phase: state.phase,
  phase_since: new Date(state.phaseSince),
  attempt: state.attempt,
  generation: state.generation,
  keeps_work: state.keepsWork,
  stopping: state.stopping,
  stopping_since: dateOf(state.stoppingSince),
  keep_alive_until: dateOf(state.keepAliveUntil),
  unanswered_since: dateOf(state.unansweredSince),
  failures: state.failures,
  failure: state.failure,
  retries: state.retries,
  retry_at: dateOf(state.retryAt),
  lost_at: dateOf(state.lostAt),
  ...(!state.isBound && { binding: null, url: null }),
  ...(state.generation !== before.generation && { old_id: null, ...(kind === "brain" && { provider: null }) }),
})

const stopTries = 5

const unstartedAfterMs = Duration.toMillis(Duration.minutes(5))

type StepError<E> =
  | E
  | MachineProvider.Failed
  | MachineProvider.Capacity
  | MachineProvider.Gone
  | MachineProvider.Paused
  | Unreachable
  | MachineEgress.ForwardUnavailable
  | CredentialCallers.Retired

type Decide = (state: MachineState.State, at: number) => MachineState.Next

interface CommitOptions<Id extends string> {
  readonly values?: Partial<Row<Id>>
  readonly interrupted?: Stopped["interrupted"]
  readonly endsRun?: boolean
  readonly reason?: string
}

interface Committed<R> {
  readonly before: R
  readonly state: MachineState.State
  readonly problems: ReadonlyArray<string>
}

const waitingFor = (row: Pick<Row<string>, "phase" | "phase_since" | "retry_at">, at: Date): Machines.Access<never> => {
  if (row.phase === "capacity" && row.retry_at && row.retry_at.getTime() > at.getTime())
    return { _tag: "Capacity", retryAt: row.retry_at }
  if (row.phase === "ready") return { _tag: "Starting", phase: "resuming", since: at }
  return { _tag: "Starting", phase: row.phase, since: row.phase_since }
}

const desiredImage = (desired: DesiredSetup, provider: MachineProvider.Provider) =>
  Option.getOrUndefined(desired.image)?.name ?? provider.systemImage ?? null

const imageOf = (desired: DesiredSetup, provider: MachineProvider.Provider) => ({
  image: desiredImage(desired, provider),
  image_template: Option.getOrNull(Option.map(desired.image, (image) => image.template)),
})

const movedImage = (row: Pick<Row<string>, "image">, desired: DesiredSetup, provider: MachineProvider.Provider) =>
  row.image && Option.exists(desired.image, (image) => Boolean(image.name) && image.name !== row.image)
    ? imageOf(desired, provider)
    : {}

// oxlint-disable-next-line ren/no-comments -- The steps that bring a machine to the image its owner wants, in place: none needed, the steps between two configs of its template on one system image, or none possible (a replace).
const stepsInPlace = <Id extends string>(row: Row<Id>, desired: DesiredSetup, provider: MachineProvider.Provider) => {
  const image = desiredImage(desired, provider)
  const from = row.image_template
  const hasOtherConfig =
    from && Option.exists(desired.image, (found) => !found.name && !Equal.equals(from.config, found.template.config))
  if (!hasOtherConfig && (!image || !row.image || row.image === image))
    return Option.some<ReadonlyArray<MachineProvider.Step>>([])
  return Option.flatMap(
    Option.filter(
      desired.image,
      (found) => from?.machineTemplateId === found.template.machineTemplateId && from.system === found.template.system,
    ),
    (found) =>
      from && provider.images ? provider.images.stepsBetween(from.config, found.template.config) : Option.none(),
  )
}

export const make = <Id extends string, R extends Row<Id>, Target, E, SetupError = never>(
  definition: Definition<Id, R, Target, E, SetupError>,
): Lifecycle<Id, R, Target> => {
  const names = kindNames[definition.kind]
  const name = names.name
  const noun = names.noun
  const egress = definition.egress
  const isBehindEgress = (provider: MachineProvider.Provider) => egress.enabled && provider.egress.length > 0
  const providerOf = (row: R) => Effect.flatMap(definition.providerOf(row), MachineProvider.managed)
  const read = (id: Id) =>
    Effect.flatMap(
      definition.find(id),
      Option.match({
        onNone: () => Effect.die(new Error(`${noun} ${id} does not exist`)),
        onSome: Effect.succeed,
      }),
    )
  const update = definition.update
  const annotate = (row: Pick<R, "id" | "generation">) =>
    Effect.annotateLogs({
      [`ren.${names.annotation}.id`]: row.id,
      [`ren.${names.annotation}.generation`]: row.generation,
    })

  // oxlint-disable-next-line ren/no-comments -- Ren sends an error report when a machine fails, waits for capacity, or is replaced by force.
  const report = (row: Pick<R, "id" | "generation">, error: Failed | Replaced | MachineProvider.Capacity) =>
    ErrorReporter.report(Cause.fail(error)).pipe(annotate(row))

  const destroy = Effect.fnUntraced(function* (row: R, generation: number) {
    const life = (yield* providerOf(row)).life
    const workload = definition.workload(row)
    const bindings = row.binding
      ? [row.binding]
      : (yield* life.list).flatMap((each) =>
          each.kind === workload.kind && each.id === workload.id && each.generation === generation
            ? [each.binding]
            : [],
        )
    yield* Effect.forEach(bindings, life.destroy, { discard: true })
  })

  const perform = Effect.fnUntraced(function* (row: R, actions: ReadonlyArray<MachineState.Action>) {
    const problems = yield* Effect.forEach(actions, (action): Effect.Effect<ReadonlyArray<string>> => {
      if (action._tag === "RetireLogin")
        return egress.retire({ ...definition.workload(row), generation: action.generation }).pipe(Effect.as([]))
      if (action._tag === "Report")
        return report(row, new Failed({ message: `${noun} ${row.id} failed: ${action.reason}` })).pipe(Effect.as([]))
      if (action._tag !== "Destroy") return Effect.succeed([])
      return destroy(row, action.generation).pipe(
        Effect.as([]),
        Effect.catchCause((cause) =>
          Effect.logWarning(`Destroying the machine of ${noun.toLowerCase()} ${row.id} failed`, cause).pipe(
            Effect.as([
              `The machine of ${noun.toLowerCase()} ${row.id} was not destroyed; the daily cleanup tries again: ${String(Cause.squash(cause))}`,
            ]),
          ),
        ),
      )
    })
    return problems.flat()
  })

  const commit = Effect.fnUntraced(function* (owned: Owned<Id>, decide: Decide, options: CommitOptions<Id> = {}) {
    const at = yield* Clock.currentTimeMillis
    const decided: { next?: MachineState.Next } = {}
    const before = yield* definition.change(
      owned,
      Effect.fnUntraced(function* (row) {
        const state = stateOf(row, definition.kind)
        const decision = decide(state, Math.max(at, state.phaseSince + 1))
        const next =
          row.phase === "stopped" &&
          decision.state !== state &&
          definition.staysStopped &&
          (yield* definition.staysStopped(row))
            ? { state, actions: [] }
            : decision
        decided.next = next
        const endsRun =
          options.endsRun ||
          (next.state.phase !== row.phase && (row.phase === "failed" || next.state.phase === "stopped"))
        const isStale = next.state === state
        return {
          values: isStale
            ? {}
            : {
                ...valuesOf(row, next.state, definition.kind),
                ...(endsRun && { run_epoch: row.run_epoch + 1 }),
                ...options.values,
              },
          chats: next.actions.filter(
            (action): action is ChatAction => action._tag === "NoteBusyChats" || action._tag === "InterruptChats",
          ),
          interrupted: isStale ? Option.none() : (options.interrupted ?? Option.none()),
        }
      }),
    )
    if (Option.isNone(before) || !decided.next) return Option.none<Committed<R>>()
    return Option.some<Committed<R>>({
      before: before.value,
      state: decided.next.state,
      problems: yield* perform(before.value, decided.next.actions),
    })
  })

  const leaveReplacing = (owned: Owned<Id>) =>
    commit(owned, (state, at) => MachineState.enterReplacing(state, at, { movesWork: false }))

  const transition = Effect.fnUntraced(function* (owned: Owned<Id>, decide: Decide, options: CommitOptions<Id> = {}) {
    const found = yield* definition.find(owned.id)
    if (Option.isSome(found) && found.value.phase === "replacing") yield* leaveReplacing(owned)
    const changed = yield* commit(owned, decide, options)
    if (Option.isNone(changed) || changed.value.state.phase !== "replacing") return changed
    if (!changed.value.state.keepsWork)
      yield* report(
        changed.value.before,
        new Replaced({ message: `${noun} ${owned.id}: ${options.reason ?? "it did not answer"}` }),
      )
    const left = yield* leaveReplacing(owned)
    return Option.map(left, (next) => ({ ...next, problems: [...changed.value.problems, ...next.problems] }))
  })

  const resultOf = (row: Pick<R, "attempt" | "generation">) => ({ attempt: row.attempt, generation: row.generation })

  const startRun = Effect.fnUntraced(function* (row: R) {
    if (!(yield* definition.hasEnded(row))) return yield* definition.start(row)
    yield* definition.change(row, (found) =>
      Effect.succeed({
        values: found.run_epoch === row.run_epoch ? { run_epoch: row.run_epoch + 1 } : {},
        chats: [],
        interrupted: Option.none(),
      }),
    )
    yield* Effect.flatMap(read(row.id), definition.start)
  })

  const lose = Effect.fnUntraced(function* (owned: Owned<Id>, decide: Decide, reason: string) {
    const changed = yield* transition(owned, decide, { reason })
    const isLost = Option.exists(changed, (found) => found.state.generation > found.before.generation)
    if (isLost && (yield* definition.isNeeded(owned.id))) yield* Effect.flatMap(read(owned.id), startRun)
    return { isLost, unansweredSince: Option.getOrNull(Option.map(changed, (found) => found.state.unansweredSince)) }
  })

  const loseGone = (row: R) =>
    lose(
      row,
      (state, at) => MachineState.next(state, { _tag: "Gone", generation: row.generation, attempt: state.attempt, at }),
      "its machine is gone",
    ).pipe(Effect.asVoid)

  const statusOf = Effect.fnUntraced(function* (row: R) {
    return row.binding ? yield* (yield* providerOf(row)).life.status(row.binding) : ("gone" as const)
  })

  const paused = (row: R) =>
    transition(row, (state, at) => MachineState.next(state, { _tag: "Paused", ...resultOf(row), at }))

  const isPaused = (row: R) =>
    statusOf(row).pipe(
      Effect.map((status) => status === "paused"),
      Effect.timeout(timing.probeTimeout),
      Effect.orElseSucceed(() => false),
    )

  const keepAlive = Effect.fnUntraced(function* (row: R, window: Duration.Duration) {
    if (!row.binding) return
    const at = yield* now
    const left = row.keep_alive_until ? row.keep_alive_until.getTime() - at.getTime() : 0
    if (left > Duration.toMillis(window) / 2) return
    const provider = yield* providerOf(row)
    if (provider.keepAlive) yield* provider.keepAlive(row.binding, window)
    yield* update(row, { keep_alive_until: later(at, window) }, row)
  })

  const reserve = Effect.fnUntraced(function* (row: R, duration: Duration.Duration) {
    const provider = yield* providerOf(row)
    if (row.binding && provider.keepAlive)
      yield* provider.keepAlive(row.binding, Duration.sum(duration, definition.wakeWithin))
  })

  // oxlint-disable-next-line ren/no-comments -- The keep-alive from what runs on the machine: a turn with progress in the last 30 min keeps it 30 min more; a background process keeps it until 2 h after the last turn's progress.
  const keepAwake = Effect.fnUntraced(function* (
    row: R,
    activity: { readonly isBusy: boolean; readonly hasBackground: boolean },
  ) {
    if (!row.last_progress_at || row.phase !== "ready") return
    const at = (yield* now).getTime()
    const last = row.last_progress_at.getTime()
    const turnMs = activity.isBusy && at - last < Duration.toMillis(timing.stuck) ? Duration.toMillis(timing.busy) : 0
    const backgroundMs = activity.hasBackground
      ? Math.min(Duration.toMillis(timing.busy), last + Duration.toMillis(timing.background) - at)
      : 0
    const windowMs = Math.max(turnMs, backgroundMs)
    if (windowMs <= 0) return
    yield* keepAlive(row, Duration.millis(windowMs)).pipe(
      Effect.catch((error) =>
        Effect.logWarning("keepAlive failed", error).pipe(
          Effect.andThen(Schema.is(MachineProvider.Paused)(error) ? Effect.succeed(true) : isPaused(row)),
          Effect.flatMap((found) => (found ? Effect.andThen(paused(row), start(row.id)) : Effect.void)),
        ),
      ),
    )
  })

  const trafficOf = (row: R, provider: MachineProvider.Provider, format: Format) =>
    egress.trafficFor(
      { workload: definition.workload(row), organizationId: row.organization_id },
      {
        egress: isBehindEgress(provider),
        forward: provider.egress.includes("CredentialRequests") && format === "current",
      },
    )

  const formatOf = (system: string | null, provider: MachineProvider.Provider): Format =>
    system === (provider.systemImage ?? null) ? "current" : "legacy"

  const runningFormat = (row: R, provider: MachineProvider.Provider) =>
    row.bundles?.starter
      ? "current"
      : (MachineProvider.launchOf(row.binding)?.format ??
        formatOf(row.image_template ? row.image_template.system : row.image, provider))

  // oxlint-disable-next-line ren/no-comments -- Behind an egress, the machine calls Ren at REN_URL with the placeholder ren:REN; the egress puts in the brain token.
  const variablesFor = (input: Readonly<Record<string, string>>, traffic: MachineProvider.EgressTraffic) => {
    const variables = {
      ...input,
      ...(traffic._tag !== "None" && { REN_EGRESS: "1" }),
      ...(traffic._tag === "CredentialRequests" && { REN_EGRESS_FORWARD: traffic.entry.url }),
    }
    return { ...variables, ...HiddenVariables.hide(Object.keys(variables)) }
  }

  const failed = (row: R, reason: string) =>
    transition(row, (state, at) => MachineState.next(state, { _tag: "Failed", ...resultOf(row), reason, at }), {
      reason,
    })

  const waitAfter = (row: R, changed: Option.Option<Committed<R>>) =>
    Option.exists(changed, (found) => found.state.failures > 0 && found.state.phase !== "failed")
      ? Effect.sleep(Duration.seconds(2 ** row.failures))
      : Effect.void

  const endedByItself = Effect.fnUntraced(function* (row: R) {
    const provider = yield* providerOf(row)
    if (!provider.ended || !row.binding || !["resuming", "updating", "waking"].includes(row.phase)) return false
    const sinceMs = row.phase_since.getTime() - (row.phase === "resuming" ? 0 : MachineState.limitsMs.resume)
    const ended = yield* provider
      .ended(row.binding, new Date(sinceMs))
      .pipe(Effect.orElseSucceed(() => Option.none<string>()))
    if (Option.isNone(ended)) return false
    const reason = `${ended.value}. Its files are still there, so Ren does not replace it. Shut down the space to get a new machine without these files.`
    yield* Effect.logWarning(`${noun} ${row.id} ended by itself: ${ended.value}`)
    const changed = yield* transition(
      row,
      (state, at) => MachineState.next(state, { _tag: "Ended", ...resultOf(row), reason, at }),
      { reason },
    )
    yield* waitAfter(row, changed)
    return true
  })

  const providerFailed = Effect.fnUntraced(function* (row: R, error: MachineProvider.Failed) {
    yield* Effect.logWarning(
      `${noun} ${row.id} failed (${row.failures + 1}/${MachineState.limitsMs.tries}): ${error.message}`,
    )
    if (yield* endedByItself(row)) return
    if ((row.phase === "updating" || row.phase === "waking") && (yield* isPaused(row)))
      return yield* Effect.asVoid(paused(row))
    yield* waitAfter(row, yield* failed(row, error.message))
  })

  const noRoom = Effect.fnUntraced(function* (row: R, error: MachineProvider.Capacity) {
    yield* Effect.logWarning(`Waiting for capacity: ${error.message}`)
    yield* report(row, error)
    yield* transition(
      row,
      (state, at) =>
        MachineState.next(state, {
          _tag: "NoRoom",
          ...resultOf(row),
          retryAfterMs: Duration.toMillis(error.retryAfter),
          at,
        }),
      { values: !row.binding && definition.kind === "brain" ? { provider: null } : {} },
    )
  })

  const waitForCapacity = Effect.fnUntraced(function* (row: R) {
    const wait = (row.retry_at?.getTime() ?? 0) - (yield* Clock.currentTimeMillis)
    if (wait > 0) yield* Effect.sleep(Duration.millis(wait))
    yield* transition(row, (state, at) => MachineState.next(state, { _tag: "TimeLimitReached", ...resultOf(row), at }))
  })

  const within = <A, E>(limitMs: number, what: string, call: Effect.Effect<A, E>) =>
    call.pipe(
      Effect.timeoutOrElse({
        duration: Duration.millis(limitMs),
        orElse: () =>
          Effect.fail(
            new MachineProvider.Failed({
              message: `The provider did not ${what} the machine within ${Duration.format(Duration.millis(limitMs))}`,
            }),
          ),
      }),
    )

  const create = Effect.fnUntraced(function* (row: R) {
    const provider = yield* providerOf(row)
    if (row.provider !== provider.id) yield* update(row, { provider: provider.id }, row)
    const desired = yield* definition.desiredSetup(row)
    const format = formatOf(
      Option.match(desired.image, {
        onNone: () => provider.systemImage ?? null,
        onSome: (image) => image.template.system,
      }),
      provider,
    )
    const traffic = yield* trafficOf(row, provider, format)
    const startup = yield* definition.startup(row, format)
    const created = yield* within(
      MachineState.limitsMs.create,
      "make",
      provider.life.create({
        labels: {
          ...definition.workload(row),
          organizationId: row.organization_id,
          spaceId: row.space_id,
        },
        config: desired.config,
        image: Option.flatMap(desired.image, (image) => Option.fromNullishOr(image.name)),
        bundleFormat: format,
        variables: variablesFor(startup.variables, traffic),
        network: { egressTraffic: traffic, hosts: desired.hosts },
      }),
    )
    const launch = MachineProvider.launchOf(created.binding)
    const image = launch ? launch.image : desiredImage(desired, provider)
    const template = Option.match(desired.image, { onNone: () => null, onSome: (found) => found.template })
    // oxlint-disable-next-line ren/no-comments -- The kind's own columns go before the machine's, so a crash between the two leaves a row that creates again.
    yield* startup.created
    const changed = yield* transition(
      row,
      (state, at) => MachineState.next(state, { _tag: "Created", ...resultOf(row), at }),
      {
        values: {
          provider: provider.id,
          binding: created.binding,
          image,
          image_template: image === desiredImage(desired, provider) ? template : null,
          bundles: launch ? null : (startup.bundles ?? null),
          egress: traffic._tag !== "None",
          network_hosts: Option.getOrNull(desired.hosts),
          url: created.url,
          keep_alive_until: later(yield* now, timing.idle),
        },
      },
    )
    if (!Option.exists(changed, (found) => found.state.generation === row.generation))
      yield* provider.life.destroy(created.binding)
  })

  const answered = Effect.fnUntraced(function* (row: R, values: Partial<Row<Id>> = {}) {
    const provider = yield* providerOf(row)
    const isKept = yield* row.binding && provider.keepAlive
      ? provider.keepAlive(row.binding, timing.idle).pipe(
          Effect.as(true),
          Effect.catchTag("MachineProvider.Failed", (error) =>
            Effect.logWarning("keepAlive failed", error).pipe(Effect.as(false)),
          ),
        )
      : Effect.succeed(true)
    yield* transition(row, (state, at) => MachineState.next(state, { _tag: "Answered", ...resultOf(row), at }), {
      values: { ...values, ...(!isKept && { keep_alive_until: row.keep_alive_until }) },
    })
  })

  const noAnswer = Effect.fnUntraced(function* (row: R, reason: string) {
    yield* Effect.logWarning(
      `${noun} ${row.id} did not answer (${row.failures + 1}/${MachineState.limitsMs.tries}): ${reason}`,
    )
    if (row.phase !== "booting" && (yield* statusOf(row)) === "paused") {
      if (!(yield* endedByItself(row))) yield* paused(row)
      return
    }
    yield* transition(
      row,
      (state, at) => MachineState.next(state, { _tag: "NoAnswer", ...resultOf(row), reason, at }),
      { reason },
    )
  })

  const cannotStart = Effect.fnUntraced(function* (row: R, reason: string) {
    yield* Effect.logWarning(`${noun} ${row.id} cannot start: ${reason}`)
    yield* transition(
      row,
      (state, at) => MachineState.next(state, { _tag: "CannotStart", ...resultOf(row), reason, at }),
      { reason },
    )
  })

  const updateFailed = Effect.fnUntraced(function* (row: R, reason: string) {
    yield* Effect.logWarning(
      `${noun} ${row.id} did not update (${row.failures + 1}/${MachineState.limitsMs.tries}): ${reason}`,
    )
    yield* transition(
      row,
      (state, at) => MachineState.next(state, { _tag: "UpdateFailed", ...resultOf(row), reason, at }),
      { reason },
    )
  })

  const targetOf = (row: R) =>
    Option.match(definition.target(row), {
      onNone: () => Effect.die(new Error(`${noun} ${row.id} is ${row.phase} and has no address`)),
      onSome: Effect.succeed,
    })

  const boot = Effect.fnUntraced(function* (row: R) {
    const launch = MachineProvider.launchOf(row.binding)
    const expected = launch ? { ...row, bundles: launch.versions } : row
    const downloads = Boolean(expected.bundles?.dependencies || expected.bundles?.claude)
    const limit = downloads ? timing.download : definition.bootWithin
    if (downloads) yield* reserve(row, limit)
    const provider = yield* providerOf(row)
    const check = Effect.map(
      definition.boot(yield* targetOf(row), limit, expected),
      Option.map((reason): MachineProvider.BootError => ({ reason, isRelease: false })),
    )
    const failure = yield* provider.bootError && row.binding
      ? Effect.raceFirst(
          check,
          provider
            .bootError(row.binding)
            .pipe(Effect.repeat({ until: Option.isSome, schedule: Schedule.spaced("5 seconds") })),
        )
      : check
    if (Option.isSome(failure))
      return yield* (failure.value.isRelease ? cannotStart : noAnswer)(row, failure.value.reason)
    yield* answered(row, expected.bundles ? { bundles: expected.bundles } : {})
  })

  const reconcile = Effect.fnUntraced(function* (row: R) {
    const intended = row.bundles ?? MachineProvider.launchOf(row.binding)?.versions
    if (!intended || !definition.running) return row
    const bundles = yield* definition.running(yield* targetOf(row), { ...row, bundles: intended }).pipe(
      Effect.timeoutOrElse({
        duration: definition.wakeWithin,
        orElse: () =>
          Effect.fail(
            new Unreachable({
              message: `did not answer its release probe within ${Duration.format(definition.wakeWithin)}`,
            }),
          ),
      }),
    )
    if (!Equal.equals(row.bundles, bundles)) yield* update(row, { bundles }, row)
    return { ...row, bundles }
  })

  const bootstrap = Effect.fnUntraced(function* (
    row: R,
    binding: Schema.Json,
    provider: MachineProvider.Provider,
    traffic: MachineProvider.EgressTraffic,
  ) {
    if (!provider.bootstrapHand)
      return yield* new MachineProvider.Failed({ message: "The provider cannot install the requested hand release" })
    const release = yield* definition.startup(row, runningFormat(row, provider))
    if (!release.bundles?.executor || !release.bundles.dependencies)
      return yield* new MachineProvider.Failed({
        message: "The hand release changed during startup. Retry the hand.",
      })
    yield* reserve(row, timing.download)
    const configured = yield* provider.bootstrapHand(binding, variablesFor(release.variables, traffic))
    const expected = { ...row, url: configured.url, bundles: release.bundles }
    yield* definition
      .boot(yield* targetOf(expected), timing.probeTimeout, expected)
      .pipe(Effect.repeat({ until: Option.isNone, schedule: Schedule.spaced(timing.poll) }))
    return { url: configured.url, bundles: release.bundles }
  })

  const resumed = (row: R, change: "none" | "update" | "replace", values: Partial<Row<Id>>) =>
    transition(row, (state, at) => MachineState.next(state, { _tag: "Resumed", ...resultOf(row), change, at }), {
      values,
    }).pipe(Effect.asVoid)

  const changeOf = Effect.fnUntraced(function* (
    row: R,
    provider: MachineProvider.Provider,
    steps: Option.Option<ReadonlyArray<MachineProvider.Step>>,
  ) {
    if (Option.isNone(steps)) return "replace" as const
    const code = yield* definition.changeAtWake(row, runningFormat(row, provider), {
      hasSteps: steps.value.length > 0,
    })
    if (code === "replace") return "replace" as const
    if (steps.value.length > 0 && !definition.updateInPlace) return "replace" as const
    if (code === "bootstrap" || code === "keep") return code
    return code === "current" && steps.value.length === 0 ? ("none" as const) : ("update" as const)
  })

  const resume = Effect.fnUntraced(function* (row: R) {
    const provider = yield* providerOf(row)
    const desired = yield* definition.desiredSetup(row)
    if (!row.binding || row.egress !== isBehindEgress(provider)) return yield* resumed(row, "replace", {})
    const binding = row.binding
    const traffic = yield* trafficOf(row, provider, runningFormat(row, provider)).pipe(
      Effect.map(Option.some),
      Effect.catchTag("MachineEgress.ForwardUnavailable", () => Effect.succeedNone),
    )
    if (Option.isNone(traffic)) return yield* resumed(row, "replace", {})
    const found = yield* within(
      MachineState.limitsMs.resume,
      "resume",
      provider.life.resume(binding, { egressTraffic: traffic.value, hosts: desired.hosts }),
    )
    if (provider.keepAlive) yield* provider.keepAlive(binding, timing.idle)
    const values = {
      url: found.url,
      network_hosts: Option.getOrNull(desired.hosts),
      keep_alive_until: later(yield* now, timing.idle),
    }
    yield* update(row, values, row)
    const running = yield* reconcile({ ...row, ...values })
    const steps = stepsInPlace(running, desired, provider)
    const change = yield* changeOf(running, provider, steps)
    if (change === "bootstrap") {
      const installed = yield* within(
        MachineState.limitsMs.updateWithDownload,
        "update",
        bootstrap(running, binding, provider, traffic.value),
      )
      const hasSteps = Option.exists(steps, (found) => found.length > 0)
      return yield* resumed(row, hasSteps ? "update" : "none", {
        ...values,
        ...installed,
        ...(!hasSteps && movedImage(row, desired, provider)),
      })
    }
    if (change === "replace")
      yield* Effect.logInfo(`${noun} ${row.id} runs code or an image that cannot update in place; Ren replaces it`)
    yield* resumed(row, change === "keep" ? "none" : change, {
      ...values,
      ...(change === "none" && movedImage(row, desired, provider)),
    })
  })

  const wake = Effect.fnUntraced(function* (row: R) {
    if (definition.applySettings && !(yield* definition.applySettings(row)))
      return yield* noAnswer(row, "it cannot run its owner’s new settings")
    if (!(yield* definition.wake(yield* targetOf(row), definition.wakeWithin)))
      return yield* noAnswer(row, "it did not confirm its wake")
    yield* answered(row)
  })

  const updating = Effect.fnUntraced(function* (row: R) {
    const provider = yield* providerOf(row)
    const desired = yield* definition.desiredSetup(row)
    const steps = stepsInPlace(row, desired, provider)
    if (Option.isNone(steps) || !definition.updateInPlace)
      return yield* updateFailed(row, "its template changed again, and the machine cannot update in place")
    yield* reserve(row, Duration.sum(timing.download, definition.bootWithin))
    const failure = yield* definition.updateInPlace(
      row,
      yield* targetOf(row),
      steps.value,
      runningFormat(row, provider),
    )
    if (Option.isSome(failure)) {
      if (row.failures + 1 >= MachineState.limitsMs.tries)
        yield* reconcile(row).pipe(
          Effect.catch((error) => Effect.logWarning(`${noun} ${row.id} did not say which release it runs`, error)),
        )
      return yield* updateFailed(row, failure.value)
    }
    yield* update(row, imageOf(desired, provider), row)
    yield* wake(row)
  })

  const endStop = Effect.fnUntraced(function* (row: R) {
    const at = yield* now
    const target = Option.filter(definition.target(row), () => (row.keep_alive_until?.getTime() ?? 0) > at.getTime())
    const stopped =
      Option.isSome(target) && definition.askToStop
        ? yield* definition.askToStop(target.value, row.stopping === "shutdown" ? "shutdown" : "move")
        : { problems: [], interrupted: Option.none() }
    const changed = yield* transition(
      row,
      (state, time) => MachineState.next(state, { _tag: "StopEnded", ...resultOf(row), at: time }),
      { interrupted: stopped.interrupted },
    )
    return [...stopped.problems, ...Option.match(changed, { onNone: () => [], onSome: (found) => found.problems })]
  })

  const recover = Effect.fn(`${name}.recover`)(function* (id: Id) {
    const row = yield* read(id)
    if (row.phase === "replacing") yield* leaveReplacing(row)
    if (row.phase !== "replacing" || (yield* definition.isNeeded(id))) yield* startRun(yield* read(id))
  })

  const step = (row: R) => {
    const steps: Partial<Record<Machine.Phase, (row: R) => Effect.Effect<unknown, StepError<E | SetupError>>>> = {
      creating: create,
      booting: boot,
      resuming: resume,
      updating,
      waking: wake,
      capacity: waitForCapacity,
      replacing: (found) => leaveReplacing(found),
    }
    const run = row.stopping ? endStop : steps[row.phase]
    if (!run) return Effect.void
    return run(row).pipe(
      Effect.catchIf(Schema.is(Unreachable), (error) => noAnswer(row, error.message)),
      Effect.catchIf(Schema.is(MachineProvider.Failed), (error) => providerFailed(row, error)),
      Effect.catchIf(Schema.is(MachineProvider.Capacity), (error) => noRoom(row, error)),
      Effect.catchIf(Schema.is(MachineProvider.Gone), () => loseGone(row)),
      Effect.catchIf(Schema.is(MachineProvider.Paused), (error) =>
        Effect.logWarning(`${noun} ${row.id} paused at its provider`, error).pipe(
          Effect.andThen(paused(row)),
          Effect.flatMap((changed) => waitAfter(row, changed)),
        ),
      ),
      Effect.catchIf(Schema.is(MachineEgress.ForwardUnavailable), (error) => failed(row, error.message)),
      Effect.catchIf(Schema.is(CredentialCallers.Retired), () => Effect.void),
      Effect.catchDefect((defect) =>
        DurableRunner.isDatabaseAway(Cause.die(defect))
          ? Effect.die(defect)
          : Effect.logError(`${noun} ${row.id} met an error in Ren while it was ${row.phase}`, defect).pipe(
              Effect.andThen(failed(row, "Ren failed while it ran this step")),
              Effect.flatMap((changed) => waitAfter(row, changed)),
            ),
      ),
      Effect.asVoid,
    )
  }

  const workArrived = (row: R) =>
    transition(row, (state, at) =>
      state.phase === row.phase && state.stopping === row.stopping
        ? MachineState.next(state, { _tag: "WorkArrived", generation: state.generation, at })
        : { state, actions: [] },
    )

  const advance = Effect.fn(`${name}.step`)(function* (id: Id, epoch: number) {
    const found = yield* definition.find(id)
    if (Option.isNone(found)) return true
    const current = yield* definition.change(found.value, (row) =>
      Effect.succeed({
        values: row.run_epoch === epoch && isResting(row) ? { run_epoch: epoch + 1 } : {},
        chats: [],
        interrupted: Option.none(),
      }),
    )
    if (Option.isNone(current)) return false
    if (current.value.run_epoch !== epoch || isResting(current.value)) return true
    yield* step(current.value)
    const next = yield* definition.find(id)
    if (Option.exists(next, (row) => row.attempt === current.value.attempt && row.phase === current.value.phase))
      yield* Effect.sleep(timing.poll)
    return false
  })

  const run = Effect.fnUntraced(function* (id: Id, epoch: number) {
    const found = yield* definition.find(id)
    if (Option.isNone(found) || found.value.run_epoch !== epoch) return
    const first = found.value
    const at = yield* now
    if (first.phase === "ready" && !first.stopping && !isAwake(first, at)) yield* workArrived(first)
    yield* Effect.yieldNow.pipe(Effect.andThen(advance(id, epoch)), Effect.repeat({ until: (isDone) => isDone }))
    yield* Effect.annotateCurrentSpan(`ren.${names.annotation}.start_kind`, startKindOf(first, at))
  })

  const start = (id: Id) => Effect.flatMap(read(id), startRun)

  const ensure = Effect.fnUntraced(function* (id: Id) {
    const row = yield* read(id)
    if (row.phase === "ready" && !row.stopping && !isAwake(row, yield* now)) yield* workArrived(row)
    yield* start(id)
  })

  const isSilent = Effect.fnUntraced(function* (row: R) {
    const target = definition.target(row)
    if (Option.isSome(target) && (yield* definition.answers(target.value))) {
      yield* transition(row, (state, at) => MachineState.next(state, { _tag: "Answered", ...resultOf(row), at }))
      return false
    }
    const status = yield* statusOf(row).pipe(
      Effect.tapError((error) => Effect.logWarning("The machine status is unknown", error)),
      Effect.option,
    )
    if (Option.isNone(status)) return false
    if (status.value === "gone") yield* loseGone(row)
    if (status.value === "paused") yield* Effect.andThen(paused(row), start(row.id))
    return status.value === "running"
  })

  const replaceIfFrozen = Effect.fnUntraced(function* (row: R, binding: Schema.Json, unansweredSince: number) {
    const provider = yield* providerOf(row)
    const isFirst = !row.unanswered_since
    if (!provider.samples) {
      if (!isFirst) return
      const message = `${noun} ${row.id} does not answer, and its provider reports no samples of its machine; Ren keeps it`
      return yield* Effect.logError(message, Cause.fail(new Unreachable({ message }))).pipe(annotate(row))
    }
    const found = yield* provider.samples(binding).pipe(
      Effect.tapError((error) => Effect.logWarning("The machine samples are unknown", error)),
      Effect.option,
    )
    if (Option.isNone(found)) return
    const sample = Option.getOrUndefined(found.value)
    const logged = (effect: Effect.Effect<void>) =>
      effect.pipe(
        annotate(row),
        Effect.annotateLogs(
          sample
            ? {
                "ren.sandbox.sampled_at": DateTime.formatIso(sample.at),
                "ren.sandbox.memory": sample.memory,
                "ren.sandbox.disk": sample.disk,
              }
            : {},
        ),
      )
    if (sample && Duration.isLessThan(DateTime.distance(sample.at, yield* DateTime.now), timing.sampleMaxAge)) {
      if (!isFirst) return
      const message = `${noun} ${row.id} does not answer, but its machine runs; Ren keeps it`
      return yield* logged(Effect.logError(message, Cause.fail(new Unreachable({ message }))))
    }
    if (!(yield* isSilent(row))) return
    const reason = reasonOf(sample)
    const ended = yield* lose(
      row,
      (state, at) => MachineState.next(state, { _tag: "Frozen", ...resultOf(row), unansweredSince, at }),
      reason === "unknown" ? "its machine stopped" : `its machine stopped with its ${reason} full`,
    )
    if (!ended.isLost) return
    const message = sample
      ? `${noun} ${row.id} does not answer, and its machine stopped at ${DateTime.formatIso(sample.at)} with ${Math.round(sample.memory * 100)}% of its memory and ${Math.round(sample.disk * 100)}% of its disk in use; Ren replaced it`
      : `${noun} ${row.id} does not answer, and its machine reports no samples; Ren replaced it`
    yield* logged(Effect.logError(message, Cause.fail(new Frozen({ message, reason }))))
  })

  const check = Effect.fn(`${name}.check`)(function* (id: Id) {
    const row = yield* read(id)
    if (!isResting(row)) yield* startRun(row)
    if (!row.binding || row.phase !== "ready" || row.stopping) return
    if (!(yield* isSilent(row))) return
    const silentFor = row.unanswered_since ? (yield* now).getTime() - row.unanswered_since.getTime() : 0
    if (silentFor >= Duration.toMillis(timing.silentCount))
      yield* transition(row, (state, at) => MachineState.next(state, { _tag: "Answered", ...resultOf(row), at }))
    else if (silentFor >= MachineState.limitsMs.silent && !(yield* isSilent(row))) return
    const reason = `it gave no answer for ${Duration.format(Duration.millis(MachineState.limitsMs.silent))}`
    const counted = yield* lose(
      row,
      (state, at) => MachineState.next(state, { _tag: "NoAnswer", ...resultOf(row), reason, at }),
      reason,
    )
    if (typeof counted.unansweredSince === "number") yield* replaceIfFrozen(row, row.binding, counted.unansweredSince)
  })

  const destroyIdle = (row: R) =>
    commit(row, (state, at) => MachineState.release(state, { generation: row.generation, at }), {
      endsRun: true,
    }).pipe(Effect.asVoid)

  const stop = Effect.fn(`${name}.stop`)(function* (id: Id, reason: "shutdown" | "move") {
    const problems = yield* Effect.gen(function* () {
      const found = yield* definition.find(id)
      if (Option.isNone(found)) return Option.some<ReadonlyArray<string>>([])
      yield* transition(found.value, (state, at) =>
        MachineState.next(state, { _tag: "StopAsked", generation: state.generation, reason, at }),
      )
      const row = yield* definition.find(id)
      if (!Option.exists(row, (found) => found.phase !== "stopped")) return Option.some<ReadonlyArray<string>>([])
      if (Option.isNone(row) || !row.value.stopping) return Option.none<ReadonlyArray<string>>()
      return Option.some(yield* endStop(row.value))
    }).pipe(Effect.repeat({ until: Option.isSome, times: stopTries, schedule: Schedule.spaced(timing.poll) }))
    return Option.getOrElse(problems, () => [`${noun} ${id} did not stop, because its machine kept changing`])
  })

  const begin = Effect.fnUntraced(function* (row: R, at: Date) {
    const isNew = isUnstarted(row)
    const isAsleep = row.phase === "failed" || (row.phase === "ready" && !row.stopping)
    if (isAsleep) yield* workArrived(row)
    if (isNew || isAsleep) yield* update(row, { last_active_at: at, ...(isNew && { phase_since: at }) })
    return yield* read(row.id)
  })

  const use = Effect.fnUntraced(function* (
    row: R,
    target: Target,
    at: Date,
  ): Effect.fn.Return<Machines.Access<Target>> {
    yield* update(row, { last_active_at: at })
    return yield* keepAlive(row, timing.idle).pipe(
      Effect.as({ _tag: "Ready", target } as const),
      Effect.catchTag("MachineProvider.Gone", () =>
        loseGone(row).pipe(
          Effect.andThen(start(row.id)),
          Effect.as({ _tag: "Starting", phase: "replacing", since: at } as const),
        ),
      ),
      Effect.catch((error) =>
        Effect.gen(function* () {
          yield* Effect.logWarning("keepAlive failed", error)
          if (!Schema.is(MachineProvider.Paused)(error) && !(yield* isPaused(row))) {
            const current = yield* read(row.id)
            return current.attempt === row.attempt ? ({ _tag: "Ready", target } as const) : yield* access(row.id)
          }
          yield* paused(row)
          yield* start(row.id)
          return { _tag: "Starting", phase: "resuming", since: at } as const
        }),
      ),
    )
  })

  const access = Effect.fn(`${name}.access`)(function* (id: Id): Effect.fn.Return<Machines.Access<Target>> {
    const row = yield* read(id)
    const at = yield* now
    const target = definition.target(row)
    if (isAwake(row, at) && Option.isSome(target)) return yield* use(row, target.value, at)
    // oxlint-disable-next-line ren/no-comments -- A stopped machine starts again only for new work or a retry, never for an access alone.
    if (row.phase === "stopped" || row.stopping === "shutdown") return { _tag: "Stopped" } as const
    if (row.phase === "failed" && !(row.retry_at && row.retry_at.getTime() <= at.getTime()))
      return {
        _tag: "Failed",
        reason: row.failure ?? `The ${noun.toLowerCase()} failed`,
        retryAt: row.retry_at,
      } as const
    const current = yield* begin(row, at)
    yield* startRun(current)
    return waitingFor(current, at)
  })

  // oxlint-disable-next-line ren/no-comments -- An awake machine gets its owner's new host list at once, and the provider hears nothing while the list is the same. A paused one gets it at its wake.
  const refreshNetwork = Effect.fn(`${name}.refreshNetwork`)(function* (id: Id) {
    const row = yield* read(id)
    const at = yield* now
    if (!row.binding || !isAwake(row, at)) return
    const applied = yield* definition.appliedHosts(row)
    const hosts = Option.getOrNull(applied)
    if (sameHosts(applied, Option.fromNullishOr(row.network_hosts))) return
    const provider = yield* providerOf(row)
    const updateNetwork = provider.updateNetwork
    if (!updateNetwork) return
    const binding = row.binding
    yield* trafficOf(row, provider, runningFormat(row, provider)).pipe(
      Effect.flatMap((traffic) => updateNetwork(binding, { egressTraffic: traffic, hosts: applied })),
      Effect.andThen(update(row, { network_hosts: hosts }, row)),
      // oxlint-disable-next-line ren/no-comments -- Kept until its wake replaces the machine.
      Effect.catchTag("MachineEgress.ForwardUnavailable", () => Effect.void),
      Effect.catch((error) => Effect.logWarning(`${noun} ${row.id} did not get its new host list`, error)),
      annotate(row),
    )
  })

  return {
    run,
    refreshNetwork,
    keepAwake,
    destroyIdle,
    stop,
    access,
    ensure,
    check,
    gone: (machine) =>
      Effect.flatMap(
        definition.find(machine.id),
        Option.match({
          onNone: () => Effect.void,
          onSome: (row) => loseGone({ ...row, generation: machine.generation }),
        }),
      ),
    recover,
    // oxlint-disable-next-line ren/no-comments -- Reads the row only. It never calls ensure or touch, so it never resumes a paused machine or extends a keep-alive. A machine past its keep-alive may be paused, so it has no target.
    awake: Effect.fn(`${name}.awake`)(function* (id: Id) {
      const row = yield* read(id)
      const at = yield* now
      return isAwake(row, at) ? definition.target(row) : Option.none()
    }),
    ready: Effect.fn(`${name}.ready`)(function* (id: Id) {
      const wait = Effect.gen(function* () {
        const result = yield* access(id)
        if (result._tag === "Ready") return Option.some(result.target)
        if (result._tag === "Failed") return yield* new Unavailable({ message: result.reason })
        if (result._tag === "Stopped") return yield* new Unavailable({ message: `${noun} ${id} is stopped` })
        if (result._tag === "Offline") return yield* new Unavailable({ message: `${noun} ${id} is offline` })
        return Option.none<Target>()
      }).pipe(Effect.withTracerEnabled(false))
      const within = Duration.sum(definition.bootWithin, definition.wakeWithin)
      return yield* wait.pipe(
        Effect.repeat({ until: Option.isSome, schedule: Schedule.spaced(timing.poll) }),
        Effect.timeoutOrElse({
          duration: within,
          orElse: () =>
            Effect.fail(new Starting({ message: `${noun} ${id} is still starting after ${Duration.format(within)}` })),
        }),
        Effect.flatMap((found) =>
          Option.isSome(found)
            ? Effect.succeed(found.value)
            : Effect.fail(new Unavailable({ message: `${noun} ${id} did not get ready` })),
        ),
      )
    }),
    retry: Effect.fn(`${name}.retry`)(function* (id: Id) {
      const row = yield* read(id)
      if (row.phase === "stopped") yield* workArrived(row)
      if (row.phase === "failed" || row.phase === "capacity")
        yield* transition(
          row,
          (state, at) => MachineState.next(state, { _tag: "RetryAsked", generation: state.generation, at }),
          { endsRun: true, values: { last_active_at: yield* now } },
        )
      yield* ensure(id)
    }),
  }
}
