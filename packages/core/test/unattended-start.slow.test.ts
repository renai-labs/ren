import { expect, setDefaultTimeout } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { OpenCodeTranscript } from "@ren/opencode-transcript/transcript"
import { Brain } from "@ren/schema/brain"
import { Schedule } from "@ren/schema/schedule"
import { Session } from "@ren/schema/session"
import { eq } from "drizzle-orm"
import { Deferred, Effect, Layer, Logger, Schema } from "effect"
import { BrainRegistry } from "../src/brain-registry.js"
import { Brains } from "../src/brains.js"
import { ChannelTurns } from "../src/channel-turns.js"
import { ScheduleTrigger } from "../src/schedule-trigger.js"
import { Schedules } from "../src/schedules.js"
import { SessionRunner } from "../src/session/runner.js"
import { Task } from "../src/task.js"
import { TranscriptCodec } from "../src/transcript-codec.js"
import { ChannelFixture } from "./lib/channel-fixture.js"
import { Configured } from "./lib/configured.js"
import { testEffect } from "./lib/effect.js"
import { Host } from "./lib/host.js"
import { Seed } from "./lib/seed.js"

setDefaultTimeout(60_000)

const turns = ChannelTurns.layer.pipe(
  Layer.provide(TranscriptCodec.layer({ opencode: { messages: OpenCodeTranscript.messages } })),
)

const it = testEffect(
  Layer.mergeAll(turns, Schedules.layer.pipe(Layer.provide(ScheduleTrigger.layerPostgres))).pipe(
    Layer.provideMerge(ChannelFixture.sandboxLayer),
  ),
)

const stored = testEffect(Testing.layer)

const synced = testEffect(
  SessionRunner.layer.pipe(
    Layer.provideMerge(BrainRegistry.layer),
    Layer.provideMerge(Host.layerSynced({ BRAIN_PULL_TIMEOUT: "3 seconds" }, Configured.models)),
    Layer.provideMerge(Testing.layer),
  ),
)

const failed = { phase: "failed", failures: 3, failure: "No machine", run_epoch: 1 } as const

const after = (millis: number) => new Date(Date.now() + millis)

const onFailedMachine = Effect.fnUntraced(function* (machine: Parameters<typeof Seed.updateMachine>[1]) {
  const subject = yield* ChannelFixture.routed
  const database = yield* Database.Service
  const owner = subject.owner
  const brainId = Brain.ID.create()
  yield* database.db
    .update(Database.Schema.space)
    .set({ brain_scope: "space" })
    .where(eq(Database.Schema.space.id, owner.spaceId))
  yield* Seed.brain({ ...owner, brainId, scope: "space" }, { ...failed, ...machine })
  return {
    owner,
    brainId,
    install: subject.install,
    actor: { userId: owner.createdBy, organizationId: owner.organizationId, roles: ["owner" as const] },
  }
})

const reaches = <A, E, R>(read: Effect.Effect<A, E, R>, until: (found: A) => boolean) =>
  read.pipe(Effect.delay("50 millis"), Effect.repeat({ until }), Effect.timeout("20 seconds"))

synced.live(
  "the first message of a chat that nobody opens starts once the machine can start again",
  () =>
    Effect.gen(function* () {
      const owner = yield* Seed.owner()
      const runner = yield* SessionRunner.Service
      const sessionId = Session.ID.create()
      const brainId = Brain.ofSession(sessionId)
      const database = yield* Database.Service
      yield* database.db
        .update(Database.Schema.space)
        .set({ brain_scope: "session" })
        .where(eq(Database.Schema.space.id, owner.spaceId))
      yield* Seed.brain({ ...owner, brainId, scope: "session" }, { ...failed, retries: 1, retry_at: after(6000) })
      const script = Configured.stub.script()
      yield* runner.create(
        { ...owner, origin: "schedule" },
        {
          sessionId,
          harness: "opencode",
          interactive: false,
          initialMessage: {
            messageId: Session.MessageID.create(),
            prompt: { text: script.marker },
            sender: { userId: owner.createdBy },
          },
        },
      )
      yield* Effect.promise(() => script.called()).pipe(Effect.timeout("80 seconds"))
    }),
  90_000,
)

stored.live("a channel hears one time that its first message waits for the machine, also after Ren starts again", () =>
  Effect.gen(function* () {
    const ren = turns.pipe(Layer.provideMerge(ChannelFixture.sandboxRen))
    const subject = yield* onFailedMachine({ retries: 1, retry_at: after(3_600_000) })
    const found = ChannelFixture.event(subject.install)
    const sessions = Database.Schema.agent_session
    const database = yield* Database.Service
    const chat = database.db
      .select({ id: sessions.id, input: sessions.start_input })
      .from(sessions)
      .where(eq(sessions.brain_id, subject.brainId))
      .pipe(Effect.flatMap((rows) => Effect.fromNullishOr(rows.at(0))))
    yield* Effect.gen(function* () {
      const outbox = yield* ChannelFixture.Outbox
      yield* ChannelFixture.receive(ChannelFixture.delivery(found))
      yield* ChannelFixture.settled(found)
      yield* reaches(
        Effect.sync(() => outbox.sent.length),
        (sent) => sent > 0,
      )
      expect(outbox.progress.map((event) => event.status)).toEqual(["received"])
      expect(outbox.sent.map((sent) => sent.text)).toEqual([
        `I’m having trouble starting. I’m still trying, and I’ll answer here when it works. [Open in Ren](${ChannelFixture.app}/sessions/${(yield* chat).id})`,
      ])
    }).pipe(Effect.provide(ren))
    const waits = yield* Deferred.make<void>()
    const logger = Logger.make((entry) => {
      if (String(entry.message).includes("the start retries")) Effect.runSync(Deferred.succeed(waits, undefined))
    })
    yield* Effect.gen(function* () {
      const outbox = yield* ChannelFixture.Outbox
      const brains = yield* Brains.Service
      const input = yield* Schema.decodeUnknownEffect(Session.StartInput)((yield* chat).input)
      yield* brains.start(input, { ...subject.owner, brainId: subject.brainId })
      yield* Deferred.await(waits).pipe(Effect.timeout("20 seconds"))
      expect(outbox.sent).toEqual([])
      yield* Seed.updateMachine(subject.brainId, { retries: 4 })
      yield* reaches(
        Effect.sync(() => outbox.sent.length),
        (sent) => sent > 0,
      )
      expect(outbox.progress.map((event) => event.status)).toEqual(["failed"])
      expect(outbox.sent).toMatchObject([{ text: expect.stringContaining("I couldn’t start working on your message") }])
    }).pipe(Effect.provide(ren), Effect.provide(Logger.layer([logger])))
  }),
)

it.live("a channel hears that its first message cannot start, after the last wait of the machine", () =>
  Effect.gen(function* () {
    const subject = yield* onFailedMachine({ retries: 4, retry_at: after(3_600_000) })
    const outbox = yield* ChannelFixture.Outbox
    const found = ChannelFixture.event(subject.install)
    yield* ChannelFixture.receive(ChannelFixture.delivery(found))
    yield* ChannelFixture.settled(found)
    yield* reaches(
      Effect.sync(() => outbox.sent.length),
      (sent) => sent > 0,
    )
    expect(outbox.progress.map((event) => event.status)).toEqual(["received", "failed"])
    expect(outbox.sent).toMatchObject([{ text: expect.stringContaining("I couldn’t start working on your message") }])
  }),
)

it.live("the run of a schedule fails when its chat cannot start", () =>
  Effect.gen(function* () {
    const subject = yield* onFailedMachine({})
    const database = yield* Database.Service
    const schedules = yield* Schedules.Service
    const created = yield* schedules.create(
      subject.actor,
      Schema.decodeUnknownSync(Schedule.CreateInput)({
        spaceId: subject.owner.spaceId,
        name: "Daily",
        message: "Post the report",
        when: { cron: "0 9 * * *", timeZone: "UTC" },
      }),
    )
    yield* schedules.run(subject.actor, created.id, {})
    const run = Database.Schema.schedule_run
    yield* reaches(
      database.db.select({ status: run.status }).from(run).where(eq(run.schedule_id, created.id)),
      (rows) => rows.some((row) => row.status === "failed"),
    )
  }),
)

it.live("a task asks a person when the chat of its agent cannot start", () =>
  Effect.gen(function* () {
    const subject = yield* onFailedMachine({})
    const tasks = yield* Task.Service
    const agentId = yield* Seed.agent(subject.owner, "builder", { isSubagent: false })
    const task = yield* tasks.create(subject.actor, { spaceId: subject.owner.spaceId, title: "Ship", agentId })
    yield* tasks.start(subject.actor, task.id, { mode: "continue" })
    const found = yield* reaches(tasks.get(subject.actor, task.id), (after) => after.humanReview)
    expect(found.humanReviewReason).toBe("builder could not start: No machine")
  }),
)
