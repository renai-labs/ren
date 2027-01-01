export * as DurableRunner from "./durable-runner.js"

import { EffectDrizzleQueryError } from "drizzle-orm/effect-core"
import { Cause, Duration, Effect, Layer, Option, Schedule, type Schema } from "effect"
import { ClusterWorkflowEngine, SingleRunner } from "effect/cluster"
import { Digest } from "effect/crypto"
import { SqlClient, SqlError } from "effect/sql"
import { Workflow, WorkflowEngine } from "effect/workflow"

// oxlint-disable-next-line ren/no-comments -- The names of Ren's runs. make adds each name when its module loads, before any layer starts, so purge sees every run; it deletes rows of these runs only.
const names = new Set<string>()

// oxlint-disable-next-line ren/no-comments -- A run is named and keyed: one execution per key at a time, also across Ren replicas. A key that finished does not run again, so a run that must run again puts a counter in its key.
export type Run<Name extends string, Payload extends Workflow.AnyStructSchema> = Workflow.Workflow<
  Name,
  Payload,
  Schema.Void,
  Schema.Never
>

export const make: typeof Workflow.make = (tag, options) => {
  names.add(tag)
  return Workflow.make(tag, options)
}

export const retry = Schedule.exponential(Duration.seconds(1)).pipe(
  Schedule.modifyDelay((metadata) => Effect.succeed(Duration.min(metadata.duration, Duration.minutes(1)))),
)

const refusals = new Set<SqlError.SqlErrorReason["_tag"]>(["SqlSyntaxError", "UniqueViolation", "ConstraintError"])

const isAway = (error: unknown): boolean => {
  if (SqlError.isSqlError(error)) return !refusals.has(error.reason._tag)
  if (!(error instanceof EffectDrizzleQueryError)) return false
  return Cause.isCause(error.cause) ? isAway(Cause.squash(error.cause)) : isAway(error.cause)
}

// oxlint-disable-next-line ren/no-comments -- Every query of a run can fail so for a while, mostly as a defect. A query that Postgres itself refuses fails the same way each time, so it counts as an error in Ren.
export const isDatabaseAway = (cause: Cause.Cause<unknown>) => isAway(Cause.squash(cause))

// oxlint-disable-next-line ren/no-comments -- For a write that a run must not lose or compute again: it goes on when the database is back.
export const untilDatabaseIsBack = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.sandbox,
    Effect.retry({ schedule: retry, while: isDatabaseAway }),
    Effect.catch((cause) => Effect.failCause(cause)),
  )

// oxlint-disable-next-line ren/no-comments -- Runs a run until its work is done. It tries a failure again, and waits for a database that is away, however long that takes. Another defect is an error in Ren, which would come again: it ends the run with an error report. A run whose end a person sees uses finish.
export const supervise = <E>(key: string, run: Effect.Effect<void, E>) =>
  run.pipe(
    Effect.sandbox,
    Effect.tapError((cause) => Effect.logWarning(`Run ${key} failed`, cause)),
    Effect.retry({ schedule: retry, while: (cause) => Cause.hasFails(cause) || isDatabaseAway(cause) }),
    Effect.catch((cause) => Effect.logError(`Run ${key} stopped`, cause)),
    Effect.annotateLogs({ run: key }),
  )

// oxlint-disable-next-line ren/no-comments -- Runs a run to its final state. It retries a failure that retryable accepts, and one of a database that is away, for within at most. Any other failure, a defect, or the end of within goes to fail, which writes the final state and retries until it succeeds. An interrupt ends the run with no final state: who interrupts it writes that.
export const finish = <E, E2>(
  key: string,
  run: Effect.Effect<void, E>,
  options: {
    readonly retryable: (cause: Cause.Cause<E>) => boolean
    readonly within?: Duration.Input
    readonly fail: (cause: Cause.Cause<E>) => Effect.Effect<void, E2>
  },
) =>
  run.pipe(
    Effect.sandbox,
    Effect.tapError((cause) =>
      Cause.hasInterrupts(cause) ? Effect.void : Effect.logWarning(`Run ${key} failed`, cause),
    ),
    Effect.retry({
      schedule: options.within ? retry.pipe(Schedule.upTo({ duration: options.within })) : retry,
      while: (cause) => !Cause.hasInterrupts(cause) && (isDatabaseAway(cause) || options.retryable(cause)),
    }),
    Effect.tapError((cause) => (Cause.hasDies(cause) ? Effect.logError(`Run ${key} stopped`, cause) : Effect.void)),
    Effect.catch((cause) => (Cause.hasInterrupts(cause) ? Effect.interrupt : supervise(key, options.fail(cause)))),
    Effect.annotateLogs({ run: key }),
  )

export const register = <Name extends string, Payload extends Workflow.AnyStructSchema>(
  run: Run<Name, Payload>,
  handler: (payload: Payload["Type"]) => Effect.Effect<void>,
) =>
  Effect.gen(function* () {
    const engine = yield* WorkflowEngine.WorkflowEngine
    yield* engine.register(run, (payload) => handler(payload))
  })

// oxlint-disable-next-line ren/no-comments -- Effect's cluster engine keeps the message and reply rows of a run after it ends. This deletes the rows of each run of Ren's names whose messages are all processed and were last read before cutoff, and only the replies of the messages it deletes. Every key is used once (a time slot, a day, an id, or an epoch that moves on when its run ends), so no deleted key runs again. Rows of other entity types, and of runs still in progress, stay.
export const purge = Effect.fnUntraced(function* (sql: SqlClient.SqlClient, cutoff: Date) {
  const types = [...names].map((name) => `Workflow/${name}`)
  if (types.length === 0) return 0
  const deleted = yield* sql<{ readonly id: string }>`
    with ended as (
      select entity_type, entity_id from cluster_messages
      where entity_type in ${sql.in(types)}
      group by entity_type, entity_id
      having bool_and(processed) and max(last_read) < ${cutoff}
    ), gone as (
      delete from cluster_messages as message using ended
      where message.entity_type = ended.entity_type and message.entity_id = ended.entity_id
      returning message.id
    ), replies as (
      delete from cluster_replies as reply using gone where reply.request_id = gone.id
    )
    select id::text from gone`
  return deleted.length
})

// oxlint-disable-next-line ren/no-comments -- Starts the run of this key if it does not run. Detached: its end wakes no other run. So a run that another run may `join` must not sleep or wait durably: the join would never end.
export const ensure = <Name extends string, Payload extends Workflow.AnyStructSchema>(
  run: Run<Name, Payload>,
  payload: Payload["~type.make.in"],
) => run.execute(payload, { discard: true, detached: true }).pipe(Effect.asVoid)

// oxlint-disable-next-line ren/no-comments -- Starts the run of this key if it does not run, and waits for its end. A caller that stops waiting does not stop the run.
export const join = <Name extends string, Payload extends Workflow.AnyStructSchema>(
  run: Run<Name, Payload>,
  payload: Payload["~type.make.in"],
) => run.execute(payload).pipe(Effect.asVoid)

// oxlint-disable-next-line ren/no-comments -- True when the run of this key ended, so this key never runs again. Work that still waits for it needs the next key.
export const hasEnded = <Name extends string, Payload extends Workflow.AnyStructSchema>(
  run: Run<Name, Payload>,
  payload: Payload["~type.make.in"],
) =>
  Effect.flatMap(run.executionId(payload), (id) => run.poll(id)).pipe(
    Effect.map(Option.exists((result) => result._tag === "Complete")),
  )

export const supervised = <Name extends string, Payload extends Workflow.AnyStructSchema, E>(
  run: Run<Name, Payload>,
  handler: (payload: Payload["Type"]) => Effect.Effect<void, E>,
) =>
  Effect.gen(function* () {
    const engine = yield* WorkflowEngine.WorkflowEngine
    yield* register(run, (payload) => supervise(run.idempotencyKey(payload), handler(payload)))
    return (payload: Payload["~type.make.in"]) =>
      ensure(run, payload).pipe(Effect.provideService(WorkflowEngine.WorkflowEngine, engine))
  })

export const layerMemory = WorkflowEngine.layerMemory

export const layerEffect = ClusterWorkflowEngine.layer.pipe(
  Layer.provideMerge(SingleRunner.layer()),
  Layer.provide(Digest.layerWebCrypto),
)
