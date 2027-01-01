export * as MachineLifecycle from "./machine-lifecycle.js"

import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import type { Auth } from "@ren/schema/auth"
import type { Hand } from "@ren/schema/hand"
import type { MachineTemplate } from "@ren/schema/machine-template"
import type { Machine } from "@ren/schema/machine"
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
  Schedule,
  Schema,
} from "effect"
import type { MachineAccess } from "./machine-access.js"
import { MachineProvider } from "./machine-provider.js"
import type { MachineEgress } from "./machine-egress.js"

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
  boot: Duration.seconds(120),
  download: Duration.minutes(10),
  wake: Duration.seconds(60),
  idle: Duration.minutes(10),
  busy: Duration.minutes(30),
  stuck: Duration.minutes(30),
  // oxlint-disable-next-line ren/no-comments -- A background process keeps a machine awake until this long after its last turn's progress.
  background: Duration.hours(2),
  poll: Duration.seconds(1),
  probeTimeout: Duration.seconds(3),
  sampleMaxAge: Duration.seconds(60),
  fullShare: 0.95,
  failures: 3,
  // oxlint-disable-next-line ren/no-comments -- The waits before a failed machine starts again at its next access: 10 min, 30 min, then every hour.
  retries: [Duration.minutes(10), Duration.minutes(30), Duration.hours(1)],
  // oxlint-disable-next-line ren/no-comments -- A machine that runs but whose brain gives no answer for this long is replaced. A check later than `silentCount` after the first one starts the count again, because the brain may have answered in between.
  silent: Duration.minutes(5),
  silentCount: Duration.minutes(10),
}

// oxlint-disable-next-line ren/no-comments -- The columns of a managed machine's row, under the id that its owner uses: a brain's, or the machine's own.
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

export interface TemplateConfig {
  readonly machineTemplateId: MachineTemplate.ID
  readonly config: Schema.Json
  // oxlint-disable-next-line ren/no-comments -- The system image the template's image was built on. Only a new machine changes it.
  readonly system: string | null
}

// oxlint-disable-next-line ren/no-comments -- What the owner wants for its machine now: the provider config of a new machine, a template's image (none: the provider's own), and the hosts it may reach (none: any).
export interface DesiredSetup {
  readonly config: Schema.Json
  readonly image: Option.Option<{ readonly name: string; readonly template: TemplateConfig }>
  readonly hosts: Option.Option<ReadonlyArray<string>>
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
  // oxlint-disable-next-line ren/no-comments -- Writes only into the row that was read: a row can be deleted during a wait, and another space can have a new one with its ID. With `only`, the write happens only while the row still has that phase or generation, so a write after a wait cannot undo a change made during it. False when nothing was written.
  readonly update: (
    row: Pick<Row<Id>, "id" | "organization_id" | "space_id">,
    values: Partial<Row<Id>>,
    only?: Partial<Pick<Row<Id>, "phase" | "generation">>,
  ) => Effect.Effect<boolean>
  // oxlint-disable-next-line ren/no-comments -- In one transaction: the next generation, no binding, url or keep-alive, `creating`, and the kind's own work, such as interrupting busy chats. False when the row is gone.
  readonly replace: (row: R, at: Date) => Effect.Effect<boolean>
  // oxlint-disable-next-line ren/no-comments -- Marks the machine of this generation `replacing`, unless it is already creating or replacing, and does the kind's own work in the same transaction. True when it marked it.
  readonly forceReplace: (id: Id, generation: number, at: Date) => Effect.Effect<boolean>
  // oxlint-disable-next-line ren/no-comments -- Whether work waits for the machine after a forced replace, such as a chat to continue. Then the replace starts at once.
  readonly isNeeded: (id: Id) => Effect.Effect<boolean>
  // oxlint-disable-next-line ren/no-comments -- Starts the kind's durable run for the row's run epoch, which calls `run`.
  readonly ensure: (row: R) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- What a new machine starts with, and the write of the kind's own columns that records it. Both come from one read, so the row says what the machine got.
  readonly startup: (
    row: R,
    format: "current" | "legacy",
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
  // oxlint-disable-next-line ren/no-comments -- Whether the machine's code is current when it wakes: `update` in place, or `replace` when it cannot be updated in place.
  readonly changeAtWake: (
    row: R,
    format: "current" | "legacy",
  ) => Effect.Effect<"current" | "update" | "replace" | "bootstrap", MachineProvider.Failed>
  // oxlint-disable-next-line ren/no-comments -- The in-place update of a woken machine: Ren's code when it is out of date, then the steps to its template's new config. None when it worked, or the reason it did not. A kind without it is replaced for any change.
  readonly updateInPlace?: (
    row: R,
    target: Target,
    steps: ReadonlyArray<MachineProvider.Step>,
    format: "current" | "legacy",
  ) => Effect.Effect<Option.Option<string>, E | MachineProvider.Failed>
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

// oxlint-disable-next-line ren/no-comments -- A clean-up or a replace leaves an unused machine in the first phase of a start, with no run until the next access. The first phase of a real start follows the access that began it within minutes, and a later phase or a next try always has its run.
export const isUnstarted = (row: Pick<Row<string>, "phase" | "failures" | "phase_since" | "last_active_at">) =>
  row.phase === "creating" &&
  row.failures === 0 &&
  (!row.last_active_at ||
    row.phase_since.getTime() - row.last_active_at.getTime() > Duration.toMillis(Duration.minutes(5)))

const startKinds: Readonly<Partial<Record<Machine.Phase, string>>> = {
  creating: "new",
  booting: "new",
  replacing: "replace",
}

// oxlint-disable-next-line ren/no-comments -- What a woken machine does next: wake as it is, update in place, or, for a change that its kind cannot make in place, be replaced.
const phaseAfterResume = (
  code: "current" | "update" | "replace",
  options: { readonly hasSteps: boolean; readonly canUpdateInPlace: boolean },
) => {
  if (code === "replace") return "replacing" as const
  if (code === "current" && !options.hasSteps) return "waking" as const
  return options.canUpdateInPlace ? ("updating" as const) : ("replacing" as const)
}

const now = Effect.map(Clock.currentTimeMillis, (millis) => new Date(millis))

export const later = (at: Date, duration: Duration.Input) =>
  DateTime.toDateUtc(DateTime.addDuration(DateTime.makeUnsafe(at), duration))

const sameHosts = Option.makeEquivalence(Array.makeEquivalence(Equivalence.strictEqual<string>()))

// oxlint-disable-next-line ren/no-comments -- A machine past its keep-alive may be paused.
const isAwake = (row: Pick<Row<string>, "phase" | "keep_alive_until">, at: Date) =>
  row.phase === "ready" && (row.keep_alive_until?.getTime() ?? 0) > at.getTime()

const desiredImage = (desired: DesiredSetup, provider: MachineProvider.Provider) =>
  Option.match(desired.image, { onNone: () => provider.systemImage, onSome: (image) => image.name })

// oxlint-disable-next-line ren/no-comments -- The steps that bring a machine to the image its owner wants, in place: none needed, the steps between two configs of its template on one system image, or none possible (a replace).
const stepsInPlace = <Id extends string>(row: Row<Id>, desired: DesiredSetup, provider: MachineProvider.Provider) => {
  const image = desiredImage(desired, provider)
  if (!image || !row.image || row.image === image) return Option.some<ReadonlyArray<MachineProvider.Step>>([])
  const from = row.image_template
  return Option.flatMap(
    Option.filter(
      desired.image,
      (found) => from?.machineTemplateId === found.template.machineTemplateId && from.system === found.template.system,
    ),
    (found) => (from ? provider.stepsBetween(from.config, found.template.config) : Option.none()),
  )
}

export const make = <Id extends string, R extends Row<Id>, Target, E, SetupError = never>(
  definition: Definition<Id, R, Target, E, SetupError>,
) => {
  const names = kindNames[definition.kind]
  const name = names.name
  const noun = names.noun
  const egress = definition.egress
  const isBehindEgress = (provider: MachineProvider.Provider) => egress.enabled && provider.canEgress
  const retire = (row: R) => egress.retire(definition.workload(row))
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

  // oxlint-disable-next-line ren/no-comments -- A call that failed does not say whether the machine runs. A paused one has all its files, and only a resume wakes it.
  const isPaused = Effect.fnUntraced(
    function* (row: R) {
      const provider = yield* definition.providerOf(row)
      return Boolean(row.binding) && (yield* provider.status(row.binding)) === "paused"
    },
    Effect.timeout(timing.probeTimeout),
    Effect.orElseSucceed(() => false),
  )

  const keepAlive = Effect.fnUntraced(function* (row: R, window: Duration.Duration) {
    if (!row.binding) return
    const at = yield* now
    const left = row.keep_alive_until ? row.keep_alive_until.getTime() - at.getTime() : 0
    if (left > Duration.toMillis(window) / 2) return
    const provider = yield* definition.providerOf(row)
    yield* provider.keepAlive(row.binding, window)
    yield* update(row, { keep_alive_until: later(at, window) })
  })

  const reserve = (row: R, within: Duration.Duration) =>
    keepAlive({ ...row, keep_alive_until: null }, Duration.sum(within, definition.wakeWithin)).pipe(
      Effect.catchTag("MachineProvider.Gone", (error) =>
        Effect.fail(new MachineProvider.Failed({ message: error.message })),
      ),
    )

  // oxlint-disable-next-line ren/no-comments -- Ren sends an error report when a machine fails, waits for capacity, or is replaced by force.
  const report = (row: Pick<R, "id" | "generation">, error: Failed | Replaced | MachineProvider.Capacity) =>
    ErrorReporter.report(Cause.fail(error)).pipe(annotate(row))

  // oxlint-disable-next-line ren/no-comments -- The keep-alive from what runs on the machine: a turn with progress in the last 30 min keeps it 30 min more; a background process keeps it until 2 h after the last turn's progress.
  const keepAwake = Effect.fnUntraced(function* (
    row: R,
    activity: { readonly isBusy: boolean; readonly hasBackground: boolean },
  ) {
    if (!row.last_progress_at) return
    const at = (yield* now).getTime()
    const last = row.last_progress_at.getTime()
    const turnMs = activity.isBusy && at - last < Duration.toMillis(timing.stuck) ? Duration.toMillis(timing.busy) : 0
    const backgroundMs = activity.hasBackground
      ? Math.min(Duration.toMillis(timing.busy), last + Duration.toMillis(timing.background) - at)
      : 0
    const windowMs = Math.max(turnMs, backgroundMs)
    if (windowMs <= 0) return
    yield* keepAlive(row, Duration.millis(windowMs)).pipe(
      Effect.catch((error) => Effect.logWarning("keepAlive failed", error)),
    )
  })

  // oxlint-disable-next-line ren/no-comments -- True when this failure was the last one allowed, so the machine is now `failed`.
  const fail = Effect.fnUntraced(function* (row: R, reason: string, next: Machine.Phase) {
    const failures = row.failures + 1
    yield* Effect.logWarning(`${noun} ${row.id} failed (${failures}/${timing.failures}): ${reason}`)
    if (failures < timing.failures) {
      yield* update(row, { failures, failure: reason, phase: next }, row)
      return false
    }
    const wait = timing.retries[Math.min(row.retries, timing.retries.length - 1)] ?? Duration.hours(1)
    yield* update(row, { failures, failure: reason, phase: "failed", retry_at: later(yield* now, wait) }, row)
    yield* report(row, new Failed({ message: `${noun} ${row.id} failed: ${reason}` }))
    return true
  })

  const ready = (row: R) =>
    update(
      row,
      {
        phase: "ready",
        failures: 0,
        failure: null,
        retries: 0,
        retry_at: null,
        unanswered_since: null,
        ...(row.phase === "booting" && row.bundles && { bundles: row.bundles }),
      },
      { phase: row.phase, generation: row.generation },
    )

  // oxlint-disable-next-line ren/no-comments -- Capacity is not a failure: the machine shows "waiting for capacity", and the step that hit it runs again after Retry-After.
  const waitForCapacity = Effect.fnUntraced(function* (row: R, error: MachineProvider.Capacity) {
    yield* Effect.logWarning(`Waiting for capacity: ${error.message}`)
    yield* report(row, error)
    yield* update(
      row,
      { phase: "capacity", retry_at: later(yield* now, error.retryAfter) },
      { phase: row.phase, generation: row.generation },
    )
    yield* Effect.sleep(error.retryAfter)
    yield* update(row, { phase: row.phase, retry_at: null }, { phase: "capacity", generation: row.generation })
  })

  const trafficOf = (row: R, provider: MachineProvider.Provider, format: "current" | "legacy") =>
    egress.trafficFor(
      { workload: definition.workload(row), organizationId: row.organization_id },
      {
        egress: isBehindEgress(provider),
        forward: provider.canForward && format === "current",
      },
    )

  const runningFormat = (row: R, provider: MachineProvider.Provider) => {
    if (row.bundles?.starter) return "current" as const
    const format = MachineProvider.launchOf(row.binding)?.format
    if (format) return format
    const system = row.image_template ? row.image_template.system : row.image
    return system === provider.systemImage ? ("current" as const) : ("legacy" as const)
  }

  const toReplacing = (row: R, reason: string) =>
    Effect.logInfo(`${noun} ${row.id} ${reason}; Ren replaces it`).pipe(
      Effect.andThen(update(row, { phase: "replacing" }, { phase: row.phase, generation: row.generation })),
      Effect.as(false),
    )

  const variablesFor = (input: Readonly<Record<string, string>>, traffic: MachineProvider.EgressTraffic) => {
    const variables = {
      ...input,
      ...(traffic._tag !== "None" && { REN_EGRESS: "1" }),
      ...(traffic._tag === "CredentialRequests" && { REN_EGRESS_FORWARD: traffic.entry.url }),
    }
    return { ...variables, ...ExecutorVariables.hiding(Object.keys(variables)) }
  }

  const create = Effect.fnUntraced(function* (row: R) {
    const provider = yield* definition.providerOf(row)
    const desired = yield* definition.desiredSetup(row)
    const system = Option.match(desired.image, {
      onNone: () => provider.systemImage,
      onSome: (image) => image.template.system,
    })
    const format = system === provider.systemImage ? "current" : "legacy"
    const traffic = yield* trafficOf(row, provider, format).pipe(
      Effect.map(Option.some),
      Effect.catchTag("CredentialCallers.Retired", () => Effect.succeedNone),
      Effect.catchTag("MachineEgress.ForwardUnavailable", (error) =>
        toReplacing(row, error.message).pipe(Effect.as(Option.none<MachineProvider.EgressTraffic>())),
      ),
    )
    if (Option.isNone(traffic)) return false
    const hasEgress = traffic.value._tag !== "None"
    const startup = yield* definition.startup(row, format)
    const created = yield* provider
      .create({
        labels: {
          ...definition.workload(row),
          organizationId: row.organization_id,
          spaceId: row.space_id,
        },
        config: desired.config,
        image: Option.map(desired.image, (image) => image.name),
        bundleFormat: format,
        variables: variablesFor(startup.variables, traffic.value),
        network: { egressTraffic: traffic.value, hosts: desired.hosts },
      })
      .pipe(
        Effect.map(Option.some),
        Effect.catchTag("MachineProvider.Capacity", (error) =>
          waitForCapacity(row, error).pipe(Effect.as(Option.none<MachineProvider.Created>())),
        ),
      )
    if (Option.isNone(created)) return false
    const launch = MachineProvider.launchOf(created.value.binding)
    const image = launch ? launch.image : desiredImage(desired, provider)
    const template = Option.match(desired.image, { onNone: () => null, onSome: (found) => found.template })
    yield* startup.created
    const isKept = yield* update(
      row,
      {
        provider: provider.info.id,
        binding: created.value.binding,
        image,
        image_template: image === desiredImage(desired, provider) ? template : null,
        bundles: launch ? null : (startup.bundles ?? null),
        egress: hasEgress,
        network_hosts: Option.getOrNull(desired.hosts),
        url: created.value.url,
        phase: "booting",
        keep_alive_until: later(yield* now, timing.idle),
      },
      { phase: "creating", generation: row.generation },
    )
    // oxlint-disable-next-line ren/no-comments -- The row was deleted or replaced while the provider made the machine, so nothing would ever use it.
    if (!isKept)
      yield* provider
        .destroy(created.value.binding)
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning(
              `The machine of ${noun} ${row.id} was not destroyed; the daily cleanup tries again`,
              error,
            ),
          ),
        )
    return false
  })

  const boot = Effect.fnUntraced(function* (row: R) {
    const target = Option.getOrUndefined(definition.target(row))
    if (!target) return yield* update(row, { phase: "creating" }).pipe(Effect.as(false))
    const launch = MachineProvider.launchOf(row.binding)
    const expected = launch ? { ...row, bundles: launch.versions } : row
    const downloads = Boolean(expected.bundles?.dependencies || expected.bundles?.claude)
    const within = downloads ? timing.download : definition.bootWithin
    if (downloads) yield* reserve(row, within)
    const provider = yield* definition.providerOf(row)
    const check = definition.boot(target, within, expected)
    const failure = yield* provider.bootError && row.binding
      ? Effect.raceFirst(
          check,
          provider
            .bootError(row.binding)
            .pipe(Effect.repeat({ until: Option.isSome, schedule: Schedule.spaced("5 seconds") })),
        )
      : check
    if (Option.isSome(failure)) {
      if (row.binding) yield* provider.destroy(row.binding).pipe(Effect.ignore)
      yield* update(row, { binding: null, url: null }, row)
      yield* fail(row, failure.value, "creating")
      return false
    }
    yield* ready(expected)
    yield* keepAlive(yield* read(row.id), timing.idle)
    return true
  })

  // oxlint-disable-next-line ren/no-comments -- A previous worker may have started the release without recording it. The binding keeps the launch intent; only an authenticated reply tells what runs after an update.
  const reconcile = Effect.fnUntraced(function* (row: R) {
    const intended = row.bundles ?? MachineProvider.launchOf(row.binding)?.versions
    if (!intended || !definition.running) return row
    const target = definition.target(row)
    if (Option.isNone(target)) return yield* new Unreachable({ message: "has no address for the running release" })
    const bundles = yield* definition.running(target.value, { ...row, bundles: intended }).pipe(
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
    if (!Equal.equals(row.bundles, bundles))
      yield* update(row, { bundles }, { phase: row.phase, generation: row.generation })
    return { ...row, bundles }
  })

  const resume = Effect.fnUntraced(function* (row: R) {
    if (!row.binding) return yield* update(row, { phase: "creating" }).pipe(Effect.as(false))
    const provider = yield* definition.providerOf(row)
    // oxlint-disable-next-line ren/no-comments -- An asleep machine on another image moves to the desired one at its wake: in place when its template's steps can, or by a replace. Only this step checks, so a running machine is never changed for its image.
    const desired = yield* definition.desiredSetup(row)
    const steps = stepsInPlace(row, desired, provider)
    if (Option.isNone(steps)) {
      yield* Effect.logInfo(
        `${noun} ${row.id} runs image ${row.image}; Ren replaces it with ${desiredImage(desired, provider)}`,
      )
      return yield* update(row, { phase: "replacing" }).pipe(Effect.as(false))
    }
    // oxlint-disable-next-line ren/no-comments -- A machine built for the other egress mode would get the wrong keys; it moves to the current one by a replace, as for a build.
    if (row.egress !== isBehindEgress(provider)) {
      yield* Effect.logInfo(
        `${noun} ${row.id} was created ${row.egress ? "behind" : "without"} the egress; Ren replaces it`,
      )
      return yield* update(row, { phase: "replacing" }).pipe(Effect.as(false))
    }
    const format = runningFormat(row, provider)
    const traffic = yield* trafficOf(row, provider, format).pipe(
      Effect.map(Option.some),
      Effect.catchTag("CredentialCallers.Retired", () => Effect.succeedNone),
      Effect.catchTag("MachineEgress.ForwardUnavailable", (error) =>
        toReplacing(row, error.message).pipe(Effect.as(Option.none<MachineProvider.EgressTraffic>())),
      ),
    )
    if (Option.isNone(traffic)) return false
    const resumed = yield* provider.resume(row.binding, { egressTraffic: traffic.value, hosts: desired.hosts }).pipe(
      Effect.map((found) => ({ _tag: "Connected", url: found.url }) as const),
      Effect.catchTag("MachineProvider.Gone", () => Effect.succeed({ _tag: "Gone" } as const)),
      Effect.catchTag("MachineProvider.Capacity", (error) =>
        waitForCapacity(row, error).pipe(Effect.as({ _tag: "Waited" } as const)),
      ),
    )
    if (resumed._tag === "Waited") return false
    if (resumed._tag === "Gone") {
      yield* report(row, new Replaced({ message: `${noun} ${row.id} is gone at its wake` }))
      return yield* update(row, { phase: "replacing" }, row).pipe(Effect.as(false))
    }
    yield* update(
      row,
      {
        url: resumed.url,
        keep_alive_until: null,
        network_hosts: Option.getOrNull(desired.hosts),
      },
      row,
    )
    yield* keepAlive({ ...row, keep_alive_until: null }, timing.idle)
    const observed = yield* reconcile({ ...row, url: resumed.url }).pipe(
      Effect.map(Option.some),
      Effect.catchTag("MachineLifecycle.Unreachable", (error) =>
        toReplacing(row, error.message).pipe(Effect.as(Option.none<R>())),
      ),
    )
    if (Option.isNone(observed)) return false
    const running = observed.value
    const code = yield* definition.changeAtWake(running, runningFormat(running, provider))
    if (code === "bootstrap") {
      const binding = row.binding
      return yield* Effect.gen(function* () {
        if (!provider.bootstrapHand)
          return yield* new MachineProvider.Failed({
            message: "The provider cannot install the requested hand release",
          })
        const release = yield* definition.startup(running, runningFormat(running, provider))
        if (!release.bundles?.executor || !release.bundles.dependencies)
          return yield* new MachineProvider.Failed({
            message: "The hand release changed during startup. Retry the hand.",
          })
        yield* reserve(row, timing.download)
        const configured = yield* provider.bootstrapHand(binding, variablesFor(release.variables, traffic.value))
        const expected = { ...running, url: configured.url, bundles: release.bundles }
        const target = definition.target(expected)
        if (Option.isNone(target)) return yield* new MachineProvider.Failed({ message: "The hand has no address" })
        yield* definition
          .boot(target.value, timing.probeTimeout, expected)
          .pipe(Effect.repeat({ until: Option.isNone, schedule: Schedule.spaced(timing.poll) }))
        yield* update(
          row,
          { url: configured.url, bundles: release.bundles, phase: "waking" },
          { phase: "resuming", generation: row.generation },
        )
        return false
      }).pipe(
        Effect.timeoutOrElse({
          duration: timing.download,
          orElse: () =>
            Effect.fail(
              new MachineProvider.Failed({
                message: "The executor update failed. Retry the hand to keep its files.",
              }),
            ),
        }),
      )
    }
    const phase = phaseAfterResume(code, {
      hasSteps: steps.value.length > 0,
      canUpdateInPlace: Boolean(definition.updateInPlace),
    })
    if (phase === "replacing")
      yield* Effect.logInfo(`${noun} ${row.id} runs code or an image that cannot update in place; Ren replaces it`)
    yield* update(row, { phase }, row)
    return false
  })

  // oxlint-disable-next-line ren/no-comments -- Three failed updates replace a machine that runs; its failures count from zero again on the new one. One that its provider paused, or does not know the state of, keeps its files.
  const updating = Effect.fnUntraced(function* (row: R) {
    const target = Option.getOrUndefined(definition.target(row))
    const provider = yield* definition.providerOf(row)
    const desired = yield* definition.desiredSetup(row)
    const steps = stepsInPlace(row, desired, provider)
    if (!target || Option.isNone(steps) || !definition.updateInPlace)
      return yield* update(row, { phase: "replacing" }).pipe(Effect.as(false))
    // oxlint-disable-next-line ren/no-comments -- Each attempt can spend the full download budget, then wait for the new process and wake it.
    yield* reserve(row, Duration.sum(timing.download, definition.bootWithin))
    const failure = yield* definition.updateInPlace(row, target, steps.value, runningFormat(row, provider))
    if (Option.isNone(failure))
      return yield* update(
        row,
        {
          phase: "waking",
          failures: 0,
          failure: null,
          image: desiredImage(desired, provider),
          image_template: Option.match(desired.image, {
            onNone: () => null,
            onSome: (image) => image.template,
          }),
        },
        row,
      ).pipe(Effect.as(false))
    if (row.binding && (yield* provider.status(row.binding)) === "paused")
      return yield* fail(row, `its provider paused it during its update: ${failure.value}`, "resuming")
    const failures = row.failures + 1
    yield* Effect.logWarning(`${noun} ${row.id} did not update (${failures}/${timing.failures}): ${failure.value}`)
    yield* update(
      row,
      failures >= timing.failures
        ? { phase: "replacing", failures: 0, failure: failure.value }
        : { phase: "updating", failures, failure: failure.value },
      row,
    )
    return false
  })

  const wake = Effect.fnUntraced(function* (row: R) {
    const target = Option.getOrUndefined(definition.target(row))
    if (definition.applySettings && !(yield* definition.applySettings(row))) {
      yield* Effect.logInfo(`${noun} ${row.id} cannot run its owner's new settings; Ren replaces it`)
      return yield* update(row, { phase: "replacing" }, row).pipe(Effect.as(false))
    }
    if (!target || !(yield* definition.wake(target, definition.wakeWithin))) {
      const provider = yield* definition.providerOf(row)
      // oxlint-disable-next-line ren/no-comments -- A silent machine is replaced with its files, so its provider must say first that it runs. Without an answer the run counts one failure and keeps the machine.
      if (row.binding && (yield* provider.status(row.binding)) === "paused")
        return yield* fail(row, "its provider paused it before it answered", "resuming")
      return yield* update(row, { phase: "replacing" }, row).pipe(Effect.as(false))
    }
    yield* ready(row)
    return true
  })

  const replace = Effect.fnUntraced(function* (row: R) {
    // oxlint-disable-next-line ren/no-comments -- A login has the ID of its machine, so without the row it can be the login of another space.
    if (yield* definition.replace(row, yield* now)) yield* retire(row)
    const provider = yield* definition.providerOf(row)
    if (row.binding)
      yield* provider
        .destroy(row.binding)
        .pipe(Effect.catch((error) => Effect.logWarning("Destroying the replaced machine failed", error)))
    return false
  })

  const forceReplace = Effect.fnUntraced(function* (row: Pick<R, "id" | "generation">, reason: string) {
    if (!(yield* definition.forceReplace(row.id, row.generation, yield* now))) return
    yield* report(row, new Replaced({ message: `${noun} ${row.id}: ${reason}` }))
    // oxlint-disable-next-line ren/no-comments -- A forced replace starts at once when work waits, so the chats it interrupted continue without anyone asking.
    if (yield* definition.isNeeded(row.id)) yield* ensure(row.id)
  })

  // oxlint-disable-next-line ren/no-comments -- A machine that runs but does not answer is logged at the first check that finds it silent only; the checks until isSilent replaces it log nothing.
  const replaceIfFrozen = Effect.fnUntraced(function* (
    row: R,
    binding: Schema.Json,
    provider: MachineProvider.Provider,
  ) {
    const isFirst = !row.unanswered_since
    if (Option.isNone(provider.samples)) {
      if (!isFirst) return
      const message = `${noun} ${row.id} does not answer, and its provider reports no samples of its machine; Ren keeps it`
      return yield* Effect.logError(message, Cause.fail(new Unreachable({ message }))).pipe(annotate(row))
    }
    const found = yield* provider.samples.value(binding).pipe(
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
    // oxlint-disable-next-line ren/no-comments -- A machine that paused meanwhile has no new samples either, so only one that surely runs is frozen.
    const status = yield* provider.status(binding).pipe(Effect.option)
    if (!Option.contains(status, "running") || !(yield* read(row.id)).unanswered_since) return
    const message = sample
      ? `${noun} ${row.id} does not answer, and its machine stopped at ${DateTime.formatIso(sample.at)} with ${Math.round(sample.memory * 100)}% of its memory and ${Math.round(sample.disk * 100)}% of its disk in use; Ren replaces it`
      : `${noun} ${row.id} does not answer, and its machine reports no samples; Ren replaces it`
    const reason = reasonOf(sample)
    yield* logged(Effect.logError(message, Cause.fail(new Frozen({ message, reason }))))
    yield* forceReplace(
      row,
      reason === "unknown" ? "its machine stopped" : `its machine stopped with its ${reason} full`,
    )
  })

  // oxlint-disable-next-line ren/no-comments -- Counts how long a running machine's brain has given no answer, from the first check that found it silent.
  const isSilent = Effect.fnUntraced(function* (row: R) {
    const at = yield* now
    const since =
      row.unanswered_since && at.getTime() - row.unanswered_since.getTime() < Duration.toMillis(timing.silentCount)
        ? row.unanswered_since
        : at
    if (since !== row.unanswered_since) yield* update(row, { unanswered_since: since })
    return at.getTime() - since.getTime() >= Duration.toMillis(timing.silent)
  })

  const check = Effect.fn(`${name}.check`)(function* (id: Id) {
    const row = yield* read(id)
    if (!row.binding) return
    const target = Option.filter(definition.target(row), () => row.phase === "ready")
    if (Option.isSome(target) && (yield* definition.answers(target.value))) {
      if (row.unanswered_since) yield* update(row, { unanswered_since: null })
      return
    }
    const provider = yield* definition.providerOf(row)
    const status = yield* provider.status(row.binding).pipe(
      Effect.tapError((error) => Effect.logWarning("The machine status is unknown", error)),
      Effect.option,
    )
    if (Option.isNone(status)) return
    if (status.value === "gone") return yield* forceReplace(row, "its machine is gone")
    if (row.phase !== "ready") return
    // oxlint-disable-next-line ren/no-comments -- A paused machine wakes; it is never replaced here.
    if (status.value === "paused")
      return yield* update(row, { phase: "resuming" }, row).pipe(Effect.andThen(ensure(row.id)))
    if (yield* isSilent(row)) return yield* forceReplace(row, `it gave no answer for ${Duration.format(timing.silent)}`)
    yield* replaceIfFrozen(row, row.binding, provider)
  })

  // oxlint-disable-next-line ren/no-comments -- Ends a machine that nothing uses: destroys it and leaves the row at the next generation, `creating`.
  const destroyIdle = Effect.fnUntraced(function* (row: R) {
    if (!row.binding) return
    yield* retire(row)
    const provider = yield* definition.providerOf(row)
    yield* provider.destroy(row.binding)
    yield* update(
      row,
      {
        generation: row.generation + 1,
        old_id: null,
        binding: null,
        url: null,
        keep_alive_until: null,
        phase: "creating",
      },
      row,
    )
  })

  const resumeIfExpired = Effect.fnUntraced(function* (row: R) {
    const at = yield* now
    if (row.keep_alive_until && row.keep_alive_until.getTime() > at.getTime()) return true
    return yield* update(row, { phase: row.binding ? "resuming" : "creating" }).pipe(Effect.as(false))
  })

  const phases = {
    creating: create,
    booting: boot,
    resuming: resume,
    updating,
    waking: wake,
    replacing: replace,
    ready: resumeIfExpired,
    failed: () => Effect.succeed(true),
    stopped: () => Effect.succeed(true),
    capacity: (row) => update(row, { phase: row.binding ? "resuming" : "creating" }).pipe(Effect.as(false)),
  } satisfies Record<Exclude<Machine.Phase, "offline">, (row: R) => Effect.Effect<boolean, unknown>>

  // oxlint-disable-next-line ren/no-comments -- True when the run is done: the machine is ready or failed, or its row was deleted meanwhile.
  const step = Effect.fn(`${name}.step`)(function* (id: Id) {
    const found = yield* definition.find(id)
    if (Option.isNone(found)) return true
    const phase = found.value.phase
    // oxlint-disable-next-line ren/no-comments -- Only a machine that a person connects goes offline, and Ren does not run that one.
    if (phase === "offline") return yield* Effect.die(new Error(`${noun} ${id} is offline`))
    return yield* phases[phase](found.value)
  })

  // oxlint-disable-next-line ren/no-comments -- The body of the kind's durable run: steps until the machine is ready or failed.
  const run = (id: Id) =>
    Effect.gen(function* () {
      const found = yield* definition.find(id)
      if (Option.isNone(found)) return
      const first = found.value
      if (yield* step(id)) return
      yield* Effect.yieldNow.pipe(Effect.andThen(step(id)), Effect.repeat({ until: (isDone) => isDone }))
      yield* Effect.annotateCurrentSpan(
        `ren.${names.annotation}.start_kind`,
        startKinds[first.phase] ?? (first.binding ? "resume" : "new"),
      )
    }).pipe(
      // oxlint-disable-next-line ren/no-comments -- Every provider failure counts, so an outage ends in failed and its report, not in endless retries. The run tries again until the machine is failed, then ends.
      Effect.catchIf(Schema.is(MachineProvider.Failed), (error) =>
        read(id).pipe(
          Effect.flatMap((row) => fail(row, error.message, row.phase)),
          Effect.flatMap((isFailed) => (isFailed ? Effect.void : Effect.fail(error))),
        ),
      ),
    )

  const ensure = (id: Id) => Effect.flatMap(read(id), definition.ensure)

  const restart = (row: R, retries: number, at: Date) =>
    update(row, {
      phase: row.binding ? "resuming" : "creating",
      failures: 0,
      run_epoch: row.run_epoch + 1,
      retries,
      retry_at: null,
      last_active_at: at,
    })

  const start = Effect.fnUntraced(function* (row: R, at: Date) {
    if (row.phase === "failed") yield* restart(row, row.retries + 1, at)
    const isBeginning = row.phase === "ready" || row.phase === "failed" || isUnstarted(row)
    if (isBeginning) yield* update(row, { last_active_at: at, phase_since: at })
    yield* ensure(row.id)
    const shown: Partial<Record<Machine.Phase, string>> = { ready: "resuming", capacity: "waiting for capacity" }
    return {
      _tag: "Starting",
      phase: shown[row.phase] ?? row.phase,
      since: isBeginning ? at : row.phase_since,
    } as const
  })

  const access = Effect.fn(`${name}.access`)(function* (id: Id): Effect.fn.Return<MachineAccess.Access<Target>> {
    const row = yield* read(id)
    const at = yield* now
    const target = definition.target(row)
    if (isAwake(row, at) && Option.isSome(target)) {
      yield* update(row, { last_active_at: at })
      const phase = yield* keepAlive(row, timing.idle).pipe(
        Effect.as("ready" as const),
        Effect.catchTag("MachineProvider.Gone", () => Effect.succeed("replacing" as const)),
        Effect.catch((error) =>
          Effect.logWarning("keepAlive failed", error).pipe(
            Effect.andThen(isPaused(row)),
            Effect.map((found) => (found ? ("resuming" as const) : ("ready" as const))),
          ),
        ),
      )
      if (phase === "ready") return { _tag: "Ready", target: target.value } as const
      yield* update(row, { phase }, row)
      yield* ensure(row.id)
      return { _tag: "Starting", phase, since: at } as const
    }
    // oxlint-disable-next-line ren/no-comments -- A stopped machine starts again only for new work or a retry, never for an access alone.
    if (row.phase === "stopped") return { _tag: "Stopped" } as const
    if (row.phase === "failed" && !(row.retry_at && row.retry_at.getTime() <= at.getTime()))
      return {
        _tag: "Failed",
        reason: row.failure ?? `The ${noun.toLowerCase()} failed`,
        retryAt: row.retry_at,
      } as const
    return yield* start(row, at)
  })

  // oxlint-disable-next-line ren/no-comments -- An awake machine gets its owner's new host list at once, and the provider hears nothing while the list is the same. A paused one gets it at its wake.
  const refreshNetwork = Effect.fn(`${name}.refreshNetwork`)(function* (id: Id) {
    const row = yield* read(id)
    const at = yield* now
    if (!row.binding || !isAwake(row, at)) return
    const applied = yield* definition.appliedHosts(row)
    const hosts = Option.getOrNull(applied)
    if (sameHosts(applied, Option.fromNullishOr(row.network_hosts))) return
    const provider = yield* definition.providerOf(row)
    if (Option.isNone(provider.updateNetwork)) return
    const binding = row.binding
    const updateNetwork = provider.updateNetwork.value
    yield* trafficOf(row, provider, runningFormat(row, provider)).pipe(
      Effect.flatMap((traffic) => updateNetwork(binding, { egressTraffic: traffic, hosts: applied })),
      Effect.andThen(update(row, { network_hosts: hosts })),
      // oxlint-disable-next-line ren/no-comments -- Kept until its wake replaces the machine.
      Effect.catchTag("MachineEgress.ForwardUnavailable", () => Effect.void),
      Effect.catch((error) => Effect.logWarning(`${noun} ${row.id} did not get its new host list`, error)),
      annotate(row),
    )
  })

  const lifecycle = {
    run,
    refreshNetwork,
    keepAwake,
    forceReplace,
    destroyIdle,
    access,
    ensure,
    check,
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
      if (row.phase === "failed" || row.phase === "stopped") yield* restart(row, 0, yield* now)
      yield* ensure(id)
    }),
  }
  return lifecycle satisfies MachineAccess.Interface<Id, Target>
}
