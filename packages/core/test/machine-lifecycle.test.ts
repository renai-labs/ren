import { describe, expect } from "bun:test"
import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import { Auth } from "@ren/schema/auth"
import { Hand } from "@ren/schema/hand"
import type { Machine } from "@ren/schema/machine"
import { MachineTemplate } from "@ren/schema/machine-template"
import { Space } from "@ren/schema/space"
import { Clock, DateTime, Deferred, Duration, Effect, ErrorReporter, Fiber, Option, Redacted, Schema } from "effect"
import { TestClock } from "effect/testing"
import { MachineLifecycle } from "../src/machine-lifecycle.js"
import { MachineProvider } from "../src/machine-provider.js"
import { MachineEgress } from "../src/machine-egress.js"
import { testEffect } from "./lib/effect.js"

const reports: Array<string> = []

const it = testEffect(
  ErrorReporter.layer([
    ErrorReporter.make((report) =>
      reports.push(
        `${"_tag" in report.error ? String(report.error._tag) : report.error.name}: ${report.error.message}`,
      ),
    ),
  ]),
)

const capacityFor = Duration.seconds(30)

const templateId = MachineTemplate.ID.create()

// oxlint-disable-next-line ren/no-comments -- A kind of machine that lives in memory: its rows in a map, its provider a counter, its ready check and its probe two switches.
const kindWith = (options: {
  readonly canUpdateInPlace: boolean
  readonly kind?: Machine.Kind
  readonly isNeeded?: boolean
  readonly canSample?: boolean
  readonly egress?: boolean
}) =>
  Effect.gen(function* () {
    const rows = new Map<Hand.ID, MachineLifecycle.Row<Hand.ID>>()
    const switches = {
      hasWork: false,
      isSaved: false,
      boots: false,
      // oxlint-disable-next-line ren/no-comments -- Ren itself has an error in the step that makes a machine.
      isBroken: false,
      fatal: Option.none<MachineProvider.BootError>(),
      launch: Option.none<{ readonly image: string; readonly versions: Readonly<Record<string, string>> }>(),
      answers: true,
      release: Option.none<Effect.Effect<Readonly<Record<string, string>>, MachineProvider.Failed>>(),
      connects: true,
      alive: true,
      isBusyProvider: false,
      pausesOnUpdate: false,
      capacity: false,
      full: false,
      changeAtWake: "current" as "current" | "update" | "replace",
      updates: true,
      wakes: true,
      // oxlint-disable-next-line ren/no-comments -- The provider paused the machine, while Ren counts it as awake. Only a resume or its status then says that it still exists.
      isPaused: false,
      isGone: false,
      hasStatus: true,
      // oxlint-disable-next-line ren/no-comments -- Its provider knows of the pause when it refuses to keep it awake, or only that the call failed.
      saysPaused: false,
      hasLeases: true,
      // oxlint-disable-next-line ren/no-comments -- The machine ends by itself after each start, so its provider reports it as paused again.
      ends: false,
      startedAt: 0,
      onUpdate: Effect.void,
      wanted: { config: {}, image: Option.none(), hosts: Option.none() } as MachineLifecycle.DesiredSetup,
      applied: Option.none<ReadonlyArray<string>>(),
      system: "system",
      sample: Option.none<MachineProvider.Sample>(),
      // oxlint-disable-next-line ren/no-comments -- What happens while the provider answers a request for the samples or the status.
      onSample: Effect.void as Effect.Effect<unknown>,
      onStatus: Effect.void as Effect.Effect<unknown>,
      onDestroy: Effect.void as Effect.Effect<unknown>,
      // oxlint-disable-next-line ren/no-comments -- What happens once, right after the machine answered its first check or its wake.
      onAnswer: Effect.void as Effect.Effect<unknown>,
      held: Option.none<{ readonly entered: Deferred.Deferred<void>; readonly release: Deferred.Deferred<void> }>(),
      traffic: (_generation: number) => Option.some<MachineProvider.EgressTraffic>(MachineProvider.noEgressTraffic),
    }
    const answeredOnce = Effect.suspend(() => {
      const work = switches.onAnswer
      switches.onAnswer = Effect.void
      return work
    })
    const running = new Set<string>()
    const images: Array<Option.Option<string>> = []
    const networks: Array<Option.Option<ReadonlyArray<string>>> = []
    const traffics: Array<MachineProvider.EgressTraffic> = []
    const machineCans: Array<MachineEgress.MachineCan> = []
    const variables: Array<Readonly<Record<string, string>>> = []
    const steps: Array<ReadonlyArray<string>> = []
    const updated: Array<string> = []
    const leases: Array<number> = []
    const formats: Array<string> = []
    const boots: Array<number> = []
    const beforeBoot: Array<Readonly<Record<string, string>> | null | undefined> = []
    const destroyed: Array<number> = []
    const made = { count: 0 }
    const log: Array<string> = []
    const left: Array<number> = []
    const creating: {
      held?: { readonly entered: Deferred.Deferred<void>; readonly release: Deferred.Deferred<void> }
    } = {}
    const provider = MachineProvider.make({
      id: MachineProvider.ID.make("memory"),
      title: "Memory",
      usage: [{ _tag: "Unmetered", part: "Test", reason: "It runs in the test" }],
      description: "Machines in the test’s memory.",
      egress: options.egress ? ["All", "CredentialRequests"] : [],
      canMount: false,
      systemImage: "system",
      config: Schema.Struct({
        packages: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
      }),
      binding: Schema.Struct({ number: Schema.Int, launch: Schema.optionalKey(MachineProvider.Launch) }),
      images: {
        start: () => Effect.succeed({ _tag: "Ready" as const, image: "built" }),
        status: () => Effect.succeed({ _tag: "Ready" as const, image: "built" }),
        // oxlint-disable-next-line ren/no-comments -- A config that only adds packages installs them in place; any other change needs a new machine.
        stepsBetween: (from, to) =>
          from.packages.every((name) => to.packages.includes(name))
            ? Option.some(
                to.packages
                  .filter((name) => !from.packages.includes(name))
                  .map((name) => ({ command: `install ${name}`, user: "root" as const })),
              )
            : Option.none(),
      },
      life: {
        _tag: "Managed",
        create: (input) => {
          images.push(input.image)
          networks.push(input.network.hosts)
          traffics.push(input.network.egressTraffic)
          variables.push(input.variables)
          if (switches.capacity || switches.full) {
            switches.capacity = false
            return Effect.fail(new MachineProvider.Capacity({ message: "no room", retryAfter: capacityFor }))
          }
          made.count += 1
          switches.isPaused = false
          const created = {
            binding: {
              number: made.count,
              ...Option.match(switches.launch, { onNone: () => ({}), onSome: (launch) => ({ launch }) }),
            },
            url: `http://machine-${made.count}.test`,
          }
          const held = creating.held
          if (!held) return Effect.succeed(created)
          return Deferred.succeed(held.entered, undefined).pipe(
            Effect.andThen(Deferred.await(held.release)),
            Effect.as(created),
          )
        },
        resume: (binding, network) =>
          switches.connects
            ? Effect.gen(function* () {
                switches.startedAt = yield* Clock.currentTimeMillis
                switches.isPaused = switches.ends
                networks.push(network.hosts)
                return { url: `http://machine-${binding.number}.test` }
              })
            : Effect.fail(new MachineProvider.Failed({ message: "the provider answered 500" })),
        destroy: (binding) =>
          Effect.suspend(() => switches.onDestroy).pipe(
            Effect.andThen(
              Effect.sync(() => {
                destroyed.push(binding.number)
                log.push(`destroy ${binding.number}`)
              }),
            ),
          ),
        status: () =>
          Effect.suspend(() => switches.onStatus).pipe(
            Effect.andThen(
              Effect.suspend(() => {
                if (!switches.hasStatus)
                  return Effect.fail(new MachineProvider.Failed({ message: "the provider answered 503" }))
                if (switches.isGone) return Effect.succeed("gone" as const)
                return Effect.succeed(switches.isPaused ? ("paused" as const) : ("running" as const))
              }),
            ),
          ),
        list: Effect.sync(() =>
          [...rows.values()].flatMap((row) =>
            left.map((number) => ({ kind: "hand" as const, id: row.id, generation: 1, binding: { number } })),
          ),
        ),
      },
      updateNetwork: (_binding, network) =>
        Effect.suspend(() =>
          switches.isPaused
            ? Effect.fail(new MachineProvider.Failed({ message: "the sandbox does not run now" }))
            : Effect.sync(() => void networks.push(network.hosts)),
        ),
      keepAlive: (_, window) =>
        Effect.suspend(
          (): Effect.Effect<void, MachineProvider.Gone | MachineProvider.Paused | MachineProvider.Failed> => {
            if (!switches.hasLeases)
              return Effect.fail(new MachineProvider.Failed({ message: "the provider answered 503" }))
            if (switches.pausesOnUpdate && Duration.toSeconds(window) > 600)
              return Effect.fail(new MachineProvider.Paused({ message: "the sandbox paused before the update" }))
            if (switches.isPaused && switches.saysPaused)
              return Effect.fail(new MachineProvider.Paused({ message: "the sandbox is paused" }))
            if (!switches.alive) return Effect.fail(new MachineProvider.Gone({ message: "the sandbox is gone" }))
            if (switches.isPaused)
              return Effect.fail(new MachineProvider.Failed({ message: "the sandbox does not run now" }))
            if (switches.isBusyProvider && Duration.toSeconds(window) > 600)
              return Effect.fail(new MachineProvider.Failed({ message: "the provider answered 429" }))
            return Effect.sync(() => void leases.push(Duration.toSeconds(window)))
          },
        ),
      bootError: () => Effect.succeed(switches.fatal),
      ended: (_, since) =>
        Effect.sync(() =>
          switches.ends && switches.startedAt >= since.getTime()
            ? Option.some("The container ended with exit code 1")
            : Option.none(),
        ),
      ...(options.canSample && {
        samples: () => Effect.suspend(() => switches.onSample).pipe(Effect.andThen(Effect.sync(() => switches.sample))),
      }),
    })
    const read = (id: Hand.ID) =>
      Effect.sync(() => rows.get(id)).pipe(Effect.flatMap(Effect.fromNullishOr), Effect.orDie)
    const update = (
      of: Pick<MachineLifecycle.Row<Hand.ID>, "id">,
      values: Partial<MachineLifecycle.Row<Hand.ID>>,
      only: Partial<Pick<MachineLifecycle.Row<Hand.ID>, "phase" | "generation">> = {},
    ) =>
      Effect.flatMap(read(of.id), (row) =>
        Effect.sync(() => {
          if ((only.phase ?? row.phase) !== row.phase || (only.generation ?? row.generation) !== row.generation)
            return false
          rows.set(of.id, { ...row, ...values })
          return true
        }),
      )
    // oxlint-disable-next-line ren/no-comments -- What happens between the read of a row and the next write that locks it. It runs once.
    const between: { work?: Effect.Effect<unknown>; read?: Effect.Effect<unknown>; run?: Effect.Effect<unknown> } = {}
    // oxlint-disable-next-line ren/no-comments -- The same once: after a write and before the next read, and after the start of a run and before the run.
    const once = (name: "read" | "run") =>
      Effect.suspend(() => {
        const work = between[name] ?? Effect.void
        delete between[name]
        return work
      })
    const holder: { run?: (id: Hand.ID, epoch: number) => Effect.Effect<void, unknown> } = {}
    const machines = MachineLifecycle.make<Hand.ID, MachineLifecycle.Row<Hand.ID>, string, never>({
      kind: options.kind ?? "hand",
      egress: {
        enabled: Boolean(options.egress),
        entryFor: () => Effect.succeedNone,
        trafficFor: (machine, machineCan) =>
          Effect.suspend(() => {
            machineCans.push(machineCan)
            return Option.match(switches.traffic(machine.workload.generation), {
              onNone: () => Effect.fail(new MachineEgress.ForwardUnavailable({ message: "cannot forward" })),
              onSome: Effect.succeed,
            })
          }),
        retire: () => Effect.void,
      },
      workload: (row) => ({ kind: "hand", id: row.id, generation: row.generation }),
      providerOf: () => Effect.sync(() => ({ ...provider, systemImage: switches.system })),
      bootWithin: Duration.seconds(1),
      wakeWithin: Duration.seconds(1),
      find: (id) => Effect.sync(() => Option.fromNullishOr(rows.get(id))),
      update,
      change: (owned, decide) =>
        Effect.gen(function* () {
          const work = between.work
          delete between.work
          if (work) yield* work
          const row = rows.get(owned.id)
          if (!row) return Option.none()
          const decided = yield* decide(row)
          rows.set(owned.id, { ...row, ...decided.values })
          yield* once("read")
          return Option.some(row)
        }),
      isNeeded: () => Effect.succeed(options.isNeeded ?? true),
      hasEnded: () => Effect.succeed(false),
      hasWork: () => Effect.sync(() => switches.hasWork),
      moveWork: (row, previous) => Effect.sync(() => void log.push(`move ${previous.generation} to ${row.generation}`)),
      remove: (life, machine) => life.destroy(machine.binding),
      providerNamed: () => Effect.succeed(provider),
      // oxlint-disable-next-line ren/no-comments -- Like the durable run: one run per epoch of a machine at a time; an ensure during it does nothing.
      start: (row) => {
        const key = `${row.id}:${row.run_epoch}`
        return !holder.run || running.has(key)
          ? Effect.void
          : Effect.sync(() => running.add(key)).pipe(
              Effect.andThen(once("run")),
              Effect.andThen(holder.run(row.id, row.run_epoch)),
              Effect.ignore,
              Effect.ensuring(Effect.sync(() => running.delete(key))),
            )
      },
      startup: () =>
        switches.isBroken
          ? Effect.die(new Error("a value is missing"))
          : Effect.succeed({
              variables: { POSTHOG_PROJECT_KEY: "phc_ren", REN_URL: "https://ren.test" },
              created: Effect.void,
            }),
      desiredSetup: () => Effect.sync(() => switches.wanted),
      appliedHosts: () => Effect.sync(() => switches.applied),
      target: (row) => Option.fromNullishOr(row.url),
      boot: (_, within, row) =>
        Option.isSome(switches.fatal)
          ? Effect.sleep(within).pipe(Effect.as(Option.some("timeout")))
          : Effect.sync(() => {
              beforeBoot.push(rows.get(row.id)?.bundles)
              boots.push(Duration.toSeconds(within))
              return switches.boots ? Option.none() : Option.some("The machine did not answer")
            }).pipe(Effect.tap(answeredOnce)),
      wake: () => Effect.sync(() => switches.wakes && !switches.isPaused).pipe(Effect.tap(answeredOnce)),
      running: (_, row) => Option.getOrElse(switches.release, () => Effect.succeed(row.bundles ?? {})),
      changeAtWake: (_, format) =>
        Effect.sync(() => {
          formats.push(format)
          return switches.changeAtWake
        }),
      ...(options.canUpdateInPlace && {
        updateInPlace: (
          row: MachineLifecycle.Row<Hand.ID>,
          _target: string,
          applied: ReadonlyArray<MachineProvider.Step>,
        ) =>
          Option.match(switches.held, {
            onNone: () => switches.onUpdate,
            onSome: (held) =>
              Deferred.succeed(held.entered, undefined).pipe(Effect.andThen(Deferred.await(held.release))),
          }).pipe(
            Effect.andThen(
              Effect.sync(() => {
                if (!switches.updates || switches.isPaused) return Option.some("the new version did not answer")
                updated.push(row.id)
                steps.push(applied.map((step) => step.command))
                switches.changeAtWake = "current"
                return Option.none<string>()
              }),
            ),
          ),
      }),
      answers: () => Effect.sync(() => switches.answers),
      askToStop: (target, reason) =>
        Effect.sync(() => {
          log.push(`${reason} ${target}`)
          return { problems: switches.isSaved ? [] : [`${target} saved late`], interrupted: Option.none() }
        }),
      savesWithin: Duration.minutes(10),
    })
    holder.run = machines.run
    const add = (values: Partial<MachineLifecycle.Row<Hand.ID>> = {}) => {
      const id = Hand.ID.create()
      rows.set(id, {
        id,
        old_id: null,
        organization_id: Auth.OrganizationID.create(),
        space_id: Space.ID.create(),
        provider: null,
        binding: null,
        image: null,
        image_template: null,
        egress: false,
        url: null,
        generation: 1,
        run_epoch: 0,
        phase: "creating",
        phase_since: new Date(0),
        attempt: 0,
        stopping: null,
        stopping_since: null,
        keeps_work: false,
        previous: null,
        kept: [],
        lost_at: null,
        failures: 0,
        failure: null,
        keep_alive_until: null,
        last_active_at: null,
        last_progress_at: null,
        retry_at: null,
        retries: 0,
        unanswered_since: null,
        network_hosts: null,
        ...values,
      })
      return id
    }
    return {
      machines,
      between,
      leases,
      formats,
      boots,
      beforeBoot,
      switches,
      destroyed,
      updated,
      read,
      update,
      add,
      log,
      left,
      creating,
      images,
      networks,
      traffics,
      machineCans,
      variables,
      steps,
    }
  })

const kind = kindWith({ canUpdateInPlace: true })

describe("MachineLifecycle", () => {
  it.effect("a resumed machine that never reports its running release is replaced after the wake deadline", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      memory.switches.boots = true
      const id = memory.add({ phase: "resuming", binding: { number: 42 }, bundles: { starter: "a".repeat(16) } })
      memory.switches.release = Option.some(Effect.never)
      const run = yield* memory.machines.run(id, 0).pipe(Effect.forkChild)
      yield* TestClock.adjust(Duration.millis(999))
      expect(memory.destroyed).toEqual([])
      yield* TestClock.adjust(Duration.millis(1))
      expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 2 })
      expect(memory.destroyed).toEqual([42])
      yield* Fiber.join(run)
    }),
  )

  it.effect("a release read failure during reconciliation keeps the binding for a later retry", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      const id = memory.add({ phase: "resuming", binding: { number: 42 }, bundles: { starter: "a".repeat(16) } })
      memory.switches.release = Option.some(
        Effect.fail(new MachineProvider.Failed({ message: "Invalid current.json" })),
      )
      yield* memory.machines.run(id, 0).pipe(Effect.forkChild)
      yield* TestClock.adjust(Duration.millis(1))
      expect(yield* memory.read(id)).toMatchObject({ failures: 1, generation: 1, binding: { number: 42 } })
      expect(memory.destroyed).toEqual([])
    }),
  )
  it.effect("a machine that says it cannot start is the only one until the wait is over or a person tries again", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      memory.switches.launch = Option.some({ image: "system", versions: { dependencies: "a".repeat(16) } })
      memory.switches.fatal = Option.some({ reason: "The starter failed", isRelease: true })
      const id = memory.add()
      const run = yield* memory.machines.run(id, 0).pipe(Effect.forkChild)
      yield* TestClock.adjust(Duration.seconds(30))
      yield* Fiber.join(run)
      expect(yield* memory.read(id)).toMatchObject({ phase: "failed", failure: "The starter failed", failures: 3 })
      expect([memory.images.length, memory.destroyed]).toEqual([1, [1]])
      yield* memory.machines.access(id)
      expect(memory.images).toHaveLength(1)
      memory.switches.fatal = Option.none()
      memory.switches.boots = true
      yield* memory.machines.retry(id)
      expect(yield* memory.read(id)).toMatchObject({ phase: "ready" })
      expect(memory.images).toHaveLength(2)
    }),
  )
  it.effect("a machine that could not get its starter is followed by another one after a short wait", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      memory.switches.fatal = Option.some({ reason: "The storage did not answer", isRelease: false })
      const id = memory.add()
      const run = yield* memory.machines.run(id, 0).pipe(Effect.forkChild)
      const pass = TestClock.adjust(Duration.millis(100)).pipe(Effect.repeat({ times: 8 }))
      yield* pass
      expect(yield* memory.read(id)).toMatchObject({ generation: 2, failures: 1 })
      expect(memory.images).toHaveLength(1)
      memory.switches.fatal = Option.none()
      memory.switches.boots = true
      yield* pass
      yield* Fiber.join(run)
      expect(yield* memory.read(id)).toMatchObject({ phase: "ready", failures: 0 })
      expect(memory.images).toHaveLength(2)
    }),
  )

  it.effect("on create replay a machine is recorded with its original launch, never the release of the retry", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      const id = memory.add()
      const versions = { starter: "a".repeat(16), dependencies: "d".repeat(16), executor: "e".repeat(16) }
      memory.switches.launch = Option.some({ image: "original", versions })
      memory.switches.system = "replacement"
      memory.switches.boots = true
      yield* memory.machines.access(id)
      expect(yield* memory.read(id)).toMatchObject({ image: "original", bundles: versions, phase: "ready" })
      expect(memory.beforeBoot).toEqual([null])
    }),
  )
  it.effect("a machine downloading packages has ten minutes to boot and a provider timeout beyond the last probe", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      memory.switches.boots = true
      const row = {
        phase: "booting",
        binding: { number: 1 },
        url: "http://machine-1.test",
        bundles: { dependencies: "a".repeat(16) },
      } as const
      yield* memory.machines.run(memory.add(row), 0)
      expect(memory.boots).toEqual([600])
      expect(memory.leases.at(0)).toBeGreaterThan(600)
    }),
  )
  it.effect("a new machine gets the names of Ren's own variables, so its executor keeps them from the agent", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      memory.switches.boots = true
      yield* memory.machines.access(memory.add())
      expect(memory.variables).toEqual([
        {
          POSTHOG_PROJECT_KEY: "phc_ren",
          REN_URL: "https://ren.test",
          [ExecutorVariables.hidden]: "POSTHOG_PROJECT_KEY",
        },
      ])
    }),
  )

  it.effect("a machine whose credential requests go to the forward entry starts its forwarder for it", () =>
    Effect.gen(function* () {
      const memory = yield* kindWith({ canUpdateInPlace: true, egress: true })
      memory.switches.boots = true
      const entry = { url: "https://egress.ren.test", username: "ren-a", password: Redacted.make("secret") }
      const traffic = { _tag: "CredentialRequests", entry } as const
      memory.switches.traffic = () => Option.some(traffic)
      const id = memory.add()
      yield* memory.machines.access(id)
      expect(memory.variables[0]).toMatchObject({ REN_EGRESS: "1", REN_EGRESS_FORWARD: "https://egress.ren.test" })
      expect(memory.traffics).toEqual([traffic])
      expect(yield* memory.read(id)).toMatchObject({ phase: "ready", egress: true })
    }),
  )

  it.effect("a running starter keeps its downloads and forwarder while its template rebuilds on a later system", () =>
    Effect.gen(function* () {
      const memory = yield* kindWith({ canUpdateInPlace: true, egress: true })
      memory.switches.boots = true
      const template = { machineTemplateId: templateId, config: {}, system: "system" }
      memory.switches.wanted = { config: {}, image: Option.some({ name: "custom", template }), hosts: Option.none() }
      const id = memory.add({
        phase: "resuming",
        image: "custom",
        image_template: template,
        egress: true,
        binding: { number: 1 },
        bundles: { starter: "a".repeat(16) },
      })
      memory.switches.system = "later"
      yield* memory.machines.run(id, 0)
      expect(memory.machineCans).toEqual([{ egress: true, forward: true }])
      expect(memory.formats).toEqual(["current"])
      expect(memory.destroyed).toEqual([])
    }),
  )

  it.effect("a hand booted before publication on a previous capable system can still take the first update", () =>
    Effect.gen(function* () {
      const memory = yield* kindWith({ canUpdateInPlace: true, egress: true })
      const template = { machineTemplateId: templateId, config: {}, system: "system" }
      memory.switches.wanted = { config: {}, image: Option.some({ name: "custom", template }), hosts: Option.none() }
      const versions = { dependencies: "a".repeat(16), executor: "b".repeat(16) }
      const id = memory.add({
        phase: "resuming",
        image: "custom",
        image_template: template,
        egress: true,
        binding: { number: 1, launch: { image: "custom", format: "current", versions } },
        bundles: versions,
      })
      memory.switches.system = "later"
      yield* memory.machines.run(id, 0)
      expect(memory.formats).toEqual(["current"])
      expect(memory.destroyed).toEqual([])
    }),
  )

  it.effect("a machine without recorded capabilities uses the system image to decide whether it can forward", () =>
    Effect.gen(function* () {
      const memory = yield* kindWith({ canUpdateInPlace: true, egress: true })
      memory.switches.boots = true
      const template = (system: string) =>
        ({
          config: {},
          image: Option.some({
            name: `template-on-${system}`,
            template: { machineTemplateId: templateId, config: {}, system },
          }),
          hosts: Option.none(),
        }) satisfies MachineLifecycle.DesiredSetup
      yield* memory.machines.access(memory.add())
      memory.switches.wanted = template("system")
      yield* memory.machines.access(memory.add())
      memory.switches.wanted = template("older")
      yield* memory.machines.access(memory.add())
      expect(memory.machineCans).toEqual([
        { egress: true, forward: true },
        { egress: true, forward: true },
        { egress: true, forward: false },
      ])
    }),
  )

  it.effect(
    "a machine whose egress traffic Ren cannot serve is replaced at its wake; the next generation gets its traffic",
    () =>
      Effect.gen(function* () {
        const memory = yield* kindWith({ canUpdateInPlace: true, egress: true })
        memory.switches.boots = true
        const proxy = {
          address: "egress.ren.test:1080",
          username: "ren-a",
          password: Redacted.make("secret"),
          ca: Option.none(),
        }
        const proxied = Option.some<MachineProvider.EgressTraffic>({ _tag: "All", proxy })
        memory.switches.traffic = () => proxied
        const id = memory.add()
        yield* memory.machines.access(id)
        yield* TestClock.adjust(Duration.minutes(11))
        memory.switches.traffic = (generation) => (generation === 1 ? Option.none() : proxied)
        yield* memory.machines.access(id)
        expect(yield* memory.read(id)).toMatchObject({ generation: 2, phase: "ready", egress: true })
        expect(memory.destroyed).toEqual([1])
      }),
  )

  it.effect(
    "a machine that fails 3 times waits 10 min, then 30 min, then every hour; the next access after that starts it again",
    () =>
      Effect.gen(function* () {
        reports.length = 0
        const memory = yield* kind
        const id = memory.add()
        const phase = Effect.map(memory.machines.access(id), (access) => access._tag)
        expect(yield* phase).toBe("Starting")
        expect(yield* memory.read(id)).toMatchObject({ phase: "failed", failures: 3, retries: 1 })
        const waits = [Duration.minutes(10), Duration.minutes(30), Duration.hours(1), Duration.hours(1)]
        yield* Effect.forEach(
          waits,
          (wait, index) =>
            Effect.gen(function* () {
              yield* TestClock.adjust(Duration.subtract(wait, Duration.seconds(1)))
              expect(yield* phase).toBe("Failed")
              yield* TestClock.adjust(Duration.seconds(2))
              if (index === waits.length - 1) memory.switches.boots = true
              expect(yield* phase).toBe("Starting")
            }),
          { discard: true },
        )
        expect(yield* memory.read(id)).toMatchObject({ phase: "ready", failures: 0, retries: 0, retry_at: null })
        expect(reports.filter((report) => report.includes("MachineLifecycle.Failed"))).toHaveLength(4)
      }),
  )

  it.effect("an error in Ren ends a start as failed after 3 tries, and Retry starts the machine again", () =>
    Effect.gen(function* () {
      reports.length = 0
      const memory = yield* kind
      Object.assign(memory.switches, { boots: true, isBroken: true })
      const id = memory.add()
      const run = yield* memory.machines.access(id).pipe(Effect.forkChild)
      yield* TestClock.adjust(Duration.seconds(10))
      yield* Fiber.join(run)
      expect(yield* memory.machines.access(id)).toMatchObject({
        _tag: "Failed",
        reason: "Ren failed while it ran this step",
      })
      expect(reports.filter((report) => report.includes("MachineLifecycle.Failed"))).toHaveLength(1)
      memory.switches.isBroken = false
      yield* memory.machines.retry(id)
      expect(yield* memory.read(id)).toMatchObject({ phase: "ready" })
    }),
  )

  it.effect("a machine whose provider fails 3 times at its wake fails, and is reported", () =>
    Effect.gen(function* () {
      reports.length = 0
      const memory = yield* kind
      memory.switches.connects = false
      const id = memory.add({ phase: "resuming", binding: { number: 1 } })
      const run = yield* memory.machines.ensure(id).pipe(Effect.forkChild)
      yield* TestClock.adjust(Duration.seconds(10))
      yield* Fiber.join(run)
      expect(yield* memory.read(id)).toMatchObject({ phase: "failed", failures: 3 })
      expect(reports.filter((report) => report.includes("MachineLifecycle.Failed"))).toHaveLength(1)
    }),
  )

  it.effect(
    "an access that finds the machine gone while extending its keep-alive answers Starting, not its old url",
    () =>
      Effect.gen(function* () {
        const memory = yield* kind
        memory.switches.alive = false
        const now = yield* Clock.currentTimeMillis
        const id = memory.add({
          phase: "ready",
          binding: { number: 1 },
          url: "http://machine-1.test",
          keep_alive_until: new Date(now + Duration.toMillis(Duration.minutes(1))),
        })
        expect(yield* memory.machines.access(id)).toEqual({
          _tag: "Starting",
          phase: "replacing",
          since: new Date(now),
        })
      }),
  )

  it.effect("a start counts from the access that begins it, not from the clean-up that left the machine unmade", () =>
    Effect.gen(function* () {
      yield* TestClock.adjust("2 days")
      const memory = yield* kind
      const now = yield* Clock.currentTimeMillis
      const ago = (duration: Duration.Input) => new Date(now - Duration.toMillis(duration))
      const unused = memory.add({ phase_since: ago("1 day"), last_active_at: ago("25 hours") })
      expect(yield* memory.machines.access(unused)).toEqual({
        _tag: "Starting",
        phase: "creating",
        since: new Date(now),
      })
      const begun = memory.add({ phase_since: ago("1 minute"), last_active_at: ago("2 minutes") })
      expect(yield* memory.machines.access(begun)).toEqual({
        _tag: "Starting",
        phase: "creating",
        since: ago("1 minute"),
      })
    }),
  )

  it.effect("the Retry button starts a failed machine at once, and the timed retries count from 10 min again", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      const id = memory.add()
      yield* memory.machines.access(id)
      yield* TestClock.adjust(Duration.minutes(11))
      yield* memory.machines.access(id)
      expect(yield* memory.read(id)).toMatchObject({ phase: "failed", retries: 2 })
      yield* memory.machines.retry(id)
      expect(yield* memory.read(id)).toMatchObject({ phase: "failed", retries: 1 })
      yield* TestClock.adjust(Duration.minutes(11))
      expect((yield* memory.machines.access(id))._tag).toBe("Starting")
    }),
  )

  it.effect(
    "a machine whose brain gives no answer for 5 min while it runs is replaced; an answer in between starts the count again",
    () =>
      Effect.gen(function* () {
        reports.length = 0
        const memory = yield* kind
        memory.switches.boots = true
        const id = memory.add()
        yield* memory.machines.access(id)
        expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 1 })
        memory.switches.answers = false
        yield* memory.machines.check(id)
        yield* TestClock.adjust(Duration.minutes(4))
        yield* memory.machines.check(id)
        memory.switches.answers = true
        yield* memory.machines.check(id)
        memory.switches.answers = false
        yield* TestClock.adjust(Duration.minutes(1))
        yield* memory.machines.check(id)
        expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 1 })
        yield* TestClock.adjust(Duration.minutes(5))
        yield* memory.machines.check(id)
        expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 2 })
        expect(reports.filter((report) => report.includes("MachineLifecycle.Replaced"))).toHaveLength(1)
      }),
  )

  it.effect(
    "a running machine that does not answer is kept while its samples are fresh, and replaced once they stop, with the full resource named (B5.5)",
    () =>
      Effect.gen(function* () {
        reports.length = 0
        const memory = yield* kindWith({ canUpdateInPlace: true, canSample: true })
        memory.switches.boots = true
        const id = memory.add()
        yield* memory.machines.access(id)
        memory.switches.answers = false
        memory.switches.sample = Option.some({ at: yield* DateTime.now, memory: 0.4, disk: 0.99 })
        yield* memory.machines.check(id)
        const fresh = yield* memory.read(id)
        yield* TestClock.adjust(Duration.minutes(2))
        yield* memory.machines.check(id)
        expect([fresh.generation, fresh.phase]).toEqual([1, "ready"])
        expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 2 })
        expect(reports).toEqual([`MachineLifecycle.Replaced: Hand ${id}: its machine stopped with its disk full`])
      }),
  )

  it.effect("waiting for capacity is reported once, with the provider's reason", () =>
    Effect.gen(function* () {
      reports.length = 0
      const memory = yield* kind
      memory.switches.boots = true
      memory.switches.capacity = true
      const id = memory.add()
      const access = yield* memory.machines.access(id).pipe(Effect.forkChild)
      yield* TestClock.adjust(Duration.sum(capacityFor, Duration.seconds(1)))
      yield* Fiber.join(access)
      expect(yield* memory.read(id)).toMatchObject({ phase: "ready", failures: 0 })
      expect(reports.filter((report) => report.includes("no room"))).toHaveLength(1)
    }),
  )

  it.effect("the Retry button asks a full provider at once, and the wait it ended starts nothing more", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      memory.switches.boots = true
      memory.switches.capacity = true
      const id = memory.add()
      const waiting = yield* memory.machines.access(id).pipe(Effect.forkChild)
      yield* TestClock.adjust(Duration.seconds(1))
      expect(yield* memory.read(id)).toMatchObject({ phase: "capacity" })
      yield* memory.machines.retry(id)
      expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 1 })
      yield* TestClock.adjust(capacityFor)
      yield* Fiber.join(waiting)
      expect(memory.images).toHaveLength(2)
    }),
  )

  it.effect("a failed machine with no retry time stays failed until a person retries it", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      const id = memory.add({ phase: "failed", failure: "the template is broken" })
      expect(yield* memory.machines.access(id)).toEqual({
        _tag: "Failed",
        reason: "the template is broken",
        retryAt: null,
      })
      expect(memory.images).toHaveLength(0)
    }),
  )

  it.effect("a machine that an older server left waiting for capacity, with no time to try again, starts at once", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      memory.switches.boots = true
      const id = memory.add({ phase: "capacity" })
      yield* memory.machines.ensure(id)
      expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 1 })
    }),
  )

  it.effect(
    "a caller that asks again when the wait for capacity is over gets Starting, not the time that has passed",
    () =>
      Effect.gen(function* () {
        const memory = yield* kind
        memory.switches.boots = true
        const at = new Date(yield* Clock.currentTimeMillis)
        const id = memory.add({
          phase: "capacity",
          phase_since: at,
          retry_at: new Date(at.getTime() + Duration.toMillis(capacityFor)),
        })
        yield* TestClock.adjust(capacityFor)
        expect(yield* memory.machines.access(id)).toEqual({ _tag: "Starting", phase: "capacity", since: at })
        expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 1 })
      }),
  )

  it.effect(
    "a retry of a failed machine counts as its use and moves its run epoch, so the start of its chat runs again",
    () =>
      Effect.gen(function* () {
        const memory = yield* kind
        const retryAt = new Date(Duration.toMillis(Duration.hours(1)))
        const id = memory.add({ phase: "failed", failure: "the template is broken", retry_at: retryAt, run_epoch: 1 })
        memory.switches.boots = true
        yield* memory.machines.retry(id)
        expect(yield* memory.read(id)).toMatchObject({ phase: "ready", run_epoch: 3, last_active_at: new Date(0) })
      }),
  )

  it.effect("the wait for an unused machine counts from the access that starts it", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      const id = memory.add()
      memory.creating.held = { entered: yield* Deferred.make<void>(), release: yield* Deferred.make<void>() }
      yield* TestClock.adjust(Duration.hours(3))
      const at = new Date(yield* Clock.currentTimeMillis)
      yield* memory.machines.access(id).pipe(Effect.forkChild)
      yield* Deferred.await(memory.creating.held.entered)
      yield* TestClock.adjust(Duration.seconds(5))
      const waiting = yield* memory.machines.access(id)
      expect(waiting).toEqual({ _tag: "Starting", phase: "creating", since: at })
    }),
  )

  it.effect("a stopped machine answers Stopped to an access and makes nothing; a retry starts it again", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      memory.switches.boots = true
      const id = memory.add({ phase: "stopped", generation: 2 })
      expect(yield* memory.machines.access(id)).toEqual({ _tag: "Stopped" })
      expect(memory.images).toHaveLength(0)
      yield* memory.machines.retry(id)
      expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 2 })
      expect(memory.images).toHaveLength(1)
    }),
  )

  it.effect("a change made while a machine waits for capacity stays: the wait does not write its old phase back", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      memory.switches.boots = true
      memory.switches.capacity = true
      const id = memory.add()
      const access = yield* memory.machines.access(id).pipe(Effect.forkChild)
      yield* TestClock.adjust(Duration.seconds(1))
      expect(yield* memory.read(id)).toMatchObject({ phase: "capacity", generation: 1 })
      yield* memory.update({ id }, { phase: "failed", generation: 2 })
      yield* TestClock.adjust(Duration.sum(capacityFor, Duration.seconds(1)))
      yield* Fiber.join(access)
      expect(yield* memory.read(id)).toMatchObject({ phase: "failed", generation: 2 })
      expect(memory.images).toHaveLength(1)
    }),
  )

  it.effect(
    "a wait for a machine whose provider stays full ends after boot and wake time as Starting, so the caller tries again",
    () =>
      Effect.gen(function* () {
        const memory = yield* kind
        memory.switches.full = true
        const id = memory.add()
        const ready = yield* memory.machines.ready(id).pipe(Effect.flip, Effect.forkChild)
        yield* TestClock.adjust(Duration.minutes(10))
        expect(ready.pollUnsafe()).toBeDefined()
        expect((yield* Fiber.join(ready))._tag).toBe("MachineLifecycle.Starting")
      }),
  )
})

describe("MachineLifecycle keep-awake", () => {
  it.effect(
    "a turn that runs one 40-min command with no progress keeps its machine awake to the end, with a cron's access every 2 min",
    () =>
      Effect.gen(function* () {
        const memory = yield* kind
        memory.switches.boots = true
        const id = memory.add()
        yield* memory.machines.access(id)
        yield* memory.update({ id }, { last_progress_at: new Date(yield* Clock.currentTimeMillis) })
        const seen = yield* Effect.forEach(
          Array.from({ length: 80 }, (_, index) => index + 1),
          (pull) =>
            Effect.gen(function* () {
              yield* TestClock.adjust(Duration.seconds(30))
              const row = yield* memory.read(id)
              yield* memory.machines.keepAwake(row, { isBusy: true, hasBackground: true })
              const access = pull % 4 === 0 ? (yield* memory.machines.access(id))._tag : "Ready"
              const left =
                ((yield* memory.read(id)).keep_alive_until?.getTime() ?? 0) - (yield* Clock.currentTimeMillis)
              return access === "Ready" && left > 0
            }),
        )
        expect(seen.filter((awake) => !awake)).toHaveLength(0)
      }),
  )

  it.effect(
    "a background process keeps an idle machine awake up to 2 h after the last turn's progress, and no longer",
    () =>
      Effect.gen(function* () {
        const memory = yield* kind
        memory.switches.boots = true
        const id = memory.add()
        yield* memory.machines.access(id)
        const lastTurn = new Date(yield* Clock.currentTimeMillis)
        yield* memory.update({ id }, { last_progress_at: lastTurn })
        const awakeUntil = Effect.map(memory.read(id), (row) => row.keep_alive_until?.getTime() ?? 0)
        const keep = Effect.flatMap(memory.read(id), (row) =>
          memory.machines.keepAwake(row, { isBusy: false, hasBackground: true }),
        )
        yield* TestClock.adjust(Duration.minutes(60))
        yield* keep
        expect(yield* awakeUntil).toBe(lastTurn.getTime() + Duration.toMillis(Duration.minutes(90)))
        yield* TestClock.adjust(Duration.minutes(55))
        yield* keep
        expect(yield* awakeUntil).toBe(lastTurn.getTime() + Duration.toMillis(Duration.hours(2)))
        yield* TestClock.adjust(Duration.minutes(10))
        yield* keep
        expect(yield* awakeUntil).toBe(lastTurn.getTime() + Duration.toMillis(Duration.hours(2)))
      }),
  )
})

describe("MachineLifecycle updates", () => {
  const asleep = Effect.fnUntraced(function* () {
    const memory = yield* kind
    memory.switches.boots = true
    const id = memory.add()
    yield* memory.machines.access(id)
    yield* TestClock.adjust(Duration.minutes(11))
    return { memory, id }
  })

  it.effect(
    "an access during an update in place answers Starting, never the old url, and the machine is ready once, on its generation, when the update ends",
    () =>
      Effect.gen(function* () {
        const found = yield* asleep()
        found.memory.switches.changeAtWake = "update"
        const held = { entered: yield* Deferred.make<void>(), release: yield* Deferred.make<void>() }
        found.memory.switches.held = Option.some(held)
        const first = yield* found.memory.machines.access(found.id).pipe(Effect.forkChild)
        yield* Deferred.await(held.entered)
        const during = yield* found.memory.machines.access(found.id)
        const phase = (yield* found.memory.read(found.id)).phase
        yield* Deferred.succeed(held.release, undefined)
        yield* Fiber.join(first)
        const after = yield* found.memory.machines.access(found.id)
        expect([during._tag, phase, after._tag, found.memory.updated]).toEqual([
          "Starting",
          "updating",
          "Ready",
          [found.id],
        ])
        expect(yield* found.memory.read(found.id)).toMatchObject({ phase: "ready", generation: 1 })
      }),
  )

  it.effect("a host list that changes during an update in place reaches the machine before it is ready", () =>
    Effect.gen(function* () {
      const found = yield* asleep()
      const held = { entered: yield* Deferred.make<void>(), release: yield* Deferred.make<void>() }
      Object.assign(found.memory.switches, { changeAtWake: "update", held: Option.some(held) })
      const first = yield* found.memory.machines.access(found.id).pipe(Effect.forkChild)
      yield* Deferred.await(held.entered)
      const hosts = Option.some(["latest.example.com"])
      found.memory.switches.wanted = { ...found.memory.switches.wanted, hosts }
      yield* Deferred.succeed(held.release, undefined)
      yield* Fiber.join(first)
      expect(found.memory.networks.at(-1)).toEqual(hosts)
      expect(yield* found.memory.read(found.id)).toMatchObject({
        phase: "ready",
        network_hosts: ["latest.example.com"],
      })
    }),
  )

  for (const kindOf of ["hand", "brain"] as const) {
    const failing = Effect.gen(function* () {
      const memory = yield* kindWith({ canUpdateInPlace: true, kind: kindOf })
      memory.switches.boots = true
      const id = memory.add()
      yield* memory.machines.access(id)
      yield* TestClock.adjust(Duration.minutes(11))
      memory.switches.changeAtWake = "update"
      memory.switches.updates = false
      const tries = () => memory.leases.filter((seconds) => seconds > 600).length
      return { memory, id, tries }
    })

    it.effect(
      `a ${kindOf} whose update fails 3 times goes on with its old code and files, and waits longer each time`,
      () =>
        Effect.gen(function* () {
          const { memory, id, tries } = yield* failing
          const wakeAfter = (minutes: number) =>
            TestClock.adjust(Duration.minutes(minutes)).pipe(
              Effect.andThen(memory.machines.access(id)),
              Effect.andThen(memory.read(id)),
              Effect.map((row) => [row.phase, row.generation, tries()]),
            )
          expect(yield* wakeAfter(0)).toEqual(["ready", 1, 3])
          yield* memory.update({ id }, { keep_alive_until: null })
          expect(yield* wakeAfter(9)).toEqual(["ready", 1, 3])
          expect(yield* wakeAfter(11)).toEqual(["ready", 1, 6])
          expect(yield* wakeAfter(20)).toEqual(["ready", 1, 6])
          memory.switches.updates = true
          expect(yield* wakeAfter(11)).toEqual(["ready", 1, 7])
          expect([memory.updated, memory.destroyed]).toEqual([[id], []])
        }),
    )

    it.effect(`a ${kindOf} that does not answer after its failed update is replaced`, () =>
      Effect.gen(function* () {
        const { memory, id } = yield* failing
        memory.switches.wakes = false
        yield* memory.machines.access(id)
        expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 2 })
        expect(memory.destroyed).toEqual([1])
      }),
    )
  }

  it.effect("a brain keeps its machine and its files when its provider fails three times during an update", () =>
    Effect.gen(function* () {
      const memory = yield* kindWith({ canUpdateInPlace: true, kind: "brain" })
      memory.switches.boots = true
      const id = memory.add()
      yield* memory.machines.access(id)
      yield* TestClock.adjust(Duration.minutes(11))
      memory.switches.changeAtWake = "update"
      memory.switches.isBusyProvider = true
      const run = yield* memory.machines.access(id).pipe(Effect.forkChild)
      yield* TestClock.adjust(Duration.seconds(1)).pipe(
        Effect.repeat({ until: () => Boolean(run.pollUnsafe()), times: 60 }),
      )
      yield* Fiber.join(run)
      expect(yield* memory.read(id)).toMatchObject({ phase: "failed", generation: 1, binding: { number: 1 } })
      expect(memory.log).toEqual([])
      memory.switches.isBusyProvider = false
      yield* TestClock.adjust(Duration.minutes(11))
      yield* memory.machines.access(id)
      expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 1 })
    }),
  )

  it.effect("a machine that cannot update in place is replaced at its wake", () =>
    Effect.gen(function* () {
      const found = yield* asleep()
      found.memory.switches.changeAtWake = "replace"
      yield* found.memory.machines.access(found.id)
      found.memory.switches.changeAtWake = "current"
      expect(yield* found.memory.read(found.id)).toMatchObject({ generation: 2 })
    }),
  )

  const templateImage = (
    name: string,
    packages: ReadonlyArray<string>,
    machineTemplateId = templateId,
    system = "ren-brain:a1b2",
  ) => ({
    config: {},
    image: Option.some({ name, template: { machineTemplateId, config: { packages }, system } }),
    hosts: Option.some(["api.example.com"]),
  })

  it.effect(
    "a template that only adds a package reaches an asleep machine in place at its wake, also a change made while it was created",
    () =>
      Effect.gen(function* () {
        const memory = yield* kind
        memory.switches.boots = true
        memory.switches.wanted = templateImage("image-a", ["ffmpeg"])
        const id = memory.add()
        yield* memory.machines.access(id)
        memory.switches.wanted = templateImage("image-b", ["ffmpeg", "requests"])
        yield* TestClock.adjust(Duration.minutes(11))
        yield* memory.machines.access(id)
        expect(memory.images).toEqual([Option.some("image-a")])
        expect(memory.steps).toEqual([["install requests"]])
        expect(memory.networks.at(-1)).toEqual(Option.some(["api.example.com"]))
        expect(yield* memory.read(id)).toMatchObject({
          phase: "ready",
          generation: 1,
          image: "image-b",
          image_template: {
            machineTemplateId: templateId,
            config: { packages: ["ffmpeg", "requests"] },
            system: "ren-brain:a1b2",
          },
        })
      }),
  )

  it.effect("a new system image replaces an asleep machine at its wake, and the same one keeps it", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      memory.switches.boots = true
      memory.switches.system = "ren-brain:a1b2"
      const id = memory.add()
      yield* memory.machines.access(id)
      const wakeOn = (system: string) =>
        Effect.gen(function* () {
          memory.switches.system = system
          yield* TestClock.adjust(Duration.minutes(11))
          yield* memory.machines.access(id)
          return (yield* memory.read(id)).generation
        })
      expect(yield* wakeOn("ren-brain:a1b2")).toBe(1)
      expect(yield* wakeOn("ren-brain:c3d4")).toBe(2)
      expect((yield* memory.read(id)).image).toBe("ren-brain:c3d4")
    }),
  )

  it.effect(
    "a template built again on a new system image replaces an asleep machine at its wake, with no steps in place",
    () =>
      Effect.gen(function* () {
        const memory = yield* kind
        memory.switches.boots = true
        memory.switches.wanted = templateImage("image-a", ["ffmpeg"])
        const id = memory.add()
        yield* memory.machines.access(id)
        memory.switches.wanted = templateImage("image-a2", ["ffmpeg"], templateId, "ren-brain:c3d4")
        yield* TestClock.adjust(Duration.minutes(11))
        yield* memory.machines.access(id)
        expect(yield* memory.read(id)).toMatchObject({ generation: 2, image: "image-a2" })
        expect(memory.steps).toEqual([])
      }),
  )

  it.effect("a removed package, another template or no template replaces the machine at its wake", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      memory.switches.boots = true
      memory.switches.wanted = templateImage("image-a", ["ffmpeg", "requests"])
      const id = memory.add()
      yield* memory.machines.access(id)
      const wakeWith = (wanted: MachineLifecycle.DesiredSetup) =>
        Effect.gen(function* () {
          memory.switches.wanted = wanted
          yield* TestClock.adjust(Duration.minutes(11))
          yield* memory.machines.access(id)
          return (yield* memory.read(id)).generation
        })
      expect(yield* wakeWith(templateImage("image-b", ["ffmpeg"]))).toBe(2)
      expect(yield* wakeWith(templateImage("image-c", ["ffmpeg", "git"], MachineTemplate.ID.create()))).toBe(3)
      expect(yield* wakeWith({ config: {}, image: Option.none(), hosts: Option.none() })).toBe(4)
      expect(memory.images).toEqual([
        Option.some("image-a"),
        Option.some("image-b"),
        Option.some("image-c"),
        Option.none(),
      ])
      expect(memory.steps).toEqual([])
    }),
  )

  it.effect(
    "an awake machine gets its applied template's changed host list at once, never a newer template's, and the provider hears nothing when it did not change",
    () =>
      Effect.gen(function* () {
        const memory = yield* kind
        memory.switches.boots = true
        memory.switches.wanted = { config: {}, image: Option.none(), hosts: Option.some(["api.example.com"]) }
        memory.switches.applied = memory.switches.wanted.hosts
        const id = memory.add()
        yield* memory.machines.access(id)
        yield* memory.machines.refreshNetwork(id)
        memory.switches.wanted = { config: {}, image: Option.none(), hosts: Option.some(["pending.example.com"]) }
        yield* memory.machines.refreshNetwork(id)
        memory.switches.applied = Option.some(["api.example.com", "github.com"])
        yield* memory.machines.refreshNetwork(id)
        yield* memory.machines.refreshNetwork(id)
        expect(memory.networks).toEqual([
          Option.some(["api.example.com"]),
          Option.some(["api.example.com", "github.com"]),
        ])
        expect((yield* memory.read(id)).network_hosts).toEqual(["api.example.com", "github.com"])
      }),
  )

  it.effect(
    "a kind that cannot update in place is replaced at its wake for a package its template adds, with no failed update",
    () =>
      Effect.gen(function* () {
        const memory = yield* kindWith({ canUpdateInPlace: false })
        memory.switches.boots = true
        memory.switches.wanted = templateImage("image-a", ["ffmpeg"])
        const id = memory.add()
        yield* memory.machines.access(id)
        memory.switches.wanted = templateImage("image-b", ["ffmpeg", "requests"])
        yield* TestClock.adjust(Duration.minutes(11))
        yield* memory.machines.access(id)
        expect(yield* memory.read(id)).toMatchObject({ generation: 2, image: "image-b", failures: 0 })
      }),
  )
})

describe("MachineLifecycle losses", () => {
  const unused = Effect.gen(function* () {
    const memory = yield* kindWith({ canUpdateInPlace: true, isNeeded: false })
    memory.switches.boots = true
    const id = memory.add()
    yield* memory.machines.access(id)
    return { memory, id }
  })

  it.effect("a machine that is gone and that no work waits for leaves nothing behind, and gets no next one", () =>
    Effect.gen(function* () {
      const { memory, id } = yield* unused
      memory.left.push(1)
      yield* memory.machines.gone({ id, generation: 1 })
      yield* memory.machines.gone({ id, generation: 1 })
      expect(memory.log).toEqual(["destroy 1"])
      expect(memory.images).toHaveLength(1)
      expect(yield* memory.read(id)).toMatchObject({ phase: "creating", generation: 2, binding: null })
    }),
  )

  it.effect("a replace that a crash left half done ends, and makes no machine that nobody needs", () =>
    Effect.gen(function* () {
      const { memory, id } = yield* unused
      yield* memory.update({ id }, { phase: "replacing" })
      yield* memory.machines.recover(id)
      expect(memory.log).toEqual(["destroy 1"])
      expect(memory.images).toHaveLength(1)
      expect(yield* memory.read(id)).toMatchObject({ phase: "creating", generation: 2 })
    }),
  )
})

describe("MachineLifecycle of a machine that its provider paused", () => {
  const awake = Effect.gen(function* () {
    const memory = yield* kindWith({ canUpdateInPlace: true, kind: "brain" })
    memory.switches.boots = true
    const id = memory.add()
    yield* memory.machines.access(id)
    yield* TestClock.adjust(Duration.minutes(6))
    return { memory, id }
  })
  const isSame = Effect.fnUntraced(function* (found: Effect.Success<typeof awake>) {
    expect(yield* found.memory.read(found.id)).toMatchObject({ phase: "ready", generation: 1, binding: { number: 1 } })
    expect([found.memory.images.length, found.memory.destroyed]).toEqual([1, []])
    expect(found.memory.switches.isPaused).toBe(false)
  })

  it.effect("an access wakes it, and gives no address before", () =>
    Effect.gen(function* () {
      const found = yield* awake
      found.memory.switches.isPaused = true
      expect(yield* found.memory.machines.access(found.id)).toMatchObject({ _tag: "Starting", phase: "resuming" })
      yield* isSame(found)
      expect(yield* found.memory.machines.access(found.id)).toMatchObject({ _tag: "Ready" })
    }),
  )

  it.effect("one that pauses in each of its updates fails after 3 tries, and keeps its files", () =>
    Effect.gen(function* () {
      const found = yield* awake
      Object.assign(found.memory.switches, { changeAtWake: "update", pausesOnUpdate: true })
      yield* TestClock.adjust(Duration.minutes(5))
      const run = yield* found.memory.machines.ensure(found.id).pipe(Effect.forkChild)
      yield* TestClock.adjust(Duration.seconds(2)).pipe(
        Effect.repeat({ until: () => Boolean(run.pollUnsafe()), times: 15 }),
      )
      expect(yield* found.memory.read(found.id)).toMatchObject({
        phase: "failed",
        failures: 3,
        generation: 1,
        binding: { number: 1 },
      })
      expect(found.memory.destroyed).toEqual([])
    }),
  )

  it.effect("an access waits at most the probe time to learn whether the machine is paused", () =>
    Effect.gen(function* () {
      const found = yield* awake
      const asked = yield* Deferred.make<void>()
      found.memory.switches.hasLeases = false
      found.memory.switches.onStatus = Deferred.succeed(asked, undefined).pipe(Effect.andThen(Effect.never))
      const access = yield* found.memory.machines.access(found.id).pipe(Effect.forkChild)
      yield* Deferred.await(asked)
      yield* TestClock.adjust(MachineLifecycle.timing.probeTimeout)
      expect(access.pollUnsafe()).toBeDefined()
      yield* isSame(found)
    }),
  )

  it.effect("an access does not give a machine that a shutdown destroyed while the provider answered", () =>
    Effect.gen(function* () {
      const found = yield* awake
      found.memory.switches.hasLeases = false
      found.memory.switches.onStatus = found.memory.machines.stop(found.id, "shutdown").pipe(Effect.orDie)
      expect(yield* found.memory.machines.access(found.id)).toEqual({ _tag: "Stopped" })
    }),
  )

  it.effect("a turn that must keep it awake wakes it", () =>
    Effect.gen(function* () {
      const found = yield* awake
      found.memory.switches.isPaused = true
      const at = new Date(yield* Clock.currentTimeMillis)
      yield* found.memory.update({ id: found.id }, { last_progress_at: at })
      yield* found.memory.machines.keepAwake(yield* found.memory.read(found.id), { isBusy: true, hasBackground: false })
      yield* isSame(found)
    }),
  )

  it.effect("a pause that its provider named wakes it, although the provider then gives no status", () =>
    Effect.gen(function* () {
      const found = yield* awake
      Object.assign(found.memory.switches, { isPaused: true, saysPaused: true, hasStatus: false })
      expect(yield* found.memory.machines.access(found.id)).toMatchObject({ _tag: "Starting", phase: "resuming" })
      yield* isSame(found)
      found.memory.switches.isPaused = true
      const at = new Date(yield* Clock.currentTimeMillis)
      yield* found.memory.update({ id: found.id }, { last_progress_at: at })
      yield* found.memory.machines.keepAwake(yield* found.memory.read(found.id), { isBusy: true, hasBackground: false })
      yield* isSame(found)
    }),
  )

  for (const phase of ["booting", "waking"] as const)
    it.effect(`one that paused right after it answered in ${phase} is not ready then`, () =>
      Effect.gen(function* () {
        const found = yield* awake
        yield* found.memory.update({ id: found.id }, { phase })
        Object.assign(found.memory.switches, { saysPaused: true, hasStatus: false })
        found.memory.switches.onAnswer = Effect.sync(() => (found.memory.switches.isPaused = true))
        const run = yield* found.memory.machines.ensure(found.id).pipe(Effect.forkChild)
        yield* TestClock.adjust(Duration.seconds(30))
        yield* Fiber.join(run)
        if (phase === "waking") return yield* isSame(found)
        expect(yield* found.memory.read(found.id)).toMatchObject({ phase: "ready", generation: 2 })
        expect(found.memory.destroyed).toHaveLength(1)
      }),
    )

  it.effect("a wake whose lease its provider did not renew keeps the lease that it has", () =>
    Effect.gen(function* () {
      const found = yield* awake
      const until = new Date((yield* Clock.currentTimeMillis) + 120_000)
      yield* found.memory.update({ id: found.id }, { phase: "waking", keep_alive_until: until })
      found.memory.switches.hasLeases = false
      yield* found.memory.machines.ensure(found.id)
      const row = yield* found.memory.read(found.id)
      expect([row.phase, row.keep_alive_until?.getTime()]).toEqual(["ready", until.getTime()])
    }),
  )

  it.effect(
    "one that ends after each start fails with its reason, and only a person starts it again, with its files",
    () =>
      Effect.gen(function* () {
        const found = yield* awake
        Object.assign(found.memory.switches, { isPaused: true, ends: true })
        const run = yield* found.memory.machines.access(found.id).pipe(Effect.forkChild)
        yield* TestClock.adjust(Duration.seconds(10)).pipe(Effect.repeat({ times: 3 }))
        yield* Fiber.join(run)
        const failed = {
          _tag: "Failed",
          retryAt: null,
          reason:
            "The container ended with exit code 1. Its files are still there, so Ren does not replace it. Shut down the space to get a new machine without these files.",
        } as const
        expect(yield* found.memory.machines.access(found.id)).toEqual(failed)
        yield* TestClock.adjust(Duration.days(1))
        yield* found.memory.machines.recover(found.id)
        expect(yield* found.memory.machines.access(found.id)).toEqual(failed)
        expect([found.memory.images.length, found.memory.destroyed]).toEqual([1, []])
        found.memory.switches.ends = false
        yield* found.memory.machines.retry(found.id)
        yield* isSame(found)
      }),
  )

  it.effect("one that ended with its computer is tried again by itself while its provider does not start it", () =>
    Effect.gen(function* () {
      const found = yield* awake
      Object.assign(found.memory.switches, { isPaused: true, ends: true, connects: false })
      const run = yield* found.memory.machines.access(found.id).pipe(Effect.forkChild)
      yield* TestClock.adjust(Duration.seconds(10)).pipe(Effect.repeat({ times: 3 }))
      yield* Fiber.join(run)
      const row = yield* found.memory.read(found.id)
      expect([row.phase, row.failure, Boolean(row.retry_at)]).toEqual(["failed", "the provider answered 500", true])
      Object.assign(found.memory.switches, { ends: false, connects: true })
      yield* TestClock.adjust(Duration.minutes(11))
      yield* found.memory.machines.access(found.id)
      yield* isSame(found)
    }),
  )

  it.effect("a new host list reaches it at its wake", () =>
    Effect.gen(function* () {
      const found = yield* awake
      const hosts = Option.some(["example.com"])
      Object.assign(found.memory.switches, {
        isPaused: true,
        applied: hosts,
        wanted: { config: {}, image: Option.none(), hosts },
      })
      yield* found.memory.machines.refreshNetwork(found.id)
      yield* found.memory.machines.access(found.id)
      yield* isSame(found)
      expect((yield* found.memory.read(found.id)).network_hosts).toEqual(["example.com"])
    }),
  )

  it.effect("an update during which it paused goes on after a resume", () =>
    Effect.gen(function* () {
      const found = yield* awake
      yield* TestClock.adjust(Duration.minutes(11))
      const held = { entered: yield* Deferred.make<void>(), release: yield* Deferred.make<void>() }
      Object.assign(found.memory.switches, { changeAtWake: "update", held: Option.some(held) })
      const waking = yield* found.memory.machines.access(found.id).pipe(Effect.forkChild)
      yield* Deferred.await(held.entered)
      found.memory.switches.isPaused = true
      yield* Deferred.succeed(held.release, undefined)
      yield* TestClock.adjust(Duration.seconds(30))
      yield* Fiber.join(waking)
      yield* isSame(found)
      expect(found.memory.updated).toEqual([found.id])
    }),
  )

  it.effect("a wake that Ren began and lost in a crash resumes it again", () =>
    Effect.gen(function* () {
      const found = yield* awake
      yield* found.memory.update({ id: found.id }, { phase: "waking" })
      found.memory.switches.isPaused = true
      yield* found.memory.machines.ensure(found.id)
      yield* isSame(found)
    }),
  )

  it.effect("a machine that pauses at each update is not resumed for ever", () =>
    Effect.gen(function* () {
      const found = yield* awake
      yield* TestClock.adjust(Duration.minutes(11))
      const tries = { count: 0 }
      found.memory.switches.changeAtWake = "update"
      found.memory.switches.onUpdate = Effect.suspend(() => {
        tries.count++
        found.memory.switches.isPaused = tries.count < 20
        return Effect.void
      })
      const waking = yield* found.memory.machines.access(found.id).pipe(Effect.forkChild)
      yield* TestClock.adjust(Duration.minutes(2))
      yield* Fiber.join(waking)
      expect(yield* found.memory.read(found.id)).toMatchObject({ generation: 1, binding: { number: 1 } })
      expect(tries.count).toBeLessThanOrEqual(3)
      expect(found.memory.destroyed).toEqual([])
    }),
  )

  for (const entry of ["access", "gone", "keepAwake", "check", "samples"] as const)
    it.effect(`${entry}: a machine that nobody needs any more gets no next one, although Ren just asked for it`, () =>
      Effect.gen(function* () {
        const memory = yield* kindWith({ canUpdateInPlace: true, canSample: true, kind: "brain" })
        memory.switches.boots = true
        const id = memory.add()
        yield* memory.machines.access(id)
        yield* TestClock.adjust(Duration.minutes(6))
        yield* memory.update({ id }, { last_progress_at: new Date(yield* Clock.currentTimeMillis) })
        const row = yield* memory.read(id)
        const archive = memory.machines.destroyIdle(row)
        const pause = Effect.sync(() => {
          memory.switches.isPaused = true
          memory.between.work = archive
        })
        memory.switches.answers = false
        if (entry === "samples") memory.switches.onSample = pause
        else yield* pause
        if (entry === "gone") memory.switches.alive = false
        const calls = {
          access: memory.machines.access(id),
          gone: memory.machines.access(id),
          keepAwake: memory.machines.keepAwake(row, { isBusy: true, hasBackground: false }),
          check: memory.machines.check(id),
          samples: memory.machines.check(id),
        }
        yield* calls[entry]
        expect(memory.between.work).toBeUndefined()
        expect(yield* memory.read(id)).toMatchObject({ phase: "creating", generation: 2, binding: null })
        expect(memory.images).toHaveLength(1)
      }),
    )

  for (const moment of ["read", "run"] as const)
    it.effect(
      `a machine released after its pause was found gets no next one until new work: before the ${moment}`,
      () =>
        Effect.gen(function* () {
          const memory = yield* kindWith({ canUpdateInPlace: true, kind: "brain" })
          memory.switches.boots = true
          const id = memory.add()
          yield* memory.machines.access(id)
          const row = yield* memory.read(id)
          memory.switches.isPaused = true
          memory.switches.answers = false
          memory.between[moment] = Effect.suspend(() => memory.machines.destroyIdle({ ...row, generation: 1 }))
          yield* memory.machines.check(id)
          expect(memory.between[moment]).toBeUndefined()
          expect(yield* memory.read(id)).toMatchObject({ phase: "creating", generation: 2, binding: null })
          expect(memory.images).toHaveLength(1)
          memory.switches.isPaused = false
          yield* memory.machines.access(id)
          expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 2, binding: { number: 2 } })
        }),
    )

  it.effect("a silent machine is kept while its provider cannot say whether it exists", () =>
    Effect.gen(function* () {
      const found = yield* awake
      yield* found.memory.update({ id: found.id }, { phase: "waking" })
      Object.assign(found.memory.switches, { wakes: false, hasStatus: false })
      const run = yield* found.memory.machines.ensure(found.id).pipe(Effect.forkChild)
      yield* TestClock.adjust(Duration.seconds(30))
      yield* Fiber.join(run)
      expect(yield* found.memory.read(found.id)).toMatchObject({
        phase: "failed",
        generation: 1,
        binding: { number: 1 },
      })
      expect(found.memory.destroyed).toEqual([])
    }),
  )
})

describe("MachineLifecycle of a machine that does not answer", () => {
  // oxlint-disable-next-line ren/no-comments -- Its samples stopped, so only a newer answer, or its provider, can say that it still works.
  const silent = Effect.gen(function* () {
    reports.length = 0
    const memory = yield* kindWith({ canUpdateInPlace: true, canSample: true, kind: "brain" })
    memory.switches.boots = true
    const id = memory.add()
    yield* memory.machines.access(id)
    memory.switches.sample = Option.some({ at: yield* DateTime.now, memory: 0.4, disk: 0.4 })
    yield* TestClock.adjust(Duration.minutes(2))
    memory.switches.answers = false
    return { memory, id }
  })
  const isKept = Effect.fnUntraced(function* (found: Effect.Success<typeof silent>) {
    expect(yield* found.memory.read(found.id)).toMatchObject({ phase: "ready", generation: 1, binding: { number: 1 } })
    expect([found.memory.images.length, found.memory.destroyed, reports]).toEqual([1, [], []])
  })
  // oxlint-disable-next-line ren/no-comments -- A check that waits for its samples until `release`.
  const heldCheck = Effect.fnUntraced(function* (found: Effect.Success<typeof silent>) {
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    found.memory.switches.onSample = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
    const check = yield* found.memory.machines.check(found.id).pipe(Effect.forkChild)
    yield* Deferred.await(entered)
    found.memory.switches.onSample = Effect.void
    return Deferred.succeed(release, undefined).pipe(Effect.andThen(Fiber.join(check)))
  })

  it.effect("it is kept when its provider pauses it during the check and then cannot say so", () =>
    Effect.gen(function* () {
      const found = yield* silent
      found.memory.switches.onSample = Effect.sync(() =>
        Object.assign(found.memory.switches, { isPaused: true, hasStatus: false }),
      )
      yield* found.memory.machines.check(found.id)
      yield* isKept(found)
      found.memory.switches.hasStatus = true
      yield* found.memory.machines.check(found.id)
      yield* isKept(found)
      expect(found.memory.switches.isPaused).toBe(false)
    }),
  )

  it.effect("it is kept when it answered another check while this one waited for its samples", () =>
    Effect.gen(function* () {
      const found = yield* silent
      const release = yield* heldCheck(found)
      found.memory.switches.answers = true
      yield* found.memory.machines.check(found.id)
      found.memory.switches.answers = false
      yield* release
      yield* isKept(found)
      expect(yield* found.memory.read(found.id)).toMatchObject({ unanswered_since: null })
    }),
  )

  it.effect("a late sample of the time before a wake leaves no mark on the machine that woke", () =>
    Effect.gen(function* () {
      const found = yield* silent
      const release = yield* heldCheck(found)
      found.memory.switches.isPaused = true
      yield* found.memory.machines.check(found.id)
      expect(yield* found.memory.read(found.id)).toMatchObject({ phase: "ready", unanswered_since: null })
      yield* release
      yield* isKept(found)
      expect(yield* found.memory.read(found.id)).toMatchObject({ unanswered_since: null })
    }),
  )

  it.effect("one lost answer does not replace it, although its samples are late", () =>
    Effect.gen(function* () {
      const found = yield* silent
      found.memory.switches.onSample = Effect.sync(() => Object.assign(found.memory.switches, { answers: true }))
      yield* found.memory.machines.check(found.id)
      yield* isKept(found)
    }),
  )

  it.effect("two lost answers 6 min apart do not count as 5 min of silence", () =>
    Effect.gen(function* () {
      const found = yield* silent
      const lose = Effect.gen(function* () {
        found.memory.switches.answers = false
        found.memory.switches.sample = Option.some({ at: yield* DateTime.now, memory: 0.4, disk: 0.4 })
        yield* found.memory.machines.check(found.id)
      })
      yield* lose
      yield* TestClock.adjust(Duration.minutes(6))
      found.memory.switches.onStatus = Effect.sync(() => Object.assign(found.memory.switches, { answers: true }))
      yield* lose
      yield* isKept(found)
      expect(yield* found.memory.read(found.id)).toMatchObject({ unanswered_since: null })
    }),
  )
})

describe("MachineLifecycle stops", () => {
  const brain = kindWith({ canUpdateInPlace: true, kind: "brain" })

  it.effect("an awake machine saves before Ren destroys it, and stays stopped until new work", () =>
    Effect.gen(function* () {
      const memory = yield* brain
      memory.switches.boots = true
      const id = memory.add()
      yield* memory.machines.access(id)
      expect(yield* memory.machines.stop(id, "shutdown")).toEqual(["http://machine-1.test saved late"])
      expect(memory.log).toEqual(["shutdown http://machine-1.test", "destroy 1"])
      expect(yield* memory.read(id)).toMatchObject({ phase: "stopped", generation: 2, binding: null, stopping: null })
      expect(yield* memory.machines.access(id)).toEqual({ _tag: "Stopped" })
      expect(yield* memory.machines.stop(id, "shutdown")).toEqual([])
    }),
  )

  it.effect("a stop ends although its provider never says that it destroyed the machine, and tells so", () =>
    Effect.gen(function* () {
      const memory = yield* brain
      memory.switches.boots = true
      const id = memory.add()
      yield* memory.machines.access(id)
      const asked = yield* Deferred.make<void>()
      memory.switches.onDestroy = Deferred.succeed(asked, undefined).pipe(Effect.andThen(Effect.never))
      const stopping = yield* memory.machines.stop(id, "shutdown").pipe(Effect.forkChild)
      yield* Deferred.await(asked)
      yield* TestClock.adjust(Duration.minutes(2))
      expect(stopping.pollUnsafe()).toBeDefined()
      expect(yield* Fiber.join(stopping)).toContainEqual(expect.stringContaining("was not destroyed"))
      expect(yield* memory.read(id)).toMatchObject({ phase: "stopped", generation: 2, binding: null })
    }),
  )

  it.effect("a machine that sleeps gets no call at its stop", () =>
    Effect.gen(function* () {
      const memory = yield* brain
      memory.switches.boots = true
      const id = memory.add()
      yield* memory.machines.access(id)
      yield* TestClock.adjust(Duration.minutes(11))
      expect(yield* memory.machines.stop(id, "shutdown")).toEqual([])
      expect(memory.log).toEqual(["destroy 1"])
    }),
  )

  for (const entry of ["run", "ensure", "access"] as const)
    it.effect(`${entry} read a sleeping machine, and does not start it again after a stop that ended meanwhile`, () =>
      Effect.gen(function* () {
        const memory = yield* brain
        memory.switches.boots = true
        const id = memory.add()
        yield* memory.machines.access(id)
        yield* TestClock.adjust(Duration.minutes(11))
        const row = yield* memory.read(id)
        memory.between.work = memory.machines.stop(id, "shutdown").pipe(Effect.orDie)
        yield* entry === "run" ? memory.machines.run(id, row.run_epoch) : memory.machines[entry](id)
        expect(memory.between.work).toBeUndefined()
        expect(yield* memory.read(id)).toMatchObject({ phase: "stopped", generation: 2, binding: null })
        expect(memory.images).toHaveLength(1)
        yield* memory.machines.retry(id)
        expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 2 })
      }),
    )

  for (const by of ["caller", "run"] as const)
    it.effect(`a machine that runs and cannot save its work does not move, asked by the ${by}, and moves later`, () =>
      Effect.gen(function* () {
        const memory = yield* brain
        memory.switches.boots = true
        const id = memory.add()
        yield* memory.machines.access(id)
        if (by === "run")
          yield* memory.update({ id }, { stopping: "move", stopping_since: new Date(yield* Clock.currentTimeMillis) })
        const stopping = yield* (
          by === "run" ? memory.machines.ensure(id) : Effect.flip(memory.machines.stop(id, "move"))
        ).pipe(Effect.forkChild)
        yield* TestClock.adjust(Duration.minutes(9))
        expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 1, stopping: "move" })
        yield* TestClock.adjust(Duration.minutes(2))
        yield* Fiber.join(stopping)
        expect(memory.log).not.toContain("destroy 1")
        expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 1, stopping: null })
        memory.switches.isSaved = true
        expect(yield* memory.machines.stop(id, "move")).toEqual([])
        expect(memory.log.at(-1)).toBe("destroy 1")
      }),
    )

  it.effect("a move leaves a machine at once that did not save and that its provider does not have any more", () =>
    Effect.gen(function* () {
      const memory = yield* brain
      memory.switches.boots = true
      const id = memory.add()
      yield* memory.machines.access(id)
      memory.switches.isGone = true
      expect(yield* memory.machines.stop(id, "move")).toEqual(["http://machine-1.test saved late"])
      expect(yield* memory.read(id)).toMatchObject({ phase: "stopped", generation: 2, binding: null })
    }),
  )

  it.effect("a stop that Ren began and lost in a crash ends in the next run", () =>
    Effect.gen(function* () {
      const memory = yield* brain
      memory.switches.boots = true
      memory.switches.isSaved = true
      const id = memory.add()
      yield* memory.machines.access(id)
      yield* memory.update({ id }, { stopping: "move", stopping_since: new Date(yield* Clock.currentTimeMillis) })
      yield* memory.machines.ensure(id)
      expect(memory.log).toEqual(["move http://machine-1.test", "destroy 1"])
      expect(yield* memory.read(id)).toMatchObject({ phase: "stopped", generation: 2 })
    }),
  )

  it.effect("a shutdown ends the wait for capacity, so a later start does not wait for the rest of it", () =>
    Effect.gen(function* () {
      const memory = yield* brain
      Object.assign(memory.switches, { boots: true, full: true })
      const id = memory.add()
      const waiting = yield* memory.machines.ensure(id).pipe(Effect.forkChild)
      yield* TestClock.adjust(Duration.seconds(1))
      expect(yield* memory.read(id)).toMatchObject({ phase: "capacity" })
      yield* memory.machines.stop(id, "shutdown")
      memory.switches.full = false
      yield* memory.machines.retry(id)
      expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 2 })
      yield* Fiber.interrupt(waiting)
    }),
  )

  for (const phase of ["creating", "updating"] as const)
    it.effect(`a machine that nothing uses any more and that is destroyed while it is ${phase} gets no next one`, () =>
      Effect.gen(function* () {
        const memory = yield* brain
        memory.switches.boots = true
        const id = memory.add()
        const held = { entered: yield* Deferred.make<void>(), release: yield* Deferred.make<void>() }
        if (phase === "creating") memory.creating.held = held
        else {
          yield* memory.machines.ensure(id)
          yield* TestClock.adjust(Duration.minutes(11))
          Object.assign(memory.switches, { changeAtWake: "update", held: Option.some(held) })
        }
        const run = yield* memory.machines.ensure(id).pipe(Effect.forkChild)
        yield* Deferred.await(held.entered)
        const row = yield* memory.read(id)
        expect(row.phase).toBe(phase)
        yield* memory.machines.destroyIdle(row)
        yield* Deferred.succeed(held.release, undefined)
        yield* Fiber.join(run)
        expect(yield* memory.read(id)).toMatchObject({ phase: "creating", generation: 2, binding: null })
        expect(memory.destroyed).toEqual([1])
      }),
    )

  it.effect("a brain on old code saves its work before its wake replaces it", () =>
    Effect.gen(function* () {
      const memory = yield* brain
      memory.switches.boots = true
      const id = memory.add()
      yield* memory.machines.access(id)
      yield* TestClock.adjust(Duration.minutes(11))
      memory.switches.changeAtWake = "replace"
      yield* memory.machines.access(id)
      expect(memory.log).toEqual(["move http://machine-1.test", "destroy 1"])
      expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 2 })
    }),
  )

  it.effect("a machine whose create ends after Ren stopped it is destroyed, and never gets a row", () =>
    Effect.gen(function* () {
      const memory = yield* brain
      memory.switches.boots = true
      const held = { entered: yield* Deferred.make<void>(), release: yield* Deferred.make<void>() }
      memory.creating.held = held
      const id = memory.add()
      const starting = yield* memory.machines.access(id).pipe(Effect.forkChild)
      yield* Deferred.await(held.entered)
      yield* memory.machines.stop(id, "shutdown")
      yield* Deferred.succeed(held.release, undefined)
      yield* Fiber.join(starting)
      expect(memory.log).toEqual(["destroy 1"])
      expect(yield* memory.read(id)).toMatchObject({ phase: "stopped", generation: 2, binding: null })
    }),
  )
})
