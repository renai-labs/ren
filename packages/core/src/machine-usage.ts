export * as MachineUsage from "./machine-usage.js"

import { Database } from "@ren/db/database"
import { Workload } from "@ren/schema/workload"
import { desc, eq } from "drizzle-orm"
import { Array, Clock, Config, Context, DateTime, Duration, Effect, Layer, Option, Schema, Semaphore } from "effect"
import { WorkflowEngine } from "effect/workflow"
import { DeviceRelayUsage } from "./device-relay-usage.js"
import { DurableRunner } from "./durable-runner.js"
import { Machines } from "./machines.js"
import type { MachineProvider } from "./machine-provider.js"
import { CloudflareUsage } from "./machine-provider/cloudflare-usage.js"
import { E2BSandbox } from "./machine-provider/e2b.js"
import { Usage } from "./usage.js"

export interface Interface {
  readonly sweep: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/MachineUsage") {}

const every = Duration.minutes(5)

const overlap = Duration.minutes(10)

// oxlint-disable-next-line ren/no-comments -- The name and the key of a run are stored, and servers of two versions run together during a deploy, so both keep the old word.
const SweepRun = DurableRunner.make("SandboxUsage", {
  payload: { slot: Schema.String },
  idempotencyKey: (payload) => `sandbox-usage:${payload.slot}`,
})

const events = Database.Schema.usage_event

// oxlint-disable-next-line ren/no-comments -- A provider that this Ren no longer has gives the usage of its last hours only after that. So Ren reads it for as long as the key of its usage is set. The other settings of E2B can be gone, which must not stop the server.
const formerMeters = Effect.fnUntraced(function* (registry: Machines.Providers) {
  const isGone = (id: string) => !registry.providers.some((provider) => provider.id === id)
  const e2bKey = yield* Config.String("E2B_API_KEY").pipe(Config.withDefault(""))
  const cloudflare = isGone("cloudflare") ? yield* CloudflareUsage.brains({ isInUse: false }) : []
  const e2b =
    isGone("e2b") && e2bKey.trim() !== ""
      ? yield* E2BSandbox.provider.pipe(
          Effect.map((provider) => provider.usage),
          Effect.tap(() =>
            Effect.logInfo("Ren still reads the usage of E2B, which it does not use now, because its key is set"),
          ),
          Effect.catch((error) =>
            Effect.logWarning("The last usage of E2B is not read: its settings are not complete", error).pipe(
              Effect.as([]),
            ),
          ),
        )
      : []
  return [
    ...cloudflare.map((meter) => ({ meter, provider: "cloudflare" })),
    ...e2b.map((meter) => ({ meter, provider: "e2b" })),
  ].filter(({ meter }) => meter._tag === "Metered")
})

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const registry = yield* Machines.Registry
    const usage = yield* Usage.Service
    const engine = yield* WorkflowEngine.WorkflowEngine
    const sweeping = yield* Semaphore.make(1)
    // oxlint-disable-next-line ren/no-comments -- The relay is no machine provider, but Ren pays for it as for one.
    const meters = [
      ...registry.providers.flatMap((provider) =>
        provider.usage.map((meter) => ({ meter, provider: String(provider.info.id) })),
      ),
      ...(yield* DeviceRelayUsage.meters),
      ...(yield* formerMeters(registry)),
    ]
    yield* Effect.forEach(
      meters,
      ({ meter }) =>
        meter._tag === "Unmetered"
          ? Effect.logInfo(`Ren records no machine cost for ${meter.part}: ${meter.reason}`)
          : Effect.void,
      { discard: true },
    )

    const sweepOf = Effect.fnUntraced(function* (meter: MachineProvider.Metered, provider: string) {
      const newest = yield* database.db
        .select({ time: events.time })
        .from(events)
        .where(eq(events.source, meter.source))
        .orderBy(desc(events.time))
        .limit(1)
        .pipe(Effect.orDie)
      const kept = Usage.keptFrom(yield* DateTime.now)
      const since = Option.match(Option.fromNullishOr(newest.at(0)), {
        onNone: () => kept,
        onSome: (row) => DateTime.max(DateTime.subtractDuration(DateTime.fromDateUnsafe(row.time), overlap), kept),
      })
      const spans = yield* meter.read(Option.some(since))
      // oxlint-disable-next-line ren/no-comments -- The oldest first: the next sweep starts at the newest row, so a write that fails must leave nothing older behind it.
      yield* Effect.forEach(
        Array.chunksOf(
          Array.sortWith(spans, (span) => span.endedAt, DateTime.Order),
          500,
        ),
        (batch) =>
          usage.record(
            batch.map((span) => ({
              source: meter.source,
              id: span.id,
              type: "machine.compute",
              time: span.endedAt,
              workload: Workload.key(span.workload),
              organization: span.organizationId,
              ...(span.workload.kind === "brain" ? { brain: span.workload.id } : {}),
              ...(span.spaceId && { space: span.spaceId }),
              payer: "ren",
              provider,
              cost_micro_usd: span.costMicroUsd,
              data: span.compute,
            })),
          ),
        { discard: true },
      )
    })

    // oxlint-disable-next-line ren/no-comments -- A part that fails does not keep the others from their turn, and the next sweep reads it again. A sweep that failed would run again at once with all parts, and they share the limit of one account.
    const sweep = Effect.forEach(
      meters,
      ({ meter, provider }) =>
        meter._tag === "Unmetered"
          ? Effect.void
          : sweepOf(meter, provider).pipe(
              Effect.catchCause((cause) => Effect.logWarning(`The usage of ${meter.source} was not read`, cause)),
            ),
      { discard: true },
    ).pipe(sweeping.withPermitsIfAvailable(1), Effect.asVoid, Effect.withSpan("MachineUsage.sweep"))

    yield* DurableRunner.register(SweepRun, (payload) =>
      DurableRunner.supervise(`sandbox-usage:${payload.slot}`, sweep),
    )
    yield* Effect.gen(function* () {
      yield* Effect.sleep(every)
      const slot = Math.floor((yield* Clock.currentTimeMillis) / Duration.toMillis(every))
      yield* DurableRunner.ensure(SweepRun, { slot: String(slot) })
    }).pipe(
      Effect.forever,
      Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
      Effect.withErrorReporting,
      Effect.forkScoped,
    )

    return Service.of({ sweep })
  }),
)
