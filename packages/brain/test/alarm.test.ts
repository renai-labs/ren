import { expect, test } from "bun:test"
import { SessionID } from "@opencode/schema/session-id"
import { testEffect } from "@ren/executor/testing"
import { OpenCodeSync } from "@ren/opencode-transcript/opencode-sync"
import { Session } from "@ren/schema/session"
import {
  Clock,
  Context,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Queue,
  Ref,
  Scope,
  Stream,
} from "effect"
import { FetchHttpClient } from "effect/http"
import { TestClock } from "effect/testing"
import { Brain } from "../src/brain.js"
import { ChatSettings } from "../src/chat-settings.js"
import { CurrentToken } from "../src/current-token.js"
import { DurableObjectScheduler } from "../src/durable-object/scheduler.js"
import { Fence } from "../src/fence.js"
import { HandConnections } from "../src/hand/connections.js"
import { Harness } from "../src/harness/harness.js"
import { Holds } from "../src/holds.js"
import { OpenCodeChat } from "../src/harness/opencode/chat.js"
import { OpenCodeServer } from "../src/harness/opencode/server.js"
import { HotReload } from "../src/hot-reload.js"
import { Jobs } from "../src/jobs.js"
import { ModelCatalog } from "../src/model-catalog.js"
import { Reconcile } from "../src/reconcile.js"
import { Restore } from "../src/restore.js"
import { Scheduler } from "../src/scheduler.js"
import { Stop } from "../src/stop.js"
import { Sync } from "../src/sync.js"
import { BrainTest } from "./lib/brain.js"
import { ModelsTest } from "./lib/models.js"
import { TestSettings } from "./lib/settings.js"
import { Shared } from "./lib/shared.js"
import { TestToken } from "./lib/token.js"

const it = testEffect(Layer.empty)

const restart = Effect.fnUntraced(function* (
  times: Readonly<Record<string, number>>,
  options: { readonly keepsHarnessOpen?: boolean; readonly keepAwake?: HandConnections.Interface["keepAwake"] } = {},
) {
  const events: Array<string> = []
  const current: {
    snapshots: Effect.Success<Harness.Instance["sessions"]>
    alarm: number | null
    reading: Effect.Effect<void>
    check: Effect.Effect<void, OpenCodeSync.SyncError>
    pulls: number
    unavailable: boolean
    steps: Array<Effect.Effect<OpenCodeSync.Step, OpenCodeSync.SyncError>>
  } = { snapshots: [], alarm: null, reading: Effect.void, steps: [], check: Effect.void, pulls: 0, unavailable: false }
  const fetch = () => Promise.resolve(new Response(null))
  const refused = (what: string) => Effect.die(new Error(`the check-up must not ${what}`))
  const instance: Harness.Instance = {
    fetch,
    chat: OpenCodeChat.make(
      {
        fetch,
        client: yield* OpenCodeServer.client(fetch),
        interrupt: () => refused("interrupt through the chat"),
        undo: () => refused("undo files"),
        redo: () => refused("redo files"),
        leaveMove: () => Effect.void,
        models: refused("read models"),
        shells: () => refused("read shells"),
        agents: () => refused("read agents"),
        skills: () => refused("read skills"),
        commands: () => refused("read commands"),
        findFiles: () => refused("search files"),
        environment: () => refused("reach the environment"),
        git: () => refused("reach git"),
        activate: () => refused("activate sessions"),
        chats: Option.none(),
      },
      Effect.succeed({ endpoints: [] }),
      Stream.empty,
    ),
    configure: () => refused("configure models"),
    start: () => refused("start sessions"),
    transcript: {
      has: () => refused("read transcripts"),
      start: () => refused("start sessions"),
      restore: () => refused("restore"),
      addNote: () => refused("add notes"),
      stopping: () => refused("stop chats"),
      isStopped: () => refused("look at a chat"),
      isWorking: () => refused("look at a chat"),
      stop: () => refused("stop a chat"),
      resume: () => refused("continue a chat"),
      unload: () => refused("unload a chat"),
      drop: () => refused("drop chats"),
      removeFolder: () => refused("remove folders"),
    },
    send: () => refused("send messages"),
    setModel: () => refused("set models"),
    sessions: Effect.suspend(() => current.reading.pipe(Effect.andThen(Effect.sync(() => current.snapshots)))),
    continueTurns: Effect.sync(() => void events.push("continue")),
    needsRecovery: false,
    changes: Stream.empty,
    configuration: refused("read the configuration"),
    refreshModels: Effect.void,
    onTurn: () => refused("watch turns"),
  }
  const services = yield* Layer.build(
    Layer.effectDiscard(Jobs.start).pipe(
      Layer.provideMerge(Restore.layer),
      Layer.provideMerge(Reconcile.layer),
      Layer.provideMerge(
        Layer.mergeAll(
          ChatSettings.layer,
          ModelCatalog.layer,
          Holds.layer,
          CurrentToken.layer(undefined).pipe(Layer.provideMerge(Fence.layer), Layer.provide(FetchHttpClient.layer)),
          Brain.activityLayer,
          DurableObjectScheduler.layer({
            getAlarm: () => Promise.resolve(current.alarm),
            setAlarm: (at: number | Date) => Promise.resolve(void (current.alarm = Number(at))),
            deleteAlarm: () => Promise.resolve(void (current.alarm = null)),
          }),
          Harness.layer(
            Effect.acquireRelease(
              Effect.sync(() => {
                events.push(`open, alarm ${current.alarm}`)
                return instance
              }),
              () => Effect.sync(() => events.push("close")),
            ),
          ),
          options.keepAwake
            ? Layer.succeed(
                HandConnections.Service,
                HandConnections.Service.of({
                  connect: () => refused("connect to a hand"),
                  answers: () => refused("ask a hand"),
                  release: () => refused("release a hand"),
                  drop: () => refused("drop a hand"),
                  checkpoint: () => refused("copy files"),
                  reset: refused("reset the hands"),
                  keepAwake: options.keepAwake,
                  lost: HandConnections.makeLost(),
                }),
              )
            : Layer.empty,
          Layer.effect(
            Sync.Service,
            Sync.make(
              Option.some({
                step: () => Effect.suspend(() => current.steps.shift() ?? Effect.succeed({ drained: true })),
                check: Effect.suspend(() => current.check),
                turns: Effect.succeed([]),
                hasAside: Effect.succeed(false),
                isTurnSaved: () => Effect.succeed(true),
                restore: () => Effect.void,
                beforeMigration: Effect.void,
                afterMigration: Effect.void,
              }),
            ),
          ),
          Layer.succeed(
            HotReload.Service,
            HotReload.Service.of({
              pull: Effect.sync(() => {
                current.pulls++
                return !current.unavailable
              }),
              ensureChat: () => Effect.succeed(true),
            }),
          ),
          Layer.succeed(
            Brain.Info,
            Brain.Info.of({
              brainId: TestToken.brain,
              generation: 1,
              version: "test",
              keepsHarnessOpen: options.keepsHarnessOpen ?? false,
              nextAlarm: Effect.sync(() => Option.fromNullishOr(current.alarm)),
              vars: {
                BRAIN_PUBLIC_KEYS: TestToken.publicKeys,
                REN_BRAIN_GENERATION: 1,
                PULL_INTERVAL_MS: 30_000,
                OPENCODE_CONFIG: "{}",
                ALARM_INTERVAL_MS: 30_000,
                PARK_AFTER_MS: 600_000,
                CHAT_IDLE_MS: 120_000,
                CHAT_HEARTBEAT_MS: 15_000,
              },
            }),
          ),
        ).pipe(Layer.provideMerge(ModelsTest.storage(new Map([[Scheduler.storedTimesKey, JSON.stringify(times)]])))),
      ),
    ),
  )
  const harness = Context.get(services, Harness.Service)
  yield* Ref.set(Context.get(services, Brain.Activity).pulledAt, Option.some(yield* DateTime.now))
  yield* Effect.addFinalizer(() => harness.close)
  // oxlint-disable-next-line ren/no-comments -- The jobs that are due run to their end: each step of theirs is a resolved promise, with no real wait.
  const settled = Effect.repeat(TestClock.adjust(0), { times: 50 })
  const scheduler = Context.get(services, Scheduler.Service)
  const fire = Effect.sync(() => (current.alarm = null)).pipe(
    Effect.andThen(Context.get(services, DurableObjectScheduler.Alarm).fired),
  )
  return {
    events,
    current,
    harness,
    scheduler,
    services,
    settled,
    fire,
    fence: Context.get(services, Fence.Service),
    settings: Context.get(services, ChatSettings.Service),
    checkUp: Brain.checkUpNow.pipe(Effect.provide(services), Effect.andThen(settled)),
    acquire: Brain.acquire.pipe(Effect.provide(services)),
    // oxlint-disable-next-line ren/no-comments -- What Cloudflare does when the time of the alarm comes.
    alarm: Effect.suspend(() => TestClock.setTime(current.alarm ?? 0)).pipe(
      Effect.andThen(fire),
      Effect.andThen(settled),
    ),
    session: (fields: Partial<Effect.Success<Harness.Instance["sessions"]>[number]> = {}) => ({
      id: "root",
      root: true,
      progress: "0",
      background: false,
      seq: 0,
      active: false,
      inbox: [],
      unfinished: false,
      isStopped: false,
      questionAgeMs: undefined,
      resend: (id: string) => Effect.sync(() => void events.push(`resend:${id}`)),
      interrupt: Effect.sync(() => void events.push("interrupt")),
      ended: Effect.void,
      ...fields,
    }),
  }
})

const setup = restart({}).pipe(Effect.tap((brain) => Ref.set(Context.get(brain.services, Brain.Activity).dirty, true)))

it.effect("the first check-up after a crash covers changes before the debounce and respects a stored retry", () =>
  Effect.gen(function* () {
    const first = yield* restart({ reconcile: 30_000 })
    first.current.steps = [Effect.succeed({ drained: true })]
    yield* first.alarm
    expect(first.current.steps).toHaveLength(0)
    const retry = yield* restart({ reconcile: 60_000, save: 150_000 })
    retry.current.steps = [Effect.succeed({ drained: true })]
    yield* retry.alarm
    expect(retry.current.steps).toHaveLength(1)
  }),
)

it.effect("a stop whose turn ends during the save does not say that everything is saved", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    yield* Effect.scoped(brain.harness.get)
    brain.current.snapshots = [brain.session({ active: true, ended: Effect.never })]
    brain.current.steps = [
      Effect.sync(() => {
        brain.current.snapshots = [brain.session()]
        return { drained: true }
      }),
    ]
    const stopping = yield* Effect.forkChild(Stop.stop("shutdown").pipe(Effect.provide(brain.services)))
    yield* TestClock.adjust("20 seconds")
    expect(yield* Fiber.join(stopping)).toEqual({ drained: false })
  }),
)

it.effect("a check-up of an idle brain closes the harness and leaves no alarm", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    brain.current.snapshots = [brain.session()]
    yield* brain.checkUp
    expect(brain.events).toEqual(["open, alarm 30000", "close"])
    expect(yield* brain.harness.state).toEqual({ isOpen: false, holders: 0 })
    expect(brain.current.alarm).toBeNull()
  }),
)

it.effect("a pull holding the idle harness delays closing by one check-up", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* brain.harness.get
        yield* brain.checkUp
        expect((yield* brain.harness.state).isOpen).toBe(true)
      }),
    )
    yield* brain.alarm
    expect(yield* brain.harness.state).toEqual({ isOpen: false, holders: 0 })
    expect(brain.current.alarm).toBeNull()
  }),
)

it.effect("a process boot holder keeps the harness open without polling for an idle close", () =>
  Effect.gen(function* () {
    const brain = yield* restart({}, { keepsHarnessOpen: true })
    const activity = Context.get(brain.services, Brain.Activity)
    yield* brain.harness.get.pipe(Scope.provide(activity.boot))
    yield* brain.checkUp
    expect(yield* Context.get(brain.services, Brain.CheckUp).checkUp).toBe(Scheduler.whenTriggered)
    expect((yield* brain.harness.state).isOpen).toBe(true)
  }),
)

it.effect("while a command runs on a person's computer after its turn, the check-up comes again, and then stops", () =>
  Effect.gen(function* () {
    const chat = Session.ID.create()
    const asked: Array<number> = []
    const brain = yield* restart(
      {},
      {
        keepsHarnessOpen: true,
        keepAwake: (working) =>
          Effect.sync(() => asked.push(working.background.size)).pipe(Effect.as(working.background.size > 0)),
      },
    )
    yield* brain.harness.get.pipe(Scope.provide(Context.get(brain.services, Brain.Activity).boot))
    brain.current.snapshots = [brain.session({ id: chat, background: true })]
    yield* brain.checkUp
    yield* Effect.repeat(brain.alarm, { times: 4 })
    expect(asked).toEqual([1, 1, 1, 1, 1, 1])
    brain.current.snapshots = [brain.session({ id: chat })]
    yield* brain.alarm
    expect(yield* Context.get(brain.services, Brain.CheckUp).checkUp).toBe(Scheduler.whenTriggered)
  }),
)

it.effect("while a turn runs, the alarm comes every 30 seconds and the harness stays open", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    brain.current.snapshots = [brain.session(), brain.session({ id: "child", root: false, active: true })]
    yield* brain.checkUp
    const alarms = yield* Effect.forEach(Array.from({ length: 40 }), () =>
      brain.alarm.pipe(Effect.andThen(Effect.sync(() => brain.current.alarm))),
    )
    expect(alarms).toEqual(alarms.map((_, index) => (index + 2) * 30_000))
    expect(brain.events).toEqual(["open, alarm 30000"])
    brain.current.snapshots = [brain.session()]
    yield* brain.alarm
    expect([brain.events.at(-1), brain.current.alarm]).toEqual(["close", null])
  }),
)

it.effect("a question that nobody answers is stopped, a queued message starts, and the check-up comes again", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    brain.current.snapshots = [
      brain.session({ active: true, questionAgeMs: 600_000 }),
      brain.session({
        id: "queued",
        inbox: [
          { id: "first", type: "user" },
          { id: "second", type: "user" },
        ],
      }),
    ]
    yield* brain.checkUp
    expect(brain.events.slice(1)).toEqual(["interrupt", "resend:first"])
    expect(brain.current.alarm).toBe(30_000)
  }),
)

it.effect("a turn that was cut off is continued at each check-up until it runs or ends", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    brain.current.snapshots = [brain.session({ unfinished: true })]
    yield* brain.checkUp
    yield* brain.alarm
    expect(brain.events.slice(1)).toEqual(["continue", "continue"])
    expect(brain.current.alarm).toBe(60_000)
  }),
)

it.effect(
  "recovery waits for Ren to confirm the generation and which disk is current, and never runs after retirement",
  () =>
    Effect.gen(function* () {
      const brain = yield* setup
      brain.current.snapshots = [brain.session({ unfinished: true })]
      brain.current.unavailable = true
      yield* brain.checkUp
      expect(brain.events).not.toContain("continue")
      brain.current.unavailable = false
      brain.current.check = Effect.fail(unavailable)
      yield* brain.checkUp
      expect(brain.events).not.toContain("continue")
      yield* brain.fence.retire("old generation")
      brain.current.check = Effect.void
      yield* brain.checkUp
      expect(brain.events).not.toContain("continue")
    }),
)

it.effect("an archived chat runs nothing: its turn stops, and its queued message and cut-off turn stay", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    const chat = (id: string) => ({ id: Session.ID.make(id), agent: null, archived: true })
    yield* brain.settings.save(TestSettings.layers(), [chat("ses_running"), chat("ses_queued"), chat("ses_cut")])
    brain.current.snapshots = [
      brain.session({ id: "ses_running", active: true }),
      brain.session({ id: "ses_queued", inbox: [{ id: "first", type: "user" }] }),
      brain.session({ id: "ses_cut", unfinished: true }),
    ]
    yield* brain.checkUp
    expect(brain.events.slice(1)).toEqual(["interrupt"])
  }),
)

it.effect("a brain that Ren retired stops its turns, starts none, and does not open a closed harness", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    brain.current.snapshots = [
      brain.session({ active: true }),
      brain.session({ id: "queued", inbox: [{ id: "first", type: "user" }] }),
    ]
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* brain.harness.get
        yield* brain.fence.retire("replaced")
        yield* brain.settled
        expect(brain.events.slice(1)).toEqual(["interrupt"])
      }),
    )
    brain.current.snapshots = []
    yield* brain.checkUp
    const before = brain.events.length
    yield* brain.checkUp
    expect(brain.events.slice(before)).toEqual([])
  }),
)

it.effect("a check-up leaves the running turns of a brain that stops to the stop, which names them", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    brain.current.snapshots = [brain.session({ active: true })]
    yield* brain.checkUp
    yield* brain.fence.close("moving")
    yield* brain.checkUp
    expect(brain.events).not.toContain("interrupt")
    yield* brain.fence.retire("moved")
    yield* brain.checkUp
    expect(brain.events).toContain("interrupt")
  }),
)

it.effect("retirement releases the boot holder after interrupting its turns and closes the harness", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    const scope = Context.get(brain.services, Brain.Activity).boot
    yield* brain.harness.get.pipe(Scope.provide(scope))
    brain.current.snapshots = [brain.session({ active: true })]
    yield* brain.fence.retire("replaced")
    yield* brain.settled
    expect(brain.events.slice(1)).toEqual(["interrupt", "close"])
    expect(yield* brain.harness.state).toEqual({ isOpen: false, holders: 0 })
  }),
)

it.effect("a request sets the alarm before it opens the harness, and only the alarm starts a queued message", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    brain.current.snapshots = [brain.session({ inbox: [{ id: "waits", type: "user" }] })]
    yield* Effect.scoped(brain.acquire)
    yield* brain.settled
    expect(brain.events).toEqual(["open, alarm 30000"])
    expect(brain.current.alarm).toBe(30_000)
    yield* brain.alarm
    expect(brain.events.slice(1)).toEqual(["resend:waits"])
  }),
)

it.effect("a request that still uses the harness prevents an idle close", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    yield* brain.acquire
    yield* brain.settled
    yield* brain.alarm
    expect(brain.events).not.toContain("close")
    expect(brain.current.alarm).toBe(60_000)
    expect((yield* brain.harness.state).holders).toBe(1)
  }),
)

it.effect("a read that reopens a closed harness starts periodic pulls again", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    yield* brain.checkUp
    const before = brain.current.pulls
    yield* brain.acquire
    yield* brain.settled
    expect(brain.current.pulls).toBeGreaterThan(before)
    const after = brain.current.pulls
    yield* brain.alarm
    expect(brain.current.pulls).toBeGreaterThan(after)
  }),
)

it.effect("a request that comes and goes during a check-up keeps the alarm", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    const entered = yield* Deferred.make<void>()
    const released = yield* Deferred.make<void>()
    brain.current.snapshots = [brain.session()]
    brain.current.reading = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(released)))
    const checkUp = yield* Effect.forkChild(brain.checkUp)
    yield* Deferred.await(entered)
    yield* Effect.scoped(brain.acquire)
    yield* Deferred.succeed(released, undefined)
    yield* Fiber.join(checkUp)
    yield* brain.settled
    expect(brain.events).not.toContain("close")
    expect(brain.current.alarm).toBe(30_000)
  }),
)

it.effect("a request that was open when a check-up began and ends during it keeps the harness open", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    const entered = yield* Deferred.make<void>()
    const released = yield* Deferred.make<void>()
    const request = yield* Scope.make()
    yield* brain.acquire.pipe(Scope.provide(request))
    yield* brain.settled
    brain.current.reading = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(released)))
    const checkUp = yield* Effect.forkChild(brain.checkUp)
    yield* Deferred.await(entered)
    yield* Scope.close(request, Exit.void)
    yield* Deferred.succeed(released, undefined)
    yield* Fiber.join(checkUp)
    yield* brain.settled
    expect(brain.events).not.toContain("close")
    expect(brain.current.alarm).not.toBeNull()
  }),
)

it.effect("a close or archive while reading the session prevents dispatch", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    const id = Session.ID.create()
    brain.current.snapshots = [brain.session({ id, inbox: [{ id: "queued", type: "user" }] })]
    brain.current.reading = brain.settings.save(TestSettings.layers(), [{ id, agent: null, archived: true }])
    yield* brain.checkUp
    yield* brain.settings.save(TestSettings.layers(), [])
    yield* brain.acquire
    brain.current.reading = brain.fence.close("Shutting down")
    yield* brain.checkUp
    expect(brain.events.filter((event) => event.startsWith("resend:"))).toEqual([])
  }),
)

it.effect("two alarms that reconcile at once resend a queued prompt once and open one host", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    const entered = yield* Queue.unbounded<void>()
    const released = yield* Deferred.make<void>()
    brain.current.snapshots = [brain.session({ inbox: [{ id: "first", type: "user" }] })]
    yield* Effect.scoped(brain.acquire)
    yield* brain.settled
    yield* brain.harness.close
    brain.events.length = 0
    brain.current.reading = Queue.offer(entered, undefined).pipe(Effect.andThen(Deferred.await(released)))
    yield* TestClock.adjust("30 seconds")
    yield* Effect.all([brain.fire, brain.fire], { concurrency: "unbounded" })
    yield* Queue.take(entered)
    yield* brain.fire
    yield* Deferred.succeed(released, undefined)
    yield* brain.settled
    expect(brain.events).toEqual(["open, alarm 60000", "resend:first"])
  }),
)

it.effect("a save that hangs does not stop the check-ups", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    brain.current.steps = [Effect.never]
    brain.current.snapshots = [brain.session({ inbox: [{ id: "first", type: "user" }] })]
    yield* brain.checkUp
    yield* brain.alarm
    yield* brain.alarm
    expect(brain.events.filter((event) => event.startsWith("resend:"))).toHaveLength(3)
  }),
)

const unavailable = new OpenCodeSync.SyncError({ reason: "unavailable", message: "Ren is down" })

it.effect("periodic check-ups respect a pending save's backoff but a new change can save at once", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    brain.current.snapshots = [brain.session({ active: true })]
    const saved = yield* Deferred.make<void>()
    brain.current.steps = [
      Effect.succeed({ drained: false, throttledUntil: 120_000 }),
      Deferred.succeed(saved, undefined).pipe(Effect.as({ drained: true })),
    ]
    yield* brain.checkUp
    yield* brain.alarm
    yield* brain.alarm
    yield* brain.alarm
    expect(yield* Deferred.isDone(saved)).toBe(false)
    yield* brain.scheduler.trigger("save")
    yield* brain.settled
    expect(yield* Deferred.isDone(saved)).toBe(true)
  }),
)

it.effect("the end of a turn is saved when the harness closes, and does not wait for the limit of a running turn", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    brain.current.snapshots = [brain.session({ active: true })]
    const saved = yield* Deferred.make<void>()
    brain.current.steps = [
      Effect.succeed({ drained: false, throttledUntil: 300_000 }),
      Deferred.succeed(saved, undefined).pipe(Effect.as({ drained: true })),
    ]
    yield* brain.checkUp
    brain.current.snapshots = [brain.session()]
    yield* Ref.set(Context.get(brain.services, Brain.Activity).dirty, true)
    yield* brain.alarm
    expect(brain.events.at(-1)).toBe("close")
    expect(yield* Deferred.isDone(saved)).toBe(true)
  }),
)

it.effect("a failed save keeps its exponential backoff through periodic check-ups of a chat that keeps changing", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    brain.current.snapshots = [brain.session({ active: true })]
    const attempts: Array<number> = []
    brain.current.steps = Array.from({ length: 9 }, () =>
      Clock.currentTimeMillis.pipe(
        Effect.map((now) => {
          attempts.push(now)
          return { drained: false, failed: true }
        }),
      ),
    )
    yield* brain.checkUp
    const dirty = Context.get(brain.services, Brain.Activity).dirty
    yield* Ref.set(dirty, true).pipe(
      Effect.andThen(brain.alarm),
      Effect.repeat({ until: () => attempts.length === 9, times: 30 }),
    )
    expect(attempts).toHaveLength(9)
    expect((attempts.at(-1) ?? 0) - (attempts.at(-2) ?? 0)).toBeGreaterThanOrEqual(102_400)
  }),
)

test.each<[string, boolean, OpenCodeSync.Step, number | null]>([
  ["an idle brain after a step that is not drained", false, { drained: false }, 250],
  ["a closed harness with unsaved work", false, { drained: false, throttledUntil: 120_000 }, 30_000],
  ["an idle brain after a drained step", false, { drained: true }, null],
  ["unfinished work after a step that is not drained", true, { drained: false }, 250],
  ["unfinished work after the limit held a busy session", true, { drained: false, throttledUntil: 120_000 }, 30_000],
])("the alarm is set for the earliest of the next save and the next check-up: %s", (_name, unfinished, step, alarm) =>
  Effect.gen(function* () {
    const brain = yield* setup
    brain.current.snapshots = [brain.session({ unfinished })]
    brain.current.steps = [Effect.succeed(step)]
    yield* brain.checkUp
    expect(brain.current.alarm).toBe(alarm)
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise),
)

it.effect("the alarm stays set until everything is saved, also after the harness closed", () =>
  Effect.gen(function* () {
    const brain = yield* setup
    brain.current.snapshots = [brain.session()]
    brain.current.steps = [
      Effect.succeed({ drained: false }),
      Effect.fail(unavailable),
      Effect.succeed({ drained: true }),
    ]
    yield* brain.checkUp
    expect([brain.events.at(-1), brain.current.alarm]).toEqual(["close", 250])
    yield* brain.alarm
    expect(brain.current.alarm).toBeGreaterThanOrEqual(1000)
    yield* brain.alarm
    expect(brain.current.alarm).toBeNull()
    expect(brain.events).toEqual(["open, alarm 30000", "close"])
  }),
)

const opencode = testEffect(BrainTest.layer)

const question = {
  name: "question",
  input: { questions: [{ question: "Which one?", header: "Pick", options: [{ label: "A", description: "a" }] }] },
}

const closed = { isOpen: false, holders: 0 }

opencode.effect("a running child session and the root turn that reads its report keep the harness open", () =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.Service
    yield* brain.start()
    const child = yield* brain.opencode.session.create({
      id: SessionID.make(`${brain.id}_child`),
      parentID: SessionID.make(brain.id),
    })
    const script = Shared.stub().script({ hold: true })
    yield* brain.opencode.session.prompt({ sessionID: child.id, text: `child ${script.marker}` })
    yield* Effect.promise(() => script.called())
    expect(yield* brain.checkUp).toEqual(Duration.seconds(1))
    expect((yield* brain.state).isOpen).toBe(true)
    expect(Object.keys(yield* brain.opencode.session.active())).toEqual([child.id])
    script.release()
    yield* brain.opencode.experimental.session.wait({ sessionID: child.id })
    yield* brain.opencode.experimental.session.wait({ sessionID: SessionID.make(brain.id) })
    expect(yield* brain.checkUp).toBe(Scheduler.whenTriggered)
    expect(yield* brain.state).toMatchObject(closed)
  }),
)

opencode.effect("a question unanswered for the park time is interrupted, and then the harness closes", () =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.Service
    yield* brain.start()
    const connected = yield* Deferred.make<void>()
    const asked = yield* brain.opencode.event.subscribe().pipe(
      Stream.tap((event) => (event.type === "server.connected" ? Deferred.succeed(connected, undefined) : Effect.void)),
      Stream.filter((event) => event.type === "form.created"),
      Stream.runHead,
      Effect.forkChild,
    )
    yield* Deferred.await(connected)
    const script = Shared.stub().script({ tool: question })
    yield* brain.send(`ask ${script.marker}`)
    yield* Fiber.join(asked)
    const sessionID = SessionID.make(brain.id)
    yield* brain.checkUp
    yield* TestClock.adjust(1999)
    yield* brain.checkUp
    expect(Object.keys(yield* brain.opencode.session.active())).toEqual([sessionID])
    yield* TestClock.adjust(1)
    yield* brain.checkUp
    yield* brain.opencode.experimental.session.wait({ sessionID })
    yield* brain.checkUp
    expect(yield* brain.state).toMatchObject(closed)
    expect(
      (yield* brain.opencode.message.list({ sessionID, order: "asc" })).data.map((message) =>
        message.type === "idle" ? `idle:${message.outcome}` : message.type,
      ),
    ).toEqual(["user", "assistant", "idle:interrupted"])
    expect(script.calls).toHaveLength(1)
  }),
)

opencode.effect("a prompt queued behind a running turn runs after it, and the harness closes after both", () =>
  Effect.gen(function* () {
    const brain = yield* BrainTest.Service
    yield* brain.start()
    const first = Shared.stub().script({ hold: true, reply: "first answer" })
    const second = Shared.stub().script({ reply: "second answer" })
    yield* brain.send(`first ${first.marker}`)
    yield* Effect.promise(() => first.called())
    yield* brain.send(`second ${second.marker}`, { delivery: "queue" })
    yield* brain.checkUp
    first.release()
    yield* Effect.promise(() => second.called())
    const sessionID = SessionID.make(brain.id)
    yield* brain.opencode.experimental.session.wait({ sessionID })
    yield* brain.checkUp
    expect(yield* brain.state).toMatchObject(closed)
    expect(
      (yield* brain.opencode.message.list({ sessionID, order: "asc" })).data.flatMap((message) =>
        message.type === "assistant"
          ? message.content.flatMap((part) => (part.type === "text" ? [part.text] : []))
          : [],
      ),
    ).toEqual(["first answer", "second answer"])
    expect(second.calls).toHaveLength(1)
  }),
)
