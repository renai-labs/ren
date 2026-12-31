import { expect, test } from "bun:test"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Duration, Effect, Exit, Fiber, Latch } from "effect"
import { TestClock } from "effect/testing"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Brains } from "../src/brains.js"

const now = 1_800_000_000
const machine = Machine.ID.create()

const claims = (brain: Brain.ID, iat: number, brainGeneration = 1) => ({
  typ: "hand" as const,
  kid: "active",
  machine,
  generation: 1,
  brain,
  brainGeneration,
  iat,
  exp: iat + 900,
})

test("a refusal holds over a restart, and goes when every token that it refuses has expired", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "ren-brains-")), ".ren", "brains.json")
  const refused = Brain.ID.create()
  const updated = Brain.ID.create()
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(now * 1000)
      const first = yield* Brains.make(path)
      yield* first.refuse({ brain: refused, before: now })
      expect(yield* first.accepts(claims(updated, now, 2))).toBe(true)
      const second = yield* Brains.make(path)
      expect(yield* second.accepts(claims(refused, now))).toBe(false)
      expect(yield* second.accepts(claims(updated, now, 1))).toBe(false)
      yield* TestClock.adjust(Duration.minutes(16))
      yield* second.refuse({ brain: Brain.ID.create(), before: now + 960 })
      expect(Object.keys(yield* Effect.promise(() => Bun.file(path).json()))).toHaveLength(1)
    }).pipe(Effect.provide(TestClock.layer())),
  )
})

test("after a damaged file each brain needs a token from after the start, also after one more start", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "ren-brains-")), "brains.json")
  const refused = Brain.ID.create()
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(now * 1000)
      yield* (yield* Brains.make(path)).refuse({ brain: refused, before: now })
      yield* Effect.promise(() => Bun.write(path, "{"))
      yield* TestClock.adjust(Duration.seconds(5))
      const damaged = yield* Brains.make(path)
      yield* damaged.refuse({ brain: Brain.ID.create(), before: now })
      for (const brains of [damaged, yield* Brains.make(path)]) {
        expect(yield* brains.accepts(claims(refused, now))).toBe(false)
        expect(yield* brains.accepts(claims(refused, now + 5, 2))).toBe(true)
      }
    }).pipe(Effect.provide(TestClock.layer())),
  )
})

test("a refusal that cannot be stored counts and fails, and the one that Ren sends again is stored", async () => {
  const folder = await mkdtemp(join(tmpdir(), "ren-brains-"))
  const blocked = join(folder, "blocked")
  await Bun.write(blocked, "")
  const path = join(blocked, "brains.json")
  const brain = Brain.ID.create()
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(now * 1000)
      const brains = yield* Brains.make(path)
      expect((yield* brains.refuse({ brain, before: now }).pipe(Effect.flip))._tag).toBe("FileSystemError")
      expect(yield* brains.accepts(claims(brain, now))).toBe(false)
      yield* Effect.promise(() => rm(blocked))
      yield* brains.refuse({ brain, before: now })
      expect(yield* (yield* Brains.make(path)).accepts(claims(brain, now))).toBe(false)
    }).pipe(Effect.provide(TestClock.layer())),
  )
})

test("a refusal stops the running calls of that brain only, and waits for a call that must end first", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "ren-brains-")), "brains.json")
  const refused = Brain.ID.create()
  await Effect.runPromise(
    Effect.gen(function* () {
      const brains = yield* Brains.make(path)
      const isEnding = yield* Latch.make()
      const mayEnd = yield* Latch.make()
      const waiting = yield* Effect.forkChild(brains.running({ brain: refused, iat: now }, Effect.never), {
        startImmediately: true,
      })
      const ending = yield* Effect.forkChild(
        brains.running(
          { brain: refused, iat: now },
          Effect.uninterruptible(isEnding.open.pipe(Effect.andThen(mayEnd.await))),
        ),
        { startImmediately: true },
      )
      const other = yield* Effect.forkChild(brains.running({ brain: Brain.ID.create(), iat: now }, Effect.never), {
        startImmediately: true,
      })
      yield* isEnding.await
      const refusal = yield* Effect.forkChild(brains.refuse({ brain: refused, before: now }), {
        startImmediately: true,
      })
      expect(Exit.hasInterrupts(yield* Fiber.await(waiting))).toBe(true)
      expect(refusal.pollUnsafe()).toBeUndefined()
      yield* mayEnd.open
      yield* Fiber.join(refusal)
      expect(ending.pollUnsafe()).toBeDefined()
      expect(other.pollUnsafe()).toBeUndefined()
    }),
  )
})
