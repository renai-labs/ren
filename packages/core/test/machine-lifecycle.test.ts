import { describe, expect } from "bun:test"
import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import { Auth } from "@ren/schema/auth"
import { Hand } from "@ren/schema/hand"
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
  readonly canSample?: boolean
  readonly egress?: boolean
}) =>
  Effect.gen(function* () {
    const rows = new Map<Hand.ID, MachineLifecycle.Row<Hand.ID>>()
    const switches = {
      boots: false,
      fatal: Option.none<string>(),
      launch: Option.none<{ readonly image: string; readonly versions: Readonly<Record<string, string>> }>(),
      answers: true,
      release: Option.none<Effect.Effect<Readonly<Record<string, string>>, MachineProvider.Failed>>(),
      connects: true,
      alive: true,
      // oxlint-disable-next-line ren/no-comments -- The provider paused the machine while Ren counts it as awake.
      isPaused: false,
      // oxlint-disable-next-line ren/no-comments -- What happens while the provider answers a status request, and right after each resume.
      onStatus: Effect.void as Effect.Effect<unknown, MachineProvider.Failed>,
      pausesAgain: false,
      onConnect: Effect.void as Effect.Effect<unknown, MachineProvider.Gone>,
      // oxlint-disable-next-line ren/no-comments -- What happens while the kind or the provider does one of these calls.
      during: {} as Partial<Record<"boot" | "wake" | "settings" | "destroy", Effect.Effect<unknown>>>,
      runsSettings: true,
      capacity: false,
      full: false,
      changeAtWake: "current" as "current" | "update" | "replace",
      updates: true,
      wanted: { config: {}, image: Option.none(), hosts: Option.none() } as MachineLifecycle.DesiredSetup,
      applied: Option.none<ReadonlyArray<string>>(),
      system: "system",
      sample: Option.none<MachineProvider.Sample>(),
      held: Option.none<{ readonly entered: Deferred.Deferred<void>; readonly release: Deferred.Deferred<void> }>(),
      traffic: (_generation: number) => Option.some<MachineProvider.EgressTraffic>(MachineProvider.noEgressTraffic),
    }
    const during = (call: keyof typeof switches.during) => Effect.suspend(() => switches.during[call] ?? Effect.void)
    const running = new Set<Hand.ID>()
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
    const provider = MachineProvider.make({
      id: MachineProvider.ID.make("memory"),
      title: "Memory",
      description: "Machines in the test’s memory.",
      canEgress: Boolean(options.egress),
      canForward: Boolean(options.egress),
      canMount: false,
      systemImage: "system",
      config: Schema.Struct({
        packages: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
      }),
      binding: Schema.Struct({ number: Schema.Int, launch: Schema.optionalKey(MachineProvider.Launch) }),
      // oxlint-disable-next-line ren/no-comments -- A config that only adds packages installs them in place; any other change needs a new machine.
      stepsBetween: (from, to) =>
        from.packages.every((name) => to.packages.includes(name))
          ? Option.some(
              to.packages
                .filter((name) => !from.packages.includes(name))
                .map((name) => ({ command: `install ${name}`, user: "root" as const })),
            )
          : Option.none(),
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
        return Effect.succeed({
          binding: {
            number: made.count,
            ...Option.match(switches.launch, { onNone: () => ({}), onSome: (launch) => ({ launch }) }),
          },
          url: `http://machine-${made.count}.test`,
        })
      },
      resume: (binding, network) =>
        switches.connects
          ? Effect.map(
              Effect.suspend(() => switches.onConnect),
              () => {
                switches.isPaused = switches.pausesAgain
                networks.push(network.hosts)
                return { url: `http://machine-${binding.number}.test` }
              },
            )
          : Effect.fail(new MachineProvider.Failed({ message: "the provider answered 500" })),
      destroy: (binding) => during("destroy").pipe(Effect.andThen(Effect.sync(() => destroyed.push(binding.number)))),
      updateNetwork: (_binding, network) => Effect.sync(() => void networks.push(network.hosts)),
      keepAlive: (_, window) =>
        Effect.suspend((): Effect.Effect<void, MachineProvider.Gone | MachineProvider.Failed> => {
          if (switches.pausesAgain) return Effect.void
          if (switches.isPaused) return Effect.fail(new MachineProvider.Failed({ message: "the sandbox does not run" }))
          return switches.alive
            ? Effect.sync(() => void leases.push(Duration.toSeconds(window)))
            : Effect.fail(new MachineProvider.Gone({ message: "the sandbox is gone" }))
        }),
      status: () =>
        Effect.suspend(() => switches.onStatus).pipe(
          Effect.andThen(Effect.sync(() => (switches.isPaused ? ("paused" as const) : ("running" as const)))),
        ),
      bootError: () => Effect.succeed(switches.fatal),
      ...(options.canSample && { samples: () => Effect.sync(() => switches.sample) }),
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
    const holder: { run?: (id: Hand.ID) => Effect.Effect<void, unknown> } = {}
    const machines = MachineLifecycle.make({
      kind: "hand",
      egress: {
        enabled: Boolean(options.egress),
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
      replace: (row) =>
        update(row, {
          generation: row.generation + 1,
          old_id: null,
          binding: null,
          url: null,
          keep_alive_until: null,
          phase: "creating",
        }),
      forceReplace: (id, generation) =>
        Effect.flatMap(read(id), (row) =>
          row.generation === generation && row.phase !== "creating" && row.phase !== "replacing"
            ? update(row, { phase: "replacing" })
            : Effect.succeed(false),
        ),
      isNeeded: () => Effect.succeed(true),
      // oxlint-disable-next-line ren/no-comments -- Like the durable run: one run per machine at a time; an ensure during it does nothing.
      ensure: (row) =>
        !holder.run || running.has(row.id)
          ? Effect.void
          : Effect.sync(() => running.add(row.id)).pipe(
              Effect.andThen(holder.run(row.id)),
              Effect.ignore,
              Effect.ensuring(Effect.sync(() => running.delete(row.id))),
            ),
      startup: () =>
        Effect.succeed({
          variables: { POSTHOG_PROJECT_KEY: "phc_ren", REN_URL: "https://ren.test" },
          created: Effect.void,
        }),
      desiredSetup: () => Effect.sync(() => switches.wanted),
      appliedHosts: () => Effect.sync(() => switches.applied),
      target: (row) => Option.fromNullishOr(row.url),
      boot: (_, within, row) =>
        Option.isSome(switches.fatal)
          ? Effect.sleep(within).pipe(Effect.as(Option.some("timeout")))
          : Effect.suspend(() => {
              beforeBoot.push(rows.get(row.id)?.bundles)
              boots.push(Duration.toSeconds(within))
              return during("boot").pipe(
                Effect.as(switches.boots ? Option.none() : Option.some("The machine did not answer")),
              )
            }),
      wake: () => during("wake").pipe(Effect.andThen(Effect.sync(() => !switches.isPaused))),
      applySettings: () => during("settings").pipe(Effect.andThen(Effect.sync(() => switches.runsSettings))),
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
            onNone: () => Effect.void,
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
      const run = yield* memory.machines.run(id).pipe(Effect.forkChild)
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
      yield* memory.machines.run(id).pipe(Effect.ignore)
      expect(yield* memory.read(id)).toMatchObject({ failures: 1, generation: 1, binding: { number: 42 } })
      expect(memory.destroyed).toEqual([])
    }),
  )
  it.effect("a fatal report ends each boot before the download deadline", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      memory.switches.launch = Option.some({ image: "system", versions: { dependencies: "a".repeat(16) } })
      memory.switches.fatal = Option.some("The starter failed")
      const id = memory.add()
      const run = yield* memory.machines.run(id).pipe(Effect.forkChild)
      yield* TestClock.adjust(Duration.seconds(30))
      yield* Fiber.join(run)
      expect(yield* memory.read(id)).toMatchObject({ phase: "failed", failure: "The starter failed", failures: 3 })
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
      yield* memory.machines.run(memory.add(row))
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
      yield* memory.machines.run(id)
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
      yield* memory.machines.run(id)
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
        expect(yield* memory.read(id)).toMatchObject({ phase: "failed", failures: 3, retries: 0 })
        const waits = [Duration.minutes(10), Duration.minutes(30), Duration.hours(1), Duration.hours(1)]
        yield* Effect.forEach(
          waits,
          (wait, index) =>
            Effect.gen(function* () {
              yield* TestClock.adjust(Duration.subtract(wait, Duration.seconds(1)))
              expect(yield* phase).toBe("Failed")
              yield* TestClock.adjust(Duration.seconds(1))
              if (index === waits.length - 1) memory.switches.boots = true
              expect(yield* phase).toBe("Starting")
            }),
          { discard: true },
        )
        expect(yield* memory.read(id)).toMatchObject({ phase: "ready", failures: 0, retries: 0, retry_at: null })
        expect(reports.filter((report) => report.includes("MachineLifecycle.Failed"))).toHaveLength(4)
      }),
  )

  it.effect("a machine whose provider fails 3 times at its wake fails, and is reported", () =>
    Effect.gen(function* () {
      reports.length = 0
      const memory = yield* kind
      memory.switches.connects = false
      const id = memory.add({ phase: "resuming", binding: { number: 1 } })
      yield* Effect.forEach([1, 2, 3], () => memory.machines.ensure(id), { discard: true })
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
      yield* TestClock.adjust(Duration.minutes(10))
      yield* memory.machines.access(id)
      expect(yield* memory.read(id)).toMatchObject({ phase: "failed", retries: 1 })
      yield* memory.machines.retry(id)
      expect(yield* memory.read(id)).toMatchObject({ phase: "failed", retries: 0 })
      yield* TestClock.adjust(Duration.minutes(10))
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
      yield* TestClock.adjust(capacityFor)
      yield* Fiber.join(access)
      expect(yield* memory.read(id)).toMatchObject({ phase: "ready", failures: 0 })
      expect(reports.filter((report) => report.includes("no room"))).toHaveLength(1)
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
        expect(yield* memory.read(id)).toMatchObject({ phase: "ready", run_epoch: 2, last_active_at: new Date(0) })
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
      yield* TestClock.adjust(capacityFor)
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

describe("MachineLifecycle of a machine that its provider paused", () => {
  const awake = Effect.gen(function* () {
    const memory = yield* kind
    memory.switches.boots = true
    const id = memory.add()
    yield* memory.machines.access(id)
    yield* TestClock.adjust(Duration.minutes(6))
    memory.switches.isPaused = true
    return { memory, id }
  })

  it.effect("an access wakes the same machine, and gives no address before", () =>
    Effect.gen(function* () {
      const found = yield* awake
      const first = yield* found.memory.machines.access(found.id)
      const row = yield* found.memory.read(found.id)
      expect(first).toEqual({ _tag: "Starting", phase: "resuming", since: expect.any(Date) })
      expect(row).toMatchObject({ phase: "ready", generation: 1, binding: { number: 1 } })
      expect(found.memory.destroyed).toEqual([])
    }),
  )

  it.effect("a check wakes the same machine, without an access", () =>
    Effect.gen(function* () {
      const found = yield* awake
      found.memory.switches.answers = false
      yield* found.memory.machines.check(found.id)
      const row = yield* found.memory.read(found.id)
      expect(row).toMatchObject({ phase: "ready", generation: 1, binding: { number: 1 } })
      expect(found.memory.destroyed).toEqual([])
    }),
  )

  it.effect("an access waits at most the probe time for a provider that does not say whether it paused it", () =>
    Effect.gen(function* () {
      const found = yield* awake
      found.memory.switches.onStatus = Effect.never
      const access = yield* found.memory.machines.access(found.id).pipe(Effect.forkChild)
      yield* TestClock.adjust(MachineLifecycle.timing.probeTimeout)
      expect(access.pollUnsafe()).toBeDefined()
      expect((yield* Fiber.join(access))._tag).toBe("Ready")
    }),
  )

  it.effect("a wake that finds it paused again resumes the same machine", () =>
    Effect.gen(function* () {
      const found = yield* awake
      yield* found.memory.update(found, { phase: "waking" })
      yield* found.memory.machines.ensure(found.id)
      const row = yield* found.memory.read(found.id)
      expect(row).toMatchObject({ phase: "ready", generation: 1, binding: { number: 1 } })
      expect(found.memory.destroyed).toEqual([])
    }),
  )

  const unknown = Effect.fail(new MachineProvider.Failed({ message: "the provider answered 503" }))

  it.effect("a wake that gets no answer keeps the machine while its provider does not say whether it runs", () =>
    Effect.gen(function* () {
      const found = yield* awake
      yield* found.memory.update(found, { phase: "waking" })
      found.memory.switches.onStatus = unknown
      yield* found.memory.machines.ensure(found.id)
      expect(yield* found.memory.read(found.id)).toMatchObject({ phase: "waking", failures: 1, binding: { number: 1 } })
      found.memory.switches.onStatus = Effect.void
      yield* found.memory.machines.ensure(found.id)
      expect(yield* found.memory.read(found.id)).toMatchObject({ phase: "ready", binding: { number: 1 } })
      expect(found.memory.destroyed).toEqual([])
    }),
  )

  it.effect("a machine that pauses again at each wake fails after 3 wakes, with its files", () =>
    Effect.gen(function* () {
      const found = yield* awake
      yield* found.memory.update(found, { phase: "waking" })
      found.memory.switches.pausesAgain = true
      const before = found.memory.networks.length
      yield* found.memory.machines.ensure(found.id).pipe(Effect.timeoutOption("1 minute"), TestClock.withLive)
      expect(yield* found.memory.read(found.id)).toMatchObject({ phase: "failed", binding: { number: 1 } })
      expect(found.memory.networks.length - before).toBe(2)
      expect(found.memory.destroyed).toEqual([])
    }),
  )

  for (const entry of ["wake", "access", "check"] as const)
    it.effect(`a ${entry} that waits for the status does not start the machine again after a stop`, () =>
      Effect.gen(function* () {
        const found = yield* awake
        if (entry === "wake") yield* found.memory.update(found, { phase: "waking" })
        if (entry === "check") found.memory.switches.answers = false
        const stopped = { phase: "stopped", generation: 2, binding: null } as const
        found.memory.switches.onStatus = found.memory.update(found, stopped)
        yield* entry === "wake" ? found.memory.machines.ensure(found.id) : found.memory.machines[entry](found.id)
        expect(yield* found.memory.read(found.id)).toMatchObject(stopped)
        expect([found.memory.images.length, found.memory.destroyed]).toEqual([1, []])
      }),
    )

  it.effect("a silent machine without samples is replaced only while its provider says that it runs", () =>
    Effect.gen(function* () {
      const memory = yield* kindWith({ canUpdateInPlace: true, canSample: true })
      memory.switches.boots = true
      const id = memory.add()
      yield* memory.machines.access(id)
      memory.switches.answers = false
      const asked = { count: 0 }
      memory.switches.onStatus = Effect.suspend(() => ((asked.count += 1) > 1 ? unknown : Effect.void))
      yield* memory.machines.check(id)
      expect(yield* memory.read(id)).toMatchObject({ phase: "ready", generation: 1, binding: { number: 1 } })
      expect(memory.destroyed).toEqual([])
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

  it.effect("an update that fails 3 times replaces the machine", () =>
    Effect.gen(function* () {
      const found = yield* asleep()
      found.memory.switches.changeAtWake = "update"
      found.memory.switches.updates = false
      yield* found.memory.machines.access(found.id)
      expect(found.memory.leases.filter((seconds) => seconds > 600)).toHaveLength(3)
      expect(yield* found.memory.read(found.id)).toMatchObject({ phase: "ready", generation: 2 })
      expect(found.memory.destroyed).toHaveLength(1)
    }),
  )

  it.effect("a machine that its provider paused during an update resumes and updates again, with its files", () =>
    Effect.gen(function* () {
      const found = yield* asleep()
      const held = { entered: yield* Deferred.make<void>(), release: yield* Deferred.make<void>() }
      Object.assign(found.memory.switches, { changeAtWake: "update", held: Option.some(held) })
      const access = yield* found.memory.machines.access(found.id).pipe(Effect.forkChild)
      yield* Deferred.await(held.entered)
      found.memory.switches.isPaused = true
      yield* Deferred.succeed(held.release, undefined)
      yield* Fiber.join(access)
      expect(yield* found.memory.read(found.id)).toMatchObject({ phase: "ready", generation: 1, failures: 0 })
      expect([found.memory.updated, found.memory.destroyed]).toEqual([[found.id], []])
    }),
  )

  it.effect("an update that fails 3 times keeps the machine while its provider does not say whether it runs", () =>
    Effect.gen(function* () {
      const found = yield* asleep()
      Object.assign(found.memory.switches, {
        changeAtWake: "update",
        updates: false,
        onStatus: Effect.fail(new MachineProvider.Failed({ message: "the provider answered 503" })),
      })
      yield* found.memory.machines.access(found.id)
      yield* found.memory.machines.ensure(found.id).pipe(Effect.repeat({ times: 2 }))
      expect(yield* found.memory.read(found.id)).toMatchObject({
        phase: "failed",
        generation: 1,
        binding: { number: 1 },
      })
      expect(found.memory.destroyed).toEqual([])
    }),
  )

  const stopped = { phase: "stopped", generation: 2, binding: null, url: null, keep_alive_until: null } as const

  for (const isGone of [false, true])
    it.effect(
      `a resume that ${isGone ? "finds its machine gone" : "ends"} after a stop does not start the machine again`,
      () =>
        Effect.gen(function* () {
          const found = yield* asleep()
          found.memory.switches.onConnect = Effect.andThen(
            found.memory.update(found, stopped),
            isGone ? Effect.fail(new MachineProvider.Gone({ message: "the sandbox is gone" })) : Effect.void,
          )
          yield* found.memory.machines.access(found.id)
          const row = yield* found.memory.read(found.id)
          expect([row.phase, row.generation, row.url]).toEqual(["stopped", 2, null])
          expect(found.memory.images).toHaveLength(1)
        }),
    )

  for (const entry of [
    { call: "boot", phase: "booting", runsSettings: true },
    { call: "wake", phase: "waking", runsSettings: true },
    { call: "settings", phase: "waking", runsSettings: false },
  ] as const)
    it.effect(`a ${entry.call} call that ends after a stop does not start the machine again`, () =>
      Effect.gen(function* () {
        const found = yield* asleep()
        yield* found.memory.update(found, { phase: entry.phase })
        found.memory.switches.runsSettings = entry.runsSettings
        found.memory.switches.during = { [entry.call]: found.memory.update(found, stopped) }
        yield* found.memory.machines.ensure(found.id)
        expect(yield* found.memory.read(found.id)).toMatchObject(stopped)
        expect(found.memory.images).toHaveLength(1)
      }),
    )

  it.effect("the cleanup of an unused machine that ends after a stop leaves the machine stopped", () =>
    Effect.gen(function* () {
      const found = yield* asleep()
      found.memory.switches.during = { destroy: found.memory.update(found, stopped) }
      yield* found.memory.machines.destroyIdle(yield* found.memory.read(found.id))
      expect(yield* found.memory.read(found.id)).toMatchObject(stopped)
    }),
  )

  it.effect("a failed boot of a stopped machine does not lose the next machine, which new work started", () =>
    Effect.gen(function* () {
      const memory = yield* kind
      const id = memory.add({ phase: "booting", binding: { number: 1 }, url: "http://machine-1.test" })
      const next = { phase: "booting", generation: 2, binding: { number: 2 }, url: "http://machine-2.test" } as const
      memory.switches.during = {
        boot: Effect.andThen(
          memory.update({ id }, next),
          Effect.sync(() => Object.assign(memory.switches, { boots: true, during: {} })),
        ),
      }
      yield* memory.machines.ensure(id)
      expect(yield* memory.read(id)).toMatchObject({ ...next, phase: "ready" })
      expect([memory.images, memory.destroyed]).toEqual([[], [1]])
    }),
  )

  for (const updates of [true, false])
    it.effect(`an update that ${updates ? "works" : "fails"} after a stop does not start the machine again`, () =>
      Effect.gen(function* () {
        const found = yield* asleep()
        const held = { entered: yield* Deferred.make<void>(), release: yield* Deferred.make<void>() }
        Object.assign(found.memory.switches, { changeAtWake: "update", updates, held: Option.some(held) })
        const access = yield* found.memory.machines.access(found.id).pipe(Effect.forkChild)
        yield* Deferred.await(held.entered)
        const stopped = { phase: "stopped", generation: 2, binding: null } as const
        yield* found.memory.update(found, stopped)
        yield* Deferred.succeed(held.release, undefined)
        yield* Fiber.join(access)
        expect(yield* found.memory.read(found.id)).toMatchObject(stopped)
        expect(found.memory.images).toHaveLength(1)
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
