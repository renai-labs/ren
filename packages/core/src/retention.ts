export * as Retention from "./retention.js"

import { OpenCodeStore } from "./session/opencode-store.js"
import { PutObjectCommand } from "@aws-sdk/client-s3"
import { Database } from "@ren/db/database"
import { and, asc, eq, gte, isNull, lt, sql } from "drizzle-orm"
import { Clock, Context, DateTime, Duration, Effect, Layer, Schedule, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { WorkflowEngine } from "effect/workflow"
import { Checkpoints } from "./checkpoints.js"
import { DevicePairing } from "./device/pairing.js"
import { Drives } from "./drives.js"
import { DurableRunner } from "./durable-runner.js"
import { ObjectStorage } from "./object-storage.js"
import { Usage } from "./usage.js"

export interface Interface {
  readonly run: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/Retention") {}

export const keep = Duration.days(30)

export const keepRuns = Duration.days(7)

const usageBatch = 10_000

const RetentionRun = DurableRunner.make("Retention", {
  payload: { day: Schema.String },
  idempotencyKey: (payload) => `retention:${payload.day}`,
})

const chats = Database.Schema.agent_session

const usage = Database.Schema.usage_event

// oxlint-disable-next-line ren/no-comments -- A chat goes 30 days after its last activity, with its subagent chats and transcript; a removed message row goes 30 days after its removal; a schedule run goes 30 days after its time; the rows of a durable run go 7 days after it ended.
export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const checkpoints = yield* Checkpoints.Service
    const drives = yield* Drives.Service
    const storage = yield* ObjectStorage.Service
    const engine = yield* WorkflowEngine.WorkflowEngine
    const client = yield* SqlClient.SqlClient
    const run = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const cutoff = new Date(now - Duration.toMillis(keep))
      const stale = yield* database.db
        .select({ id: chats.id })
        .from(chats)
        .leftJoin(OpenCodeStore.chat, OpenCodeStore.join)
        .where(
          and(
            isNull(chats.parent_id),
            lt(chats.created_at, cutoff),
            sql`coalesce(${OpenCodeStore.state.updatedAt}, 0) < ${cutoff.getTime()}`,
          ),
        )
        .pipe(Effect.orDie)
      yield* Effect.forEach(
        stale,
        (chat) =>
          database
            .transaction((transaction) =>
              Effect.gen(function* () {
                yield* transaction
                  .delete(Database.Schema.intake_thread)
                  .where(eq(Database.Schema.intake_thread.current_session_id, chat.id))
                yield* transaction.delete(chats).where(eq(chats.id, chat.id))
              }),
            )
            .pipe(Effect.orDie),
        { discard: true },
      )
      yield* OpenCodeStore.purgeRemoved(database.db, cutoff)
      yield* database.db
        .delete(Database.Schema.schedule_run)
        .where(lt(Database.Schema.schedule_run.scheduled_at, cutoff))
        .pipe(Effect.orDie)
      yield* database.db
        .delete(Database.Schema.webhook_request)
        .where(lt(Database.Schema.webhook_request.received_at, cutoff))
        .pipe(Effect.orDie)
      yield* DevicePairing.removeUnfinished(database, new Date(now))
      yield* database.db
        .delete(Database.Schema.device_pairing)
        .where(lt(Database.Schema.device_pairing.expires_at, new Date(now)))
        .pipe(Effect.orDie)
      yield* drives.sweep(cutoff)
      yield* checkpoints.sweep(new Date(now - Duration.toMillis(Checkpoints.uploadsEndWithin)))
      const kept = DateTime.toDateUtc(Usage.keptFrom(DateTime.makeUnsafe(now)))
      const days = yield* database.db
        .selectDistinct({
          organization: usage.organization,
          day: sql<Date>`date_trunc('day', ${usage.time})`.mapWith(usage.time),
        })
        .from(usage)
        .where(and(lt(usage.time, kept), lt(usage.received_at, kept)))
        .pipe(Effect.orDie)
      yield* Effect.forEach(
        days,
        (each) =>
          Effect.gen(function* () {
            const rows = yield* database.db
              .select()
              .from(usage)
              .where(
                and(
                  eq(usage.organization, each.organization),
                  gte(usage.time, each.day),
                  lt(
                    usage.time,
                    DateTime.toDateUtc(DateTime.addDuration(DateTime.fromDateUnsafe(each.day), Duration.days(1))),
                  ),
                  lt(usage.received_at, kept),
                ),
              )
              .orderBy(asc(usage.position))
              .limit(usageBatch)
              .pipe(Effect.orDie)
            const first = rows.at(0)
            const last = rows.at(-1)
            if (!first || !last) return false
            yield* Effect.tryPromise(() =>
              storage.s3.send(
                new PutObjectCommand({
                  Bucket: storage.bucket,
                  Key: `${each.organization}/usage/${DateTime.formatIsoDateUtc(DateTime.fromDateUnsafe(each.day))}/${first.position}-${last.position}.jsonl.gz`,
                  Body: Bun.gzipSync(rows.map((row) => JSON.stringify(row)).join("\n")),
                  ContentType: "application/gzip",
                }),
              ),
            )
            yield* database.db
              .delete(usage)
              .where(sql`${usage.position} = any(${sql.param(rows.map((row) => row.position))}::bigint[])`)
              .pipe(Effect.orDie)
            return rows.length === usageBatch
          }).pipe(
            Effect.repeat({ while: (more) => more }),
            Effect.catch((error) =>
              Effect.logWarning("Retention kept usage events for the next run", error).pipe(
                Effect.annotateLogs({ "ren.organization.id": each.organization }),
              ),
            ),
          ),
        { discard: true },
      )
      const runs = yield* DurableRunner.purge(client, new Date(now - Duration.toMillis(keepRuns))).pipe(Effect.orDie)
      if (stale.length > 0) yield* Effect.logInfo(`Retention deleted ${stale.length} chats`)
      if (runs > 0) yield* Effect.logInfo(`Retention deleted ${runs} durable run messages`)
    }).pipe(Effect.withSpan("Retention.run"))

    yield* DurableRunner.register(RetentionRun, (payload) => DurableRunner.supervise(`retention:${payload.day}`, run))
    yield* Effect.gen(function* () {
      const day = DateTime.formatIsoDateUtc(yield* DateTime.now)
      yield* DurableRunner.ensure(RetentionRun, { day })
    }).pipe(
      Effect.repeat(Schedule.spaced("1 hour")),
      Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
      Effect.withErrorReporting,
      Effect.forkScoped,
    )

    return Service.of({ run })
  }),
).pipe(Layer.provide([ObjectStorage.layer, Checkpoints.layer]))
