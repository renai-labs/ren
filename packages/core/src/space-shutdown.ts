export * as SpaceShutdown from "./space-shutdown.js"

import { Database } from "@ren/db/database"
import { Space } from "@ren/schema/space"
import { and, eq, isNotNull, sql } from "drizzle-orm"
import { Cause, Context, DateTime, Effect, Layer, Schema } from "effect"
import { WorkflowEngine } from "effect/workflow"
import { BrainHost } from "./brain-host.js"
import { DurableRunner } from "./durable-runner.js"
import { Hands } from "./hands.js"

// oxlint-disable-next-line ren/no-comments -- One run per shutdown: Space.shutdown takes the next epoch, so a later shutdown of the same space runs again.
const Run = DurableRunner.make("SpaceShutdown", {
  payload: { spaceId: Space.ID, epoch: Schema.Int },
  idempotencyKey: (payload) => `shutdown:${payload.spaceId}:${payload.epoch}`,
})

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- Starts the run of the shutdown that Space.shutdown marked; nothing when none is marked.
  readonly start: (spaceId: Space.ID) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/SpaceShutdown") {}

const spaces = Database.Schema.space

const failedReport = "Ren failed while it shut the space down. Machines can still run. Shut the space down again."

// oxlint-disable-next-line ren/no-comments -- A shutdown run stops all brains of the space at once (each within 60 seconds, or longer when a brain on Cloudflare could not save everything; then its generation is retired and its machine destroyed), then destroys every hand machine of the space. The report names what it could not confirm.
export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const brainHost = yield* BrainHost.Service
    const hands = yield* Hands.Service
    const engine = yield* WorkflowEngine.WorkflowEngine

    // oxlint-disable-next-line ren/no-comments -- Only the first pass knows what it could not confirm, so the report waits for the database instead of a second pass.
    const report = (payload: typeof Run.payloadSchema.Type, problems: ReadonlyArray<string>) =>
      Effect.flatMap(DateTime.now, (at) =>
        database.db
          .update(spaces)
          .set({
            shutdown_state: null,
            shutdown_report: { finishedAt: DateTime.formatIso(at), problems: [...problems] },
          })
          .where(and(eq(spaces.id, payload.spaceId), eq(spaces.shutdown_epoch, payload.epoch)))
          .pipe(Effect.orDie, Effect.asVoid),
      ).pipe(DurableRunner.untilDatabaseIsBack)

    // oxlint-disable-next-line ren/no-comments -- A part that waits for the database goes on when it is back. Another error in one part ends only this part, and the report names it.
    const attempt = (part: string, work: Effect.Effect<ReadonlyArray<string>>) =>
      work.pipe(
        Effect.tapCause((cause) => Effect.logWarning(`${part} was not shut down yet`, cause)),
        DurableRunner.untilDatabaseIsBack,
        Effect.catchDefect((defect) =>
          Effect.logError(`${part} was not shut down`, defect).pipe(
            Effect.as([`${part} was not shut down. Shut the space down again.`]),
          ),
        ),
      )

    const shutdown = Effect.fnUntraced(function* (payload: typeof Run.payloadSchema.Type) {
      const found = (yield* database.db
        .select({ state: spaces.shutdown_state, epoch: spaces.shutdown_epoch })
        .from(spaces)
        .where(eq(spaces.id, payload.spaceId))
        .pipe(Effect.orDie)).at(0)
      if (found?.state !== "running" || found.epoch !== payload.epoch) return
      const brains = yield* database.db
        .select({ id: Database.Schema.brain.id })
        .from(Database.Schema.brain)
        .where(eq(Database.Schema.brain.space_id, payload.spaceId))
        .pipe(Effect.orDie)
      const stopped = yield* Effect.forEach(
        brains,
        (brain) =>
          attempt(
            `Brain ${brain.id}`,
            brainHost
              .stop(brain.id, "shutdown")
              .pipe(
                Effect.catchTag("BrainUnsaved", (error) =>
                  Effect.succeed([`${error.message}. Shut the space down again.`]),
                ),
              ),
          ),
        { concurrency: "unbounded" },
      )
      const destroyed = yield* attempt("A device of the space", hands.shutdown(payload.spaceId))
      yield* report(payload, [...stopped.flat(), ...destroyed])
    })

    yield* DurableRunner.register(Run, (payload) =>
      DurableRunner.finish(`shutdown:${payload.spaceId}:${payload.epoch}`, shutdown(payload), {
        retryable: Cause.hasFails,
        fail: () => report(payload, [failedReport]),
      }),
    )

    // oxlint-disable-next-line ren/no-comments -- A run can end without its report, and its key never runs again. The shutdown that still waits then goes on under the next epoch.
    const startRun = Effect.fnUntraced(function* (marked: typeof Run.payloadSchema.Type) {
      const isLost = yield* DurableRunner.hasEnded(Run, marked)
      const next = isLost
        ? yield* database.db
            .update(spaces)
            .set({ shutdown_epoch: sql`${spaces.shutdown_epoch} + 1` })
            .where(
              and(
                eq(spaces.id, marked.spaceId),
                eq(spaces.shutdown_epoch, marked.epoch),
                isNotNull(spaces.shutdown_state),
              ),
            )
            .returning({ spaceId: spaces.id, epoch: spaces.shutdown_epoch })
            .pipe(Effect.orDie)
        : [marked]
      yield* Effect.forEach(next, (each) => DurableRunner.ensure(Run, each), { discard: true })
    })

    const start = (where: ReturnType<typeof and>) =>
      database.db
        .select({ spaceId: spaces.id, epoch: spaces.shutdown_epoch })
        .from(spaces)
        .where(where)
        .pipe(
          Effect.orDie,
          Effect.flatMap((marked) => Effect.forEach(marked, startRun, { discard: true })),
          Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
        )

    // oxlint-disable-next-line ren/no-comments -- A shutdown that was marked but whose run never started, because Ren stopped between the two, or ended without its report, starts when Ren starts.
    yield* start(isNotNull(spaces.shutdown_state))

    return Service.of({
      start: (spaceId) => start(and(eq(spaces.id, spaceId), isNotNull(spaces.shutdown_state))),
    })
  }),
)
