import { BunServices } from "@effect/platform-bun"
import { MachineUpdate } from "@ren/hand-api/machine-update"
import { Bundle } from "@ren/schema/bundle"
import { expect } from "bun:test"
import { Deferred, Effect, Fiber, FileSystem, Option, Path, Ref, Schema } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { Update } from "../src/update.js"
import { testEffect } from "./lib/effect.js"

const it = testEffect(BunServices.layer)

const partsOf = (version: string) =>
  Bundle.needs.hand.map((kind) => ({
    kind,
    version: version.repeat(16),
    sha256: "a".repeat(64),
    tree: kind === "executor" ? `${version.repeat(16)}-${version.repeat(16)}` : version.repeat(16),
    url: "https://store.test/archive",
  }))

const machine = Effect.fnUntraced(function* (program: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const folder = yield* fs.makeTempDirectoryScoped()
  const script = path.join(folder, "start.js")
  yield* fs.writeFileString(script, program)
  const restarts = yield* Ref.make(0)
  const update = Update.make({
    spawner: yield* ChildProcessSpawner.ChildProcessSpawner,
    script: Option.some(script),
    version: ["1", "1", "1"].map((each) => each.repeat(16)).join("-"),
    restart: Ref.update(restarts, (count) => count + 1),
  })
  return { update, restarts, received: fs.readFileString(path.join(folder, "received")) }
})

it.live("an update hands the parts and steps to start.js, and restarts the executor only for another version", () =>
  Effect.gen(function* () {
    const found = yield* machine(
      `await Bun.write(import.meta.dir + "/received", process.argv[2] + " " + process.argv[3])`,
    )
    const steps = [{ command: "true", user: "user" as const }]
    yield* found.update({ parts: partsOf("1"), steps })
    yield* found.update({ parts: [], steps })
    expect(yield* Ref.get(found.restarts)).toBe(0)
    yield* found.update({ parts: partsOf("2"), steps })
    expect(yield* Ref.get(found.restarts)).toBe(1)
    const received = yield* found.received
    expect(received).toStartWith("update ")
    expect(
      Schema.decodeUnknownSync(Schema.fromJsonString(MachineUpdate.Input))(received.slice("update ".length)),
    ).toEqual({ parts: partsOf("2"), steps })
  }),
)

it.live("a failed update says why and leaves the executor running", () =>
  Effect.gen(function* () {
    const found = yield* machine(`process.stderr.write("The step make failed"); process.exit(1)`)
    const failure = yield* found.update({ parts: partsOf("2"), steps: [] }).pipe(Effect.flip)
    expect(failure).toMatchObject({ _tag: "UpdateFailedError", message: "The step make failed" })
    expect(yield* Ref.get(found.restarts)).toBe(0)
  }),
)

it.live("an update that loses its caller runs to its end, and the retry waits for it while its time runs", () =>
  Effect.gen(function* () {
    const release = Promise.withResolvers<Response>()
    const seen: Array<string> = []
    const received: Array<number> = []
    const started = yield* Deferred.make<void>()
    const server = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: (request) => {
            const url = new URL(request.url)
            seen.push(url.pathname)
            if (url.pathname === "/begins") received.push(Number(url.searchParams.get("received")))
            if (seen.length > 1) return new Response()
            Effect.runSync(Deferred.succeed(started, undefined))
            return release.promise
          },
        }),
      ),
      (opened) => Effect.promise(() => opened.stop(true)),
    )
    const found = yield* machine(
      `await fetch("${server.url.href}begins?received=" + process.argv[4]); await fetch("${server.url.href}ends")`,
    )
    const input = { parts: [], steps: [{ command: "apt-get install -y ffmpeg", user: "root" as const }] }
    const lost = yield* found.update(input).pipe(Effect.forkScoped)
    yield* Deferred.await(started)
    const cut = yield* Fiber.interrupt(lost).pipe(Effect.forkScoped)
    const retry = yield* found.update(input).pipe(Effect.forkScoped)
    yield* Effect.yieldNow
    const released = Date.now()
    release.resolve(new Response())
    yield* Fiber.join(cut)
    yield* Fiber.join(retry)
    expect(seen).toEqual(["/begins", "/ends", "/begins", "/ends"])
    expect(received.at(1)).toBeLessThanOrEqual(released)
  }),
)
