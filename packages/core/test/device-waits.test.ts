import { describe, expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { Brain } from "@ren/schema/brain"
import { Device } from "@ren/schema/device"
import { Machine } from "@ren/schema/machine"
import { Schedule } from "@ren/schema/schedule"
import { ScheduleRun } from "@ren/schema/schedule-run"
import { Session } from "@ren/schema/session"
import { SessionFiles } from "@ren/schema/session-files"
import { SessionHand } from "@ren/schema/session-hand"
import { SessionMessage } from "@ren/schema/session/message"
import { and, eq, sql } from "drizzle-orm"
import { Duration, Effect, Layer, Ref } from "effect"
import { DeviceRemoval } from "../src/device/removal.js"
import { DeviceWaits } from "../src/device-waits.js"
import { DurableRunner } from "../src/durable-runner.js"
import { SessionSync } from "../src/session-sync.js"
import { testEffect } from "./lib/effect.js"
import { Seed } from "./lib/seed.js"
import { SyncFixture } from "./lib/sync-fixture.js"

const it = testEffect(
  SessionSync.layer.pipe(Layer.provideMerge(Testing.layer), Layer.provide(DurableRunner.layerMemory)),
)

// oxlint-disable-next-line ren/no-comments -- Every time of these tests is counted from the message that starts the turn.
const start = Date.now() - Duration.toMillis("1 hour")

const after = (duration: Duration.Input) => new Date(start + Duration.toMillis(duration))

const hands = Database.Schema.session_hand
const devices = Database.Schema.device
const moves = Database.Schema.session_move

interface Turn {
  readonly at?: Date
  readonly failsWith?: string
  // oxlint-disable-next-line ren/no-comments -- The call that comes after the failed one, and what the agent says at the end.
  readonly thenRuns?: "shell" | "todowrite"
  // oxlint-disable-next-line ren/no-comments -- The command ran already when the laptop went away: OpenCode reports it as completed.
  readonly wasRunning?: boolean
  readonly says?: string
  readonly outcome?: SessionMessage.Outcome
  readonly isRunning?: boolean
  // oxlint-disable-next-line ren/no-comments -- Ren has the messages, and the save is not finished.
  readonly beforeCommit?: Effect.Effect<void, never, Database.Service>
}

const laptop = Effect.gen(function* () {
  const database = yield* Database.Service
  const owner = yield* Seed.owner()
  const machineId = Machine.ID.create()
  const deviceId = Device.ID.create()
  yield* database.db.insert(Database.Schema.machine).values({
    id: machineId,
    kind: "hand",
    provider: "device",
    organization_id: owner.organizationId,
    phase: "offline",
  })
  yield* database.db.insert(devices).values({
    id: deviceId,
    organization_id: owner.organizationId,
    owner_user_id: owner.createdBy,
    machine_id: machineId,
    name: "Studio",
    os: "macos",
    arch: "arm64",
  })
  yield* database.db.insert(Database.Schema.device_space).values({ device_id: deviceId, space_id: owner.spaceId })
  const update = (values: Partial<typeof devices.$inferInsert>) =>
    database.db.update(devices).set(values).where(eq(devices.id, deviceId))
  const phase = (value: Machine.Phase) =>
    database.db.update(Database.Schema.machine).set({ phase: value }).where(eq(Database.Schema.machine.id, machineId))
  return {
    owner,
    deviceId,
    machineId,
    update,
    goesOffline: phase("offline").pipe(Effect.andThen(update({ online_since: null }))),
    comesBack: (at: Date) => phase("ready").pipe(Effect.andThen(update({ online_since: at }))),
  }
})

type Laptop = Effect.Success<typeof laptop>

const chatOn = Effect.fnUntraced(function* (device: Laptop) {
  const database = yield* Database.Service
  const sync = yield* SessionSync.Service
  const sessionId = yield* Seed.session(device.owner)
  const brainId = Brain.ofSession(sessionId)
  const caller = SyncFixture.caller(device.owner.organizationId, sessionId)
  yield* Seed.updateMachine(brainId, { phase: "ready" })
  const use = (createdAt: Date) =>
    database.db.insert(hands).values({
      id: SessionHand.ID.create(),
      session_id: sessionId,
      placement: "device",
      device_id: device.deviceId,
      machine_id: device.machineId,
      created_at: createdAt,
    })
  yield* use(new Date(start - 1000))
  const seq = { next: 1, message: Session.MessageID.create() }
  // oxlint-disable-next-line ren/no-comments -- The messages of one turn as the brain saves them: the first call of the device fails one second after the message.
  const save = Effect.fnUntraced(function* (turn: Turn = {}) {
    const at = (turn.at ?? after(0)).getTime()
    const row = SyncFixture.session(sessionId, {
      idle_outcome: turn.isRunning ? null : (turn.outcome ?? "succeeded"),
      time_suspended: turn.isRunning ? at : null,
    })
    const messages = [
      SyncFixture.message(sessionId, seq.message, seq.next, {
        data: JSON.stringify({ text: turn.says ?? "Run the tests", time: { created: at } }),
      }),
      SyncFixture.message(sessionId, `${seq.message}_reply`, seq.next + 1, {
        type: "assistant",
        data: JSON.stringify({
          time: { created: at + 500, completed: at + 2000 },
          content: turn.failsWith
            ? [
                {
                  type: "tool",
                  id: "call_1",
                  name: "shell",
                  state: {
                    status: turn.wasRunning ? "completed" : "error",
                    input: {},
                    metadata: { hand: { kind: "retry", code: turn.failsWith } },
                  },
                  time: { created: at + 500, completed: at + 1000 },
                },
                ...(turn.thenRuns
                  ? [
                      {
                        type: "tool",
                        id: "call_2",
                        name: turn.thenRuns,
                        state: { status: "completed", input: {}, content: [] },
                        time: { created: at + 1100, completed: at + 1500 },
                      },
                    ]
                  : []),
                { type: "text", text: turn.says ?? "Done." },
              ]
            : [{ type: "text", text: "Done." }],
        }),
      }),
    ]
    const upload = yield* sync.startUpload(caller, sessionId, { harness: "opencode", parentId: null })
    yield* sync.uploadMessages(caller, sessionId, upload, messages)
    if (turn.beforeCommit) yield* turn.beforeCommit
    const saved = (yield* database.db
      .select({ id: Database.Schema.opencode_message.id })
      .from(Database.Schema.opencode_message)
      .where(eq(Database.Schema.opencode_message.session_id, sessionId))).map((message) => message.id)
    yield* sync.commit(caller, sessionId, upload, { session: row, seq: seq.next, ids: saved })
  })
  return {
    sessionId,
    brainId,
    messageId: () => seq.message,
    save,
    writes: Effect.fnUntraced(function* (turn: Turn) {
      seq.next += 2
      seq.message = Session.MessageID.create()
      yield* save(turn)
    }),
    use,
    hand: Effect.map(
      database.db
        .select()
        .from(hands)
        .where(and(eq(hands.session_id, sessionId), eq(hands.state, "current"))),
      (rows) => rows.at(0),
    ),
    notes: Effect.map(
      database.db
        .select({ note: Database.Schema.session_note.note, continues: Database.Schema.session_note.continues })
        .from(Database.Schema.session_note)
        .where(eq(Database.Schema.session_note.session_id, sessionId)),
      (rows) => rows,
    ),
    // oxlint-disable-next-line ren/no-comments -- The brain saved the note, so the chat waits for nothing.
    takesNote: database.db
      .delete(Database.Schema.session_note)
      .where(eq(Database.Schema.session_note.session_id, sessionId)),
  }
})

const scheduleFor = Effect.fnUntraced(function* (device: Laptop) {
  const database = yield* Database.Service
  const id = Schedule.ID.create()
  yield* database.db.insert(Database.Schema.schedule).values({
    id,
    organization_id: device.owner.organizationId,
    space_id: device.owner.spaceId,
    slug: "tests",
    name: "Tests",
    owner_id: device.owner.createdBy,
    cron: "* * * * *",
    time_zone: "UTC",
    message: "Run the tests",
  })
  return id
})

const sweep = (at: Date) => Effect.flatMap(Database.Service, (database) => DeviceWaits.continueReady(database, at))

const notesFor = Effect.fnUntraced(function* (device: Laptop, chat: { readonly sessionId: Session.ID }) {
  const database = yield* Database.Service
  const caller = SyncFixture.caller(device.owner.organizationId, chat.sessionId)
  return (yield* DeviceWaits.notesFor(database, caller)).map((note) => note.continues)
})

const isBack = (turn: Session.MessageID) => ({
  note: { type: "deviceIsBack" as const, name: "Studio", turn: SessionMessage.ID.make(turn) },
  continues: true,
})

describe("a chat whose laptop went to sleep", () => {
  it.live("goes on once when the laptop is back, also when two servers look and the old turn is saved again", () =>
    Effect.gen(function* () {
      const device = yield* laptop
      const chat = yield* chatOn(device)
      yield* chat.save({ failsWith: "offline" })
      expect((yield* chat.hand)?.waiting_since).toEqual(new Date(start + 1000))
      expect(yield* sweep(after("10 minutes"))).toEqual([])
      yield* device.comesBack(after("10 minutes"))
      const found = yield* Effect.all([sweep(after("13 minutes")), sweep(after("13 minutes"))], { concurrency: 2 })
      expect(found.flat()).toEqual([chat.sessionId])
      yield* chat.save({ failsWith: "offline" })
      expect((yield* chat.hand)?.waiting_since).toBeNull()
      expect(yield* chat.notes).toEqual([isBack(chat.messageId())])
      yield* chat.takesNote
      yield* chat.save({ failsWith: "offline" })
      expect(yield* sweep(after("20 minutes"))).toEqual([])
      expect(yield* chat.notes).toEqual([])
    }),
  )

  it.live("does not go on when the agent tried again and the laptop answered, but does after another tool", () =>
    Effect.gen(function* () {
      const device = yield* laptop
      yield* device.comesBack(new Date(start - 60_000 * 10))
      const chat = yield* chatOn(device)
      yield* chat.save({ failsWith: "lineDropped", thenRuns: "shell" })
      expect(yield* sweep(after("10 minutes"))).toEqual([])
      yield* chat.save({ failsWith: "lineDropped", thenRuns: "todowrite" })
      expect(yield* sweep(after("10 minutes"))).toEqual([chat.sessionId])
    }),
  )

  it.live("is saved, and goes on, also when its messages have a zero byte and half an emoji", () =>
    Effect.gen(function* () {
      const device = yield* laptop
      yield* device.comesBack(new Date(start - 60_000 * 10))
      const chat = yield* chatOn(device)
      yield* chat.save({ failsWith: "offline", says: "zero \u0000 and half \ud83d" })
      expect(yield* sweep(after("10 minutes"))).toEqual([chat.sessionId])
    }),
  )

  it.live("is saved when its mark cannot be stored", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const device = yield* laptop
      const chat = yield* chatOn(device)
      yield* database.db.execute(
        sql`create function refuse_mark() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$`,
      )
      yield* database.db.execute(
        sql`create trigger refuse_mark before update of waiting_since on session_hand for each row
          when (new.waiting_since is not null) execute function refuse_mark()`,
      )
      yield* chat
        .save({ failsWith: "offline" })
        .pipe(Effect.ensuring(database.db.execute(sql`drop function refuse_mark() cascade`).pipe(Effect.orDie)))
      const saved = yield* database.db
        .select({ seq: Database.Schema.agent_session.sync_seq })
        .from(Database.Schema.agent_session)
        .where(eq(Database.Schema.agent_session.id, chat.sessionId))
      expect(saved).toEqual([{ seq: 1 }])
      expect((yield* chat.hand)?.waiting_since).toBeNull()
    }),
  )

  it.live("a note that no brain took in 24 hours starts nothing any more", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const device = yield* laptop
      yield* device.comesBack(new Date(start - 60_000 * 10))
      const chat = yield* chatOn(device)
      yield* chat.save({ failsWith: "offline" })
      yield* sweep(after("10 minutes"))
      const waiting = Effect.map(DeviceWaits.brainsToWake(database), (rows) =>
        rows.some((brain) => brain.id === chat.brainId),
      )
      yield* sweep(after("20 hours"))
      expect(yield* waiting).toBe(true)
      yield* sweep(after("26 hours"))
      expect(yield* waiting).toBe(false)
      expect(yield* chat.notes).toEqual([{ ...isBack(chat.messageId()), continues: false }])
    }),
  )

  it.live("a brain that takes its note a day late, before the next sweep, starts nothing", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const device = yield* laptop
      yield* device.comesBack(new Date(start - 60_000 * 10))
      const chat = yield* chatOn(device)
      yield* chat.save({ failsWith: "offline" })
      yield* sweep(after("10 minutes"))
      expect(yield* notesFor(device, chat)).toEqual([true])
      const notes = Database.Schema.session_note
      yield* database.db
        .update(notes)
        .set({ created_at: sql`${notes.created_at} - interval '25 hours'` })
        .where(eq(notes.session_id, chat.sessionId))
      expect(yield* notesFor(device, chat)).toEqual([false])
    }),
  )

  it.live("a start that waits for its brain or its laptop ends when the space loses the laptop", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const device = yield* laptop
      yield* device.comesBack(new Date(start - 60_000 * 10))
      const started = yield* chatOn(device)
      yield* started.save({ failsWith: "offline" })
      expect(yield* sweep(after("10 minutes"))).toEqual([started.sessionId])
      const waiting = yield* chatOn(device)
      yield* waiting.save({ at: after("10 minutes"), failsWith: "offline" })
      const shared = Database.Schema.device_space
      yield* database.transaction((transaction) =>
        DeviceRemoval.unshare(transaction, eq(shared.device_id, device.deviceId)),
      )
      expect(yield* notesFor(device, started)).toEqual([])
      expect(yield* sweep(after("15 minutes"))).toEqual([])
      yield* database.db.insert(shared).values({ device_id: device.deviceId, space_id: device.owner.spaceId })
      expect(yield* sweep(after("16 minutes"))).toEqual([])
    }),
  )

  it.live("a laptop that gave no answer is awake only when its line outlives the silence, or another one opens", () =>
    Effect.gen(function* () {
      const device = yield* laptop
      yield* device.comesBack(new Date(start - 60_000 * 10))
      const asleep = yield* chatOn(device)
      yield* asleep.save({ failsWith: "noAnswer" })
      expect(yield* sweep(after("2 minutes"))).toEqual([])
      yield* device.goesOffline
      expect(yield* sweep(after("10 minutes"))).toEqual([])
      yield* device.comesBack(after("1 hour"))
      expect(yield* sweep(after("63 minutes"))).toEqual([asleep.sessionId])
      const awake = yield* chatOn(device)
      yield* awake.save({ at: after("70 minutes"), failsWith: "lostDuringCall" })
      expect(yield* sweep(after("72 minutes"))).toEqual([])
      expect(yield* sweep(after("73 minutes"))).toEqual([awake.sessionId])
    }),
  )

  it.live("goes on after a command that was running when the laptop went away", () =>
    Effect.gen(function* () {
      const device = yield* laptop
      yield* device.comesBack(new Date(start - 60_000 * 10))
      const chat = yield* chatOn(device)
      yield* chat.save({ failsWith: "lineDropped", wasRunning: true })
      expect(yield* sweep(after("10 minutes"))).toEqual([chat.sessionId])
    }),
  )

  it.live("does not go on when a newer message of the person is here already and its save is not finished", () =>
    Effect.gen(function* () {
      const device = yield* laptop
      yield* device.comesBack(new Date(start - 60_000 * 10))
      const chat = yield* chatOn(device)
      yield* chat.save({ failsWith: "offline" })
      const found = yield* Ref.make<ReadonlyArray<Session.ID>>([])
      yield* chat.writes({
        at: after("2 minutes"),
        beforeCommit: Effect.flatMap(sweep(after("10 minutes")), (started) => Ref.set(found, started)),
      })
      expect(yield* Ref.get(found)).toEqual([])
      expect(yield* chat.notes).toEqual([])
      expect(yield* chat.hand).toMatchObject({ waiting_since: null, continued_at: [] })
    }),
  )

  it.live("case 5: does not go on while the laptop is awake for less than a minute", () =>
    Effect.gen(function* () {
      const device = yield* laptop
      const chat = yield* chatOn(device)
      yield* chat.save({ failsWith: "offline" })
      yield* device.comesBack(after("10 minutes"))
      // oxlint-disable-next-line ren/no-comments -- It sleeps again after some seconds. Ren hears of it only after 90 seconds of silence, and until then the device looks online.
      expect(yield* sweep(new Date(after("10 minutes").getTime() + 99_000))).toEqual([])
      yield* device.goesOffline
      expect(yield* sweep(after("13 minutes"))).toEqual([])
      yield* device.comesBack(after("14 minutes"))
      expect(yield* sweep(after("16 minutes"))).toEqual([])
      expect(yield* sweep(after("17 minutes"))).toEqual([chat.sessionId])
    }),
  )

  it.live("case 4: does not go on by itself after 24 hours", () =>
    Effect.gen(function* () {
      const device = yield* laptop
      const chat = yield* chatOn(device)
      yield* chat.save({ failsWith: "offline" })
      yield* device.comesBack(after("10 minutes"))
      expect(yield* sweep(after("25 hours"))).toEqual([])
    }),
  )

  it.live("case 6: goes on by itself at most 3 times in 24 hours, then waits for a person", () =>
    Effect.gen(function* () {
      const device = yield* laptop
      const chat = yield* chatOn(device)
      yield* device.comesBack(new Date(start - 60_000 * 10))
      const turns = [0, 1, 2, 3, 4]
      const started = yield* Effect.forEach(turns, (turn) =>
        Effect.gen(function* () {
          const at = after(Duration.minutes(turn * 5))
          yield* chat.writes({ at, failsWith: "offline" })
          const found = yield* sweep(new Date(at.getTime() + 180_000))
          yield* chat.takesNote
          return found.length
        }),
      )
      expect(started).toEqual([1, 1, 1, 0, 0])
      yield* chat.writes({ at: after("23 hours"), failsWith: "offline" })
      expect(yield* sweep(after("24 hours"))).toEqual([])
      expect(yield* sweep(after(Duration.minutes(24 * 60 + 3)))).toEqual([chat.sessionId])
    }),
  )

  it.live(
    "cases 3, 8 and 9: a new message, a stop, a turn that failed or still runs, and an archive leave nothing to continue",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const device = yield* laptop
        yield* device.comesBack(new Date(start - 60_000 * 10))
        const chat = yield* chatOn(device)
        const waits = Effect.map(chat.hand, (hand) => Boolean(hand?.waiting_since))
        yield* chat.save({ failsWith: "offline", isRunning: true })
        expect(yield* waits).toBe(false)
        yield* chat.save({ failsWith: "offline" })
        expect(yield* waits).toBe(true)
        yield* chat.save({ failsWith: "offline", outcome: "interrupted" })
        expect(yield* waits).toBe(false)
        yield* chat.save({ failsWith: "offline", outcome: "failed" })
        expect(yield* waits).toBe(false)
        yield* chat.save({ failsWith: "noHand" })
        expect(yield* waits).toBe(false)
        yield* chat.save({ failsWith: "lineDropped" })
        expect(yield* waits).toBe(true)
        yield* chat.writes({ at: after("2 minutes") })
        expect(yield* waits).toBe(false)
        yield* chat.writes({ at: after("3 minutes"), failsWith: "offline" })
        yield* database.db
          .update(Database.Schema.agent_session)
          .set({ archived_at: new Date() })
          .where(eq(Database.Schema.agent_session.id, chat.sessionId))
        expect(yield* sweep(after("10 minutes"))).toEqual([])
        yield* chat.save({ at: after("3 minutes"), failsWith: "offline" })
        expect(yield* waits).toBe(false)
      }),
  )

  it.live("cases 12 and 17: a chat that has a new hand, or whose laptop is gone for its space, does not go on", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const device = yield* laptop
      yield* device.comesBack(new Date(start - 60_000 * 10))
      const chat = yield* chatOn(device)
      yield* chat.save({ failsWith: "offline" })
      const at = after("5 minutes")
      yield* device.update({ removed_at: at })
      expect(yield* sweep(at)).toEqual([])
      yield* device.update({ removed_at: null })
      yield* Seed.updateMachine(chat.brainId, { phase: "stopped" })
      expect(yield* sweep(at)).toEqual([])
      yield* Seed.updateMachine(chat.brainId, { phase: "ready" })
      yield* database.db
        .delete(Database.Schema.device_space)
        .where(eq(Database.Schema.device_space.device_id, device.deviceId))
      expect(yield* sweep(at)).toEqual([])
      yield* database.db
        .insert(Database.Schema.device_space)
        .values({ device_id: device.deviceId, space_id: device.owner.spaceId })
      yield* database.db.update(hands).set({ state: "leaving" }).where(eq(hands.session_id, chat.sessionId))
      yield* chat.use(after("4 minutes"))
      yield* chat.save({ failsWith: "offline" })
      expect(yield* sweep(at)).toEqual([])
    }),
  )

  it.live("case 16: a chat whose laptop fell asleep right after the switch to it waits for the laptop", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const device = yield* laptop
      const chat = yield* chatOn(device)
      yield* chat.save()
      yield* database.db.update(hands).set({ state: "leaving" }).where(eq(hands.session_id, chat.sessionId))
      yield* chat.use(after("4 minutes"))
      yield* chat.writes({ at: after("5 minutes"), failsWith: "offline" })
      yield* device.comesBack(after("10 minutes"))
      expect(yield* sweep(after("13 minutes"))).toEqual([chat.sessionId])
    }),
  )

  it.live("case 18: a chat on the laptop of a teammate goes on without its owner", () =>
    Effect.gen(function* () {
      const device = yield* laptop
      const teammate = yield* Seed.user()
      const chat = yield* chatOn({ ...device, owner: { ...device.owner, createdBy: teammate.id } })
      yield* chat.save({ failsWith: "offline" })
      yield* device.comesBack(after("10 minutes"))
      expect(yield* sweep(after("13 minutes"))).toEqual([chat.sessionId])
    }),
  )

  it.live(
    "case 7: of several runs of one schedule only the newest goes on, and the others end as skipped for good",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const device = yield* laptop
        yield* device.comesBack(new Date(start - 60_000 * 10))
        const scheduleId = yield* scheduleFor(device)
        const run = Effect.fnUntraced(function* (scheduledAt: Date, turn: Turn = {}) {
          const chat = yield* chatOn(device)
          yield* database.db.insert(Database.Schema.schedule_run).values({
            id: ScheduleRun.ID.create(),
            schedule_id: scheduleId,
            scheduled_at: scheduledAt,
            trigger: "timed",
            status: "started",
            session_id: chat.sessionId,
            message_id: chat.messageId(),
          })
          yield* chat.save({ failsWith: "offline", ...turn })
          return chat
        })
        const finished = yield* run(after("-1 minute"), { thenRuns: "shell" })
        const oldest = yield* run(after(0))
        const older = yield* run(after("1 minute"))
        const newest = yield* run(after("2 minutes"))
        expect(yield* sweep(after("5 minutes"))).toEqual([newest.sessionId])
        yield* Effect.forEach([oldest, older], (chat) => chat.save({ failsWith: "offline" }))
        expect(yield* sweep(after("6 minutes"))).toEqual([])
        const ended = yield* database.db
          .select({
            sessionId: Database.Schema.schedule_run.session_id,
            status: Database.Schema.schedule_run.status,
            reason: Database.Schema.schedule_run.reason,
            error: Database.Schema.schedule_run.error,
          })
          .from(Database.Schema.schedule_run)
          .where(eq(Database.Schema.schedule_run.schedule_id, scheduleId))
        const skipped = ["skipped", null, "skipped: Studio was offline"]
        const endOf = (sessionId: Session.ID) =>
          ended.flatMap((run) => (run.sessionId === sessionId ? [run.status, run.reason, run.error] : []))
        expect([finished, oldest, older, newest].map((chat) => endOf(chat.sessionId))).toEqual([
          ["started", null, null],
          skipped,
          skipped,
          ["started", null, null],
        ])
      }),
  )

  it.live("an old run whose save comes after the newest run went on ends as skipped", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const device = yield* laptop
      yield* device.comesBack(new Date(start - 60_000 * 10))
      const scheduleId = yield* scheduleFor(device)
      const runs = Database.Schema.schedule_run
      const scheduled = Effect.fnUntraced(function* (at: Date) {
        const chat = yield* chatOn(device)
        yield* database.db.insert(runs).values({
          id: ScheduleRun.ID.create(),
          schedule_id: scheduleId,
          scheduled_at: at,
          trigger: "timed",
          status: "started",
          session_id: chat.sessionId,
          message_id: chat.messageId(),
        })
        return chat
      })
      const older = yield* scheduled(after(0))
      const newest = yield* scheduled(after("1 minute"))
      yield* newest.save({ at: after("1 minute"), failsWith: "offline" })
      const found = yield* Ref.make<ReadonlyArray<Session.ID>>([])
      yield* older.save({
        failsWith: "offline",
        beforeCommit: Effect.flatMap(sweep(after("5 minutes")), (started) => Ref.set(found, started)),
      })
      expect(yield* Ref.get(found)).toEqual([newest.sessionId])
      yield* newest.takesNote
      expect(yield* sweep(after("6 minutes"))).toEqual([])
      const saved = yield* database.db
        .select({ status: runs.status })
        .from(runs)
        .where(eq(runs.session_id, older.sessionId))
      expect(saved).toEqual([{ status: "skipped" }])
      yield* older.writes({ at: after("7 minutes"), failsWith: "offline" })
      expect(yield* sweep(after("10 minutes"))).toEqual([older.sessionId])
    }),
  )

  it.live("a person's own message in the chat of an old run goes on beside the newest run", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const device = yield* laptop
      yield* device.comesBack(new Date(start - 60_000 * 10))
      const scheduleId = yield* scheduleFor(device)
      const run = Effect.fnUntraced(function* (scheduledAt: Date, turn: Turn) {
        const chat = yield* chatOn(device)
        yield* database.db.insert(Database.Schema.schedule_run).values({
          id: ScheduleRun.ID.create(),
          schedule_id: scheduleId,
          scheduled_at: scheduledAt,
          trigger: "timed",
          status: "started",
          session_id: chat.sessionId,
          message_id: chat.messageId(),
        })
        yield* chat.save(turn)
        return chat
      })
      const older = yield* run(after(0), {})
      yield* older.writes({ at: after("1 minute"), failsWith: "offline" })
      const newest = yield* run(after("2 minutes"), { failsWith: "offline" })
      expect((yield* sweep(after("5 minutes"))).toSorted()).toEqual([older.sessionId, newest.sessionId].toSorted())
      const runs = yield* database.db
        .select({ status: Database.Schema.schedule_run.status })
        .from(Database.Schema.schedule_run)
        .where(eq(Database.Schema.schedule_run.schedule_id, scheduleId))
      expect(runs).toEqual([{ status: "started" }, { status: "started" }])
    }),
  )

  it.live("case 11: a chat that moves does not go on at the laptop first, and waits again when the move failed", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const device = yield* laptop
      const chat = yield* chatOn(device)
      yield* chat.save({ failsWith: "offline" })
      yield* device.comesBack(after("10 minutes"))
      const [hand] = yield* database.db.select({ id: hands.id }).from(hands).where(eq(hands.session_id, chat.sessionId))
      if (!hand) return yield* Effect.die(new Error("The chat has no hand"))
      yield* database.db.insert(moves).values({
        id: SessionFiles.MoveID.create(),
        session_id: chat.sessionId,
        from_hand_id: hand.id,
        to_hand: { placement: "none" },
        files: "leave",
        asker: { type: "person", userId: device.owner.createdBy },
      })
      expect(yield* sweep(after("13 minutes"))).toEqual([])
      yield* database.db
        .update(moves)
        .set({ failure: "The laptop did not answer.", failed_at: after("13 minutes") })
        .where(eq(moves.session_id, chat.sessionId))
      expect(yield* sweep(after("14 minutes"))).toEqual([chat.sessionId])
    }),
  )
})
