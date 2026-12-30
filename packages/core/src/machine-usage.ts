export * as MachineUsage from "./machine-usage.js"

import { Database } from "@ren/db/database"
import { Workload } from "@ren/schema/workload"
import { desc, eq } from "drizzle-orm"
import { Array, Clock, Context, DateTime, Duration, Effect, Layer, Option, Schema, Semaphore } from "effect"
import { WorkflowEngine } from "effect/workflow"
import { DurableRunner } from "./durable-runner.js"
import { Machines } from "./machines.js"
import type { MachineProvider } from "./machine-provider.js"
import { Usage } from "./usage.js"

export interface Interface {
  readonly sweep: Effect.Effect<void, MachineProvider.Failed | Usage.Unavailable>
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

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const registry = yield* Machines.Registry
    const usage = yield* Usage.Service
    const engine = yield* WorkflowEngine.WorkflowEngine
    const sweeping = yield* Semaphore.make(1)

    const sweepOf = Effect.fnUntraced(function* (provider: MachineProvider.Provider) {
      if (!provider.usage) return
      const newest = yield* database.db
        .select({ time: events.time })
        .from(events)
        .where(eq(events.source, provider.info.id))
        .orderBy(desc(events.time))
        .limit(1)
        .pipe(Effect.orDie)
      const kept = Usage.keptFrom(yield* DateTime.now)
      const since = Option.match(Option.fromNullishOr(newest.at(0)), {
        onNone: () => kept,
        onSome: (row) => DateTime.max(DateTime.subtractDuration(DateTime.fromDateUnsafe(row.time), overlap), kept),
      })
      const spans = yield* provider.usage(Option.some(since))
      yield* Effect.forEach(
        Array.chunksOf(spans, 500),
        (batch) =>
          usage.record(
            batch.map((span) => ({
              source: provider.info.id,
              id: span.id,
              type: "machine.compute",
              time: span.endedAt,
              workload: Workload.key(span.workload),
              organization: span.organizationId,
              ...(span.workload.kind === "brain" ? { brain: span.workload.id } : {}),
              ...(span.spaceId && { space: span.spaceId }),
              payer: "ren",
              provider: provider.info.id,
              cost_micro_usd: span.costMicroUsd,
              data: span.compute,
            })),
          ),
        { discard: true },
      )
    })

    // oxlint-disable-next-line ren/no-comments -- A provider that fails does not keep the others from their turn. The sweep still fails, so it runs again.
    const sweep = Effect.forEach(registry.providers, (provider) => Effect.exit(sweepOf(provider))).pipe(
      Effect.flatMap((exits) => Effect.forEach(exits, (exit) => exit, { discard: true })),
      sweeping.withPermitsIfAvailable(1),
      Effect.asVoid,
      Effect.withSpan("MachineUsage.sweep"),
    )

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
