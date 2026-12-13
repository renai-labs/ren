import { expect } from "bun:test"
import { testEffect } from "@ren/executor/testing"
import { OpenCodeSync } from "@ren/opencode-transcript/opencode-sync"
import { OpenCodeFixtures } from "@ren/opencode-transcript/testing"
import { Context, Deferred, Effect, Fiber, Layer, Option, Ref, Schema } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Cell } from "../src/cell.js"
import { ChatSettings } from "../src/chat-settings.js"
import { Env } from "../src/env.js"
import { Harness } from "../src/harness/harness.js"
import { HotReload } from "../src/hot-reload.js"
import { Restore } from "../src/restore.js"
import { Sync } from "../src/sync.js"
import { ModelsTest } from "./lib/models.js"
import { TestSettings } from "./lib/settings.js"
import { SettingsHarness } from "./lib/settings-harness.js"
import { Shared } from "./lib/shared.js"
import { TestToken } from "./lib/token.js"

const it = testEffect(Layer.empty)

const setup = Effect.fnUntraced(function* (onRead: Effect.Effect<void> = Effect.void) {
  const recorded = yield* Effect.fromNullishOr(
    OpenCodeFixtures.recordings.flatMap((recording) => recording.chats).find((chat) => !chat.session.parent_id),
  )
  const id = recorded.session.id
  const directory = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "ren-restore-"))),
    (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
  )
  const reads = yield* Ref.make(0)
  const sync = yield* OpenCodeSync.make({
    reader: {
      read: () => {
        throw new Error("a restore does not upload")
      },
    },
    version: "test",
    restoring: Effect.succeed(new Set()),
    mark: () => Effect.void,
    remote: {
      checkpoints: Effect.succeed([]),
      startUpload: () => Effect.die(new Error("unexpected upload")),
      uploadMessages: () => Effect.die(new Error("unexpected upload")),
      commit: () => Effect.die(new Error("unexpected upload")),
      messages: () => Effect.die(new Error("the carried page is complete")),
      restore: () =>
        Effect.gen(function* () {
          yield* Ref.update(reads, (count) => count + 1)
          yield* onRead
          return [
            {
              id,
              harness: "opencode" as const,
              harnessVersion: null,
              parentId: null,
              revertMessageId: null,
              session: { ...recorded.session, directory: join(directory, id) },
              firstPage: { messages: recorded.messages, next: null },
              inbox: [],
            },
          ]
        }),
    },
  })
  const layers = TestSettings.layers()
  const context = yield* Layer.build(
    Restore.layer.pipe(
      Layer.provideMerge(
        Harness.layer(
          SettingsHarness.open(layers, { directory, start: false, restore: true }).pipe(
            Effect.map((opened) => opened.harness),
            Effect.orDie,
          ),
        ),
      ),
      Layer.provideMerge(Layer.effect(Sync.Service, Sync.make(Option.some(sync)))),
      Layer.provideMerge(ChatSettings.layer.pipe(Layer.provide(ModelsTest.storage()))),
      Layer.provideMerge(
        Layer.succeed(HotReload.Service, {
          pull: Effect.die(new Error("unexpected pull")),
          push: Effect.void,
          forTurn: () => Effect.void,
          tick: Effect.void,
        }),
      ),
      Layer.provideMerge(Cell.activityLayer),
      Layer.provideMerge(
        Layer.succeed(Cell.Info, {
          brainId: TestToken.brain,
          generation: 1,
          version: "test",
          vars: Schema.decodeUnknownSync(Env.Vars)(Shared.vars(Shared.stub().url)),
          storage: { getAlarm: () => Promise.resolve(null), setAlarm: () => Promise.resolve() },
        }),
      ),
    ),
  )
  yield* Context.get(context, ChatSettings.Service).save(layers, [{ id, agent: null, archived: false }])
  return {
    id,
    reads: Ref.get(reads),
    ensure: Context.get(context, Restore.Service).ensure(id),
    harness: Context.get(context, Harness.Service),
  }
})

it.live("a present transcript needs no network request, a drop or reopened harness restores again", () =>
  Effect.gen(function* () {
    const subject = yield* setup()
    yield* subject.ensure
    yield* subject.ensure
    expect(yield* subject.reads).toBe(1)
    yield* Effect.scoped(Effect.flatMap(subject.harness.get, (harness) => harness.transcript.drop(subject.id)))
    yield* subject.ensure
    expect(yield* subject.reads).toBe(2)
    yield* subject.harness.close
    yield* subject.ensure
    expect(yield* subject.reads).toBe(3)
  }),
)

it.live("overlapping reads share the import even when the first caller disconnects", () =>
  Effect.gen(function* () {
    const reading = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const subject = yield* setup(Deferred.succeed(reading, undefined).pipe(Effect.andThen(Deferred.await(release))))
    const first = yield* Effect.forkChild(subject.ensure)
    yield* Deferred.await(reading)
    const second = yield* Effect.forkChild(subject.ensure, { startImmediately: true })
    yield* Fiber.interrupt(first)
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(second)
    expect(yield* subject.reads).toBe(1)
    expect(yield* (yield* subject.harness.get).transcript.has(subject.id)).toBe(true)
  }),
)
