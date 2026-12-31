import { expect } from "bun:test"
import { Bundle } from "@ren/schema/bundle"
import { BunServices } from "@effect/platform-bun"
import { Processes, testEffect } from "@ren/executor/testing"
import { BrainRejectedError } from "@ren/brain-api/errors"
import { Context, Deferred, Effect, Fiber, FileSystem, Layer, Path, Ref } from "effect"
import { CodeUpdate } from "../src/code-update.js"

const it = testEffect(BunServices.layer)

const updater = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* fs.makeTempDirectoryScoped()
  const script = path.join(import.meta.dir, "../machine/start.ts")
  yield* fs.makeDirectory(path.join(home, ".ren"))
  yield* fs.writeFileString(path.join(home, ".ren", "brain.version"), "current\n")
  return yield* Layer.build(
    CodeUpdate.layerProcess({ home, script, parts: { brain: "current" }, restart: Effect.void }),
  ).pipe(Effect.map((context) => Context.get(context, CodeUpdate.Service)))
})

it.live("a failed update drains large stderr and reports only its final diagnostic", () =>
  Effect.gen(function* () {
    const code = yield* updater
    const failure = yield* code
      .update(
        [],
        [
          {
            user: "user",
            command: "head -c 4194304 /dev/zero | tr '\\000' x >&2; printf 'last diagnostic' >&2; exit 1",
          },
        ],
      )
      .pipe(Effect.flip)
    expect(failure).toBeInstanceOf(BrainRejectedError)
    expect(failure.message.trimEnd()).toEndWith("last diagnostic")
    expect(failure.message.length).toBeLessThan(800)
  }),
)

it.live("interrupting an update stops its command and child processes before the update scope closes", () =>
  Effect.gen(function* () {
    const code = yield* updater
    const entered = yield* Deferred.make<number>()
    const childEntered = yield* Deferred.make<number>()
    const server = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: async (request) => {
            Effect.runSync(
              Deferred.succeed(
                new URL(request.url).pathname === "/child" ? childEntered : entered,
                Number(await request.text()),
              ),
            )
            return new Response("started")
          },
        }),
      ),
      (opened) => Effect.sync(() => opened.stop(true)),
    )
    const update = yield* code
      .update(
        [],
        [
          {
            user: "user",
            command: `sh -c 'curl -fsS --data "$$" ${server.url.href}child; exec sleep 60' & curl -fsS --data "$$" ${server.url.href}; wait`,
          },
        ],
      )
      .pipe(Effect.forkScoped)
    const pid = yield* Deferred.await(entered)
    const child = yield* Deferred.await(childEntered)
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (Processes.running(pid)) process.kill(pid, "SIGKILL")
        if (Processes.running(child)) process.kill(child, "SIGKILL")
      }),
    )
    expect(Processes.running(pid)).toBe(true)
    expect(Processes.running(child)).toBe(true)
    yield* Fiber.interrupt(update)
    expect(Processes.running(pid)).toBe(false)
    expect(Processes.running(child)).toBe(false)
  }),
)

it.live("a brain restarts for a new version of any part that it runs, and for no other", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const home = yield* fs.makeTempDirectoryScoped()
    const versionFile = (kind: string) => path.join(home, ".ren", `${kind}.version`)
    const script = path.join(home, "start.ts")
    yield* fs.makeDirectory(path.join(home, ".ren"))
    yield* fs.writeFileString(script, "process.exit(0)\n")
    yield* Effect.forEach(["brain", "claude", "executor"], (kind) => fs.writeFileString(versionFile(kind), "one"))
    const restarts = yield* Ref.make(0)
    const code = Context.get(
      yield* Layer.build(
        CodeUpdate.layerProcess({
          home,
          script,
          parts: { brain: "one", claude: "one" },
          restart: Ref.update(restarts, (count) => count + 1),
        }),
      ),
      CodeUpdate.Service,
    )
    yield* fs.writeFileString(versionFile("executor"), "two")
    yield* code.update([], [])
    expect(yield* Ref.get(restarts)).toBe(0)
    yield* fs.writeFileString(versionFile("claude"), "two")
    yield* code.update([], [])
    expect(yield* Ref.get(restarts)).toBe(1)
    yield* fs.remove(versionFile("claude"))
    yield* code.update(
      Bundle.legacy.map((kind) => ({
        kind,
        version: "a".repeat(16),
        tree: "tree",
        sha256: "0".repeat(64),
        url: "https://store.test/archive",
      })),
      [],
    )
    expect(yield* Ref.get(restarts)).toBe(2)
  }),
)

it.live("a brain started without a separate starter restarts when one first arrives", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const home = yield* fs.makeTempDirectoryScoped()
    const script = path.join(home, "start.ts")
    yield* fs.makeDirectory(path.join(home, ".ren"))
    yield* fs.writeFileString(script, "process.exit(0)\n")
    yield* fs.writeFileString(path.join(home, ".ren", "brain.version"), "tree")
    const restarts = yield* Ref.make(0)
    const code = Context.get(
      yield* Layer.build(
        CodeUpdate.layerProcess({
          home,
          script,
          parts: { brain: "tree" },
          restart: Ref.update(restarts, (count) => count + 1),
        }),
      ),
      CodeUpdate.Service,
    )
    yield* code.update(
      [
        {
          kind: "starter",
          version: "1".repeat(16),
          sha256: "a".repeat(64),
          tree: "1".repeat(16),
          url: "https://example.test/starter",
        },
      ],
      [],
    )
    expect(yield* Ref.get(restarts)).toBe(1)
  }),
)

it.live("an image's starter that only knows `prepare` installs the release, and the new starter runs the steps", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const home = yield* fs.makeTempDirectoryScoped()
    const script = path.join(home, "start.ts")
    const version = "1".repeat(16)
    const next = path.join(home, ".ren/code/starter", version)
    const calls = path.join(home, "calls")
    const writes = (name: string) =>
      `require("node:fs").appendFileSync(${JSON.stringify(calls)}, "${name} " + process.argv[2] + "\\n")\n`
    yield* fs.makeDirectory(next, { recursive: true })
    yield* fs.writeFileString(script, `if (process.argv[2] !== "prepare") process.exit(1)\n${writes("old")}`)
    yield* fs.writeFileString(path.join(next, "start.js"), writes("new"))
    yield* fs.writeFileString(path.join(home, ".ren", "brain.version"), "tree")
    const restarts = yield* Ref.make(0)
    const code = Context.get(
      yield* Layer.build(
        CodeUpdate.layerProcess({
          home,
          script,
          parts: { brain: "tree" },
          restart: Ref.update(restarts, (count) => count + 1),
        }),
      ),
      CodeUpdate.Service,
    )
    const starter = {
      kind: "starter",
      version,
      sha256: "a".repeat(64),
      tree: version,
      url: "https://example.test/starter",
    } as const
    yield* code.update([starter], [])
    yield* code.update([starter], [{ user: "user", command: "true" }])
    expect((yield* fs.readFileString(calls)).trim().split("\n")).toEqual(["old prepare", "old prepare", "new update"])
    expect(yield* Ref.get(restarts)).toBe(2)
  }),
)
