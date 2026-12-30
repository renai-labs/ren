import { BunServices } from "@effect/platform-bun"
import { expect } from "bun:test"
import { HandApi } from "@ren/hand-api/hand-api"
import { Duration, Effect, Layer, Ref, Schedule } from "effect"
import { ChildProcess } from "effect/process"
import { TestClock } from "effect/testing"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Awake } from "../src/device/awake.js"
import { testEffect } from "./lib/effect.js"

const it = testEffect(Layer.mergeAll(BunServices.layer, TestClock.layer()))

const isAlive = (pid: number) => Bun.spawnSync(["kill", "-0", String(pid)]).exitCode === 0

// oxlint-disable-next-line ren/no-comments -- The program writes its process id, so a test sees how many ran and which of them still run.
const keeping = Effect.gen(function* () {
  const folder = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "ren-awake-"))),
    (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
  )
  const file = join(folder, "pids")
  const awake = yield* Awake.make(
    Effect.void,
    ChildProcess.make("sh", ["-c", `echo $$ >> ${file}; exec sleep 600`], { stdin: "ignore" }),
  )
  const pids = Effect.promise(async () =>
    (await Bun.file(file).exists()) ? (await Bun.file(file).text()).trim().split("\n").map(Number) : [],
  )
  const settles = (expected: ReadonlyArray<boolean>) =>
    TestClock.withLive(
      pids.pipe(
        Effect.map((found) => found.map(isAlive)),
        Effect.repeat({
          until: (found) => Bun.deepEquals(found, [...expected]),
          schedule: Schedule.spaced("5 millis"),
        }),
        Effect.timeout("4 seconds"),
      ),
    )
  return { hold: (duration: Duration.Input) => awake.hold(Duration.toMillis(duration)), settles }
})

it.effect("a brain that stops asking lets the computer sleep two minutes later, whatever it asked for", () =>
  Effect.gen(function* () {
    const computer = yield* keeping
    yield* computer.hold("10 hours")
    yield* computer.settles([true])
    yield* TestClock.adjust("119 seconds")
    yield* computer.settles([true])
    yield* TestClock.adjust("1 second")
    yield* computer.settles([false])
  }),
)

it.effect("the longest hold of several brains wins, with one process, and a later hold starts a new one", () =>
  Effect.gen(function* () {
    const computer = yield* keeping
    yield* computer.hold(HandApi.holdFor)
    yield* TestClock.adjust("60 seconds")
    yield* computer.hold(HandApi.holdFor)
    yield* computer.hold("1 second")
    yield* TestClock.adjust("90 seconds")
    yield* computer.settles([true])
    yield* TestClock.adjust("30 seconds")
    yield* computer.settles([false])
    yield* computer.hold(HandApi.holdFor)
    yield* computer.settles([false, true])
  }),
)

it.effect("a computer without the program says one time that it can sleep", () =>
  Effect.gen(function* () {
    const said = yield* Ref.make(0)
    const awake = yield* Awake.make(
      Ref.update(said, (count) => count + 1),
      ChildProcess.make("ren-no-such-program", [], { stdin: "ignore" }),
    )
    expect((yield* Effect.flip(awake.hold(1000)))._tag).toBe("AwakeError")
    expect((yield* Effect.flip(awake.hold(1000)))._tag).toBe("AwakeError")
    expect(yield* Ref.get(said)).toBe(1)
  }),
)
