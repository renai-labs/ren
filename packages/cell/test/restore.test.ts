import { expect } from "bun:test"
import { OpenCodeSync } from "@ren/opencode-transcript/opencode-sync"
import { OpenCodeFixtures } from "@ren/opencode-transcript/testing"
import { testEffect } from "@ren/executor/testing"
import { Session } from "@ren/schema/session"
import { Context, DateTime, Deferred, Effect, Fiber, FiberHandle, Layer, Option, Ref, Semaphore, Stream } from "effect"
import { Cell } from "../src/cell.js"
import { ChatSettings } from "../src/chat-settings.js"
import { Harness } from "../src/harness/harness.js"
import { OpenCodeChat } from "../src/harness/opencode/chat.js"
import { OpenCodeServer } from "../src/harness/opencode/server.js"
import { HotReload } from "../src/hot-reload.js"
import { Restore } from "../src/restore.js"
import { Sync } from "../src/sync.js"
import { TestToken } from "./lib/token.js"

const it = testEffect(Layer.empty)

const recorded = OpenCodeFixtures.recordings.flatMap((recording) => recording.chats).at(0)
if (!recorded) throw new Error("No recorded chat")

const chatId = Session.ID.make(recorded.session.id)

const setup = Effect.fnUntraced(function* (onImport: Effect.Effect<void> = Effect.void) {
  const counts = { restore: 0, has: 0, import: 0, configure: 0, open: 0 }
  const activity = Cell.Activity.of({
    requests: yield* Ref.make(0),
    wait: yield* FiberHandle.make<void>(),
    waitingSince: yield* Ref.make(Option.none<DateTime.Utc>()),
    configuring: yield* Semaphore.make(1),
    closedIdle: yield* Ref.make(false),
    pulledAt: yield* Ref.make(Option.none<DateTime.Utc>()),
    touched: yield* Ref.make<ReadonlySet<string>>(new Set()),
  })
  const info = Cell.Info.of({
    brainId: TestToken.brain,
    generation: 1,
    version: "test",
    vars: {
      BRAIN_PUBLIC_KEYS: TestToken.publicKeys,
      REN_BRAIN_GENERATION: 1,
      PULL_INTERVAL_MS: 30_000,
      OPENCODE_CONFIG: "{}",
      ALARM_INTERVAL_MS: 30_000,
      WAIT_BUDGET_MS: 600_000,
      PARK_AFTER_MS: 600_000,
      CHAT_IDLE_MS: 120_000,
      CHAT_HEARTBEAT_MS: 15_000,
    },
    storage: {
      getAlarm: () => Promise.resolve(null),
      setAlarm: () => Promise.resolve(),
    },
  })
  const fetch = () => Promise.resolve(new Response(null))
  const client = yield* OpenCodeServer.client(fetch)
  const instance = (): Harness.Instance => ({
    fetch,
    chat: OpenCodeChat.make(
      {
        fetch,
        client,
        shells: () => Effect.die(new Error("restore must not read shells")),
        agents: () => Effect.die(new Error("restore must not read agents")),
        skills: () => Effect.die(new Error("restore must not read skills")),
        commands: () => Effect.die(new Error("restore must not read commands")),
        findFiles: () => Effect.die(new Error("restore must not search files")),
        environment: () => Effect.die(new Error("restore must not reach the environment")),
        git: () => Effect.die(new Error("restore must not reach git")),
        activate: () => Effect.die(new Error("restore must not activate sessions")),
        chats: Option.none(),
      },
      Effect.succeed({ endpoints: [] }),
      Stream.empty,
    ),
    configure: () =>
      Effect.sync(() => {
        counts.configure += 1
      }),
    start: () => Effect.die(new Error("restore must not start a chat")),
    transcript: {
      has: () =>
        Effect.sync(() => {
          counts.has += 1
          return false
        }),
      start: () => Effect.die(new Error("restore must not start a chat")),
      restore: () =>
        Effect.gen(function* () {
          yield* onImport
          counts.import += 1
        }),
      drop: () => Effect.die(new Error("restore must not drop chats")),
      removeFolder: () => Effect.die(new Error("restore must not remove folders")),
    },
    send: () => Effect.die(new Error("restore must not send messages")),
    setModel: () => Effect.die(new Error("restore must not set models")),
    activity: Effect.succeed([]),
    sessions: Effect.succeed([]),
    configuration: Effect.die(new Error("restore must not read configuration")),
    refreshModels: Effect.void,
    onTurn: () => Effect.die(new Error("restore must not watch turns")),
  })
  const harness = yield* Layer.build(
    Harness.layer(
      Effect.acquireRelease(
        Effect.sync(() => {
          counts.open += 1
          return instance()
        }),
        () => Effect.void,
      ),
    ),
  )
  const opened: OpenCodeSync.Interface = {
    step: () => Effect.succeed({ drained: true }),
    exclusive: (effect) => effect,
    restore: (input) =>
      Effect.gen(function* () {
        counts.restore += 1
        if (yield* input.exists(input.sessionId)) return
        yield* input.import({
          chat: {
            id: input.sessionId,
            harness: "opencode",
            harnessVersion: null,
            parentId: null,
            revertMessageId: null,
            session: recorded.session,
            inbox: [],
          },
          session: recorded.session,
          messages: [],
        })
      }),
  }
  const sync = yield* Sync.make(Option.some(opened))
  const settings = ChatSettings.Service.of({
    layers: Effect.die(new Error("restore must not read layers")),
    chats: Effect.succeed([{ id: chatId, agent: null, archived: false }]),
    save: () => Effect.void,
    adopt: () => Effect.die(new Error("restore must not adopt settings")),
    mark: Effect.succeed(0),
    saved: Effect.succeed(new Map()),
    keep: () => Effect.void,
    resolve: () => Effect.die(new Error("restore must not resolve settings")),
  })
  const hotReload = HotReload.Service.of({ pull: Effect.void, push: Effect.void, tick: Effect.void })
  const context = yield* Layer.build(
    Restore.layer.pipe(
      Layer.provideMerge(Layer.succeedContext(harness)),
      Layer.provideMerge(Layer.succeed(Sync.Service, sync)),
      Layer.provideMerge(Layer.succeed(ChatSettings.Service, settings)),
      Layer.provideMerge(Layer.succeed(HotReload.Service, hotReload)),
      Layer.provideMerge(Layer.succeed(Cell.Info, info)),
      Layer.provideMerge(Layer.succeed(Cell.Activity, activity)),
    ),
  )
  return { counts, context, harness: Context.get(harness, Harness.Service) }
})

it.effect("a second ensure of a chat this process restored does not restore it again", () =>
  Effect.gen(function* () {
    const subject = yield* setup()
    const restore = Context.get(subject.context, Restore.Service)
    yield* restore.ensure(chatId)
    expect(subject.counts).toMatchObject({ restore: 1, has: 1, import: 1 })
    yield* restore.ensure(chatId)
    expect(subject.counts).toMatchObject({ restore: 1, has: 1, import: 1 })
  }),
)

it.effect("overlapping requests for the same chat share the restore through import", () =>
  Effect.gen(function* () {
    const importing = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const subject = yield* setup(Deferred.succeed(importing, undefined).pipe(Effect.andThen(Deferred.await(release))))
    const restore = Context.get(subject.context, Restore.Service)
    const first = yield* Effect.forkChild(restore.ensure(chatId))
    yield* Deferred.await(importing)
    const second = yield* Effect.forkChild(restore.ensure(chatId))
    yield* subject.harness.state.pipe(Effect.repeat({ until: (state) => state.holders === 2 }))
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(first)
    yield* Fiber.join(second)
    expect(subject.counts).toMatchObject({ restore: 1, has: 1, import: 1 })
  }),
)

it.effect("a chat restored before the harness reopened is restored again, because the new harness holds no chat", () =>
  Effect.gen(function* () {
    const subject = yield* setup()
    const restore = Context.get(subject.context, Restore.Service)
    yield* restore.ensure(chatId)
    yield* subject.harness.close
    yield* restore.ensure(chatId)
    expect(subject.counts).toMatchObject({ restore: 2, has: 2, import: 2, open: 2 })
  }),
)
