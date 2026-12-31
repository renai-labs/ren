import { expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { IntakeThread } from "@ren/schema/intake-thread"
import { Session } from "@ren/schema/session"
import { Deferred, Effect, Layer, Schedule } from "effect"
import { DurableRunner } from "../src/durable-runner.js"
import { SessionSync } from "../src/session-sync.js"
import { TurnEnd } from "../src/turn-end.js"
import { testEffect } from "./lib/effect.js"
import { Host } from "./lib/host.js"
import { Seed } from "./lib/seed.js"
import { SyncFixture } from "./lib/sync-fixture.js"

const it = testEffect(Testing.layer)

type Turn = { readonly sessionId: Session.ID; readonly idle: number }

// oxlint-disable-next-line ren/no-comments -- One server of a deployment. It stops when its scope closes, and a run that it did not end stays stored.
const server = (ended: (turn: Turn) => Effect.Effect<void>) =>
  Layer.fresh(
    Layer.merge(
      SessionSync.layer,
      Layer.effectDiscard(DurableRunner.register(TurnEnd.ChannelRun, (turn) => ended(turn))),
    ).pipe(Layer.provide(Host.runner)),
  )

const chat = Effect.fnUntraced(function* () {
  const database = yield* Database.Service
  const owner = yield* Seed.owner()
  const sessionId = yield* Seed.session(owner)
  yield* database.db.insert(Database.Schema.intake_thread).values({
    id: IntakeThread.ID.create(),
    organization_id: owner.organizationId,
    origin: "github",
    origin_id: "install",
    thread_key: sessionId,
    current_session_id: sessionId,
  })
  const caller = SyncFixture.caller(owner.organizationId, sessionId)
  const saved = { count: 0 }
  return {
    sessionId,
    save: (fields: Parameters<typeof SyncFixture.session>[1]) =>
      SyncFixture.pass(caller, SyncFixture.session(sessionId, fields), ++saved.count, []),
  }
})

it.live(
  "a server that stops after the save of an ended turn leaves the rest to the next server, which does it once",
  () =>
    Effect.gen(function* () {
      const subject = yield* chat()
      const ended: Array<Turn> = []
      const begun = yield* Deferred.make<void>()
      yield* Effect.gen(function* () {
        yield* subject.save({ time_suspended: SyncFixture.now })
        yield* subject.save({ time_idle: SyncFixture.now + 1, idle_outcome: "succeeded" })
        yield* Deferred.await(begun)
      }).pipe(
        Effect.provide(server(() => Deferred.succeed(begun, undefined).pipe(Effect.andThen(Effect.never)))),
        Effect.scoped,
      )
      const next = yield* Deferred.make<void>()
      yield* Effect.gen(function* () {
        yield* Deferred.await(next)
        yield* subject.save({ time_idle: SyncFixture.now + 1, idle_outcome: "succeeded", title: "Renamed" })
        yield* subject.save({ time_suspended: SyncFixture.now + 2, time_idle: SyncFixture.now + 1 })
        yield* subject.save({ time_idle: SyncFixture.now + 3, idle_outcome: "succeeded" })
        yield* Effect.sync(() => ended.length).pipe(
          Effect.repeat({ until: (count) => count > 1, schedule: Schedule.spaced("20 millis") }),
        )
      }).pipe(
        Effect.provide(
          server((turn) => Effect.sync(() => ended.push(turn)).pipe(Effect.andThen(Deferred.succeed(next, undefined)))),
        ),
        Effect.scoped,
      )
      expect(ended).toEqual([
        { sessionId: subject.sessionId, idle: SyncFixture.now + 1 },
        { sessionId: subject.sessionId, idle: SyncFixture.now + 3 },
      ])
    }),
)
