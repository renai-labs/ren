export * as CodeUpdate from "./code-update.js"

import type { Packages } from "@ren/schema/packages"
import { BrainRejectedError } from "@ren/brain-api/errors"
import { Bundle } from "@ren/schema/bundle"
import { Context, Effect, FileSystem, Layer, Path, Schema, Semaphore, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

// oxlint-disable-next-line ren/no-comments -- How a machine takes newer bundles of Ren's code and its template's new steps at a wake. Only a machine that runs start.js can; any other host is replaced instead.
export interface Interface {
  readonly update: (
    bundles: ReadonlyArray<Bundle.Download>,
    steps: ReadonlyArray<Packages.Step>,
  ) => Effect.Effect<void, BrainRejectedError>
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/CodeUpdate") {}

export const layerProcess = (options: {
  readonly home: string
  readonly script: string
  // oxlint-disable-next-line ren/no-comments -- The parts that this process runs, by kind, as start.js names their folders.
  readonly parts: Bundle.Versions
  readonly restart: Effect.Effect<void>
}) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const updates = yield* Semaphore.make(1)
      return Service.of({
        update: Effect.fn("CodeUpdate.update")(function* (bundles, steps) {
          const run = Effect.fnUntraced(function* (command: string, args: ReadonlyArray<string>, failed: string) {
            const ran = yield* Effect.gen(function* () {
              const child = yield* spawner.spawn(
                ChildProcess.make(command, args, {
                  env: { HOME: options.home },
                  extendEnv: true,
                  stdin: "ignore",
                  stdout: "ignore",
                  stderr: "pipe",
                }),
              )
              return yield* Effect.all(
                {
                  code: child.exitCode,
                  error: child.stderr.pipe(
                    Stream.decodeText(),
                    Stream.runFold(
                      () => "",
                      (tail, text) => (tail + text).slice(-500),
                    ),
                  ),
                },
                { concurrency: "unbounded" },
              )
            }).pipe(
              Effect.scoped,
              Effect.mapError((error) => new BrainRejectedError({ message: `${failed}: ${error.message}` })),
            )
            if (ran.code !== 0) return yield* new BrainRejectedError({ message: `${failed}: ${ran.error}` })
          })
          yield* Effect.forEach(
            steps,
            (step) =>
              run(
                step.user === "root" ? "sudo" : "sh",
                step.user === "root" ? ["-n", "sh", "-c", step.command] : ["-c", step.command],
                `The step ${step.command} failed`,
              ),
            { discard: true },
          )
          yield* run(
            process.execPath,
            [options.script, "prepare", Schema.encodeSync(Bundle.Downloads)(bundles)],
            "The bundles did not unpack",
          )
          const running = Object.keys(options.parts)
          if (bundles.length && running.some((kind) => !bundles.some((part) => part.kind === kind)))
            return yield* options.restart
          const isCurrent = yield* Effect.forEach(running, (kind) =>
            fs.readFileString(path.join(options.home, ".ren", `${kind}.version`)).pipe(
              Effect.map((current) => current.trim() === options.parts[kind]),
              Effect.mapError(
                (error) =>
                  new BrainRejectedError({ message: `The ${kind} version could not be read: ${error.message}` }),
              ),
            ),
          )
          if (
            isCurrent.includes(false) ||
            bundles.some((part) => Bundle.restarts[part.kind].includes("brain") && !options.parts[part.kind])
          )
            yield* options.restart
        }, updates.withPermits(1)),
      })
    }),
  )

export const layerNone = Layer.succeed(
  Service,
  Service.of({
    update: () => Effect.fail(new BrainRejectedError({ message: "This host takes no bundles; Ren replaces it" })),
  }),
)
