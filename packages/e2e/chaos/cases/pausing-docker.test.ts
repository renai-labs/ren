import { describe, expect, test } from "bun:test"
import { BunServices } from "@effect/platform-bun"
import { Docker } from "@ren/core/machine-provider/docker"
import { MachineProvider } from "@ren/core/machine-provider"
import { Image, TestHand } from "@ren/executor/testing"
import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Space } from "@ren/schema/space"
import { Duration, Effect, Fiber, Layer, Option, Schedule, Schema, Stream } from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"
import { ExecutorAdapter } from "../lib/adapters/executor.js"
import { ExecutorDriver } from "../lib/drivers/executor.js"
import { Platform } from "../lib/platform.js"
import { PausingDocker } from "../lib/provider/pausing-docker.js"

const encoder = new TextEncoder()

const machine = Effect.gen(function* () {
  const provider = yield* PausingDocker.over(yield* Docker.provider, { aliveFor: "1 minute" })
  const labels = {
    kind: "hand" as const,
    id: Machine.ID.create(),
    generation: 1,
    organizationId: Auth.OrganizationID.create(),
    spaceId: Space.ID.create(),
  }
  const created = yield* provider.life.create({
    labels,
    config: yield* provider.check({ image: yield* Effect.promise(Image.build), memoryMiB: 256 }),
    variables: ExecutorVariables.make(labels.id, [TestHand.keys.publicKey]),
    image: Option.none(),
    network: MachineProvider.unrestricted,
  })
  yield* Effect.addFinalizer(() => provider.life.destroy(created.binding).pipe(Effect.ignore))
  const connect = Effect.gen(function* () {
    const connected = yield* provider.life.resume(created.binding, MachineProvider.unrestricted)
    yield* MachineProvider.waitForExecutor(yield* HttpClient.HttpClient, new URL(connected.url), Duration.seconds(30))
    const token = yield* Effect.promise(() => ExecutorAdapter.token(labels.id, Brain.ID.create()))
    return yield* Effect.acquireRelease(
      Effect.promise(() => ExecutorDriver.connect(connected.url, token)),
      (driver) => Effect.promise(driver.dispose),
    )
  })
  const reaches = (status: MachineProvider.Status) =>
    provider.life
      .status(created.binding)
      .pipe(
        Effect.repeat({ until: (found) => found === status, schedule: Schedule.spaced("50 millis") }),
        Effect.timeout("20 seconds"),
      )
  return { provider, labels, binding: created.binding, connect, reaches }
})

const run = <A, E>(
  body: (
    made: Effect.Success<typeof machine>,
  ) => Effect.Effect<A, E, Effect.Services<typeof machine> | HttpClient.HttpClient>,
) =>
  Effect.flatMap(machine, body).pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(BunServices.layer, FetchHttpClient.layer)),
    Effect.runPromise,
  )

describe.skipIf(Platform.docker !== undefined)("the local stand-in for a sandbox service", () => {
  test(
    "a machine pauses when its countdown ends, and a resume brings back its files and its running command",
    () =>
      run((made) =>
        Effect.gen(function* () {
          const driver = yield* made.connect
          yield* Effect.promise(() =>
            driver.ok(driver.client["files.write"]({ path: "kept", bytes: encoder.encode("1") })),
          )
          const spawned = yield* Effect.promise(() =>
            driver.ok(
              driver.client["process.spawn"]({
                command: "sh",
                arguments: ["-c", "until [ -f go ]; do sleep 0.1; done; echo went"],
              }),
            ),
          )
          yield* made.provider.keepAlive(made.binding, Duration.millis(10))
          yield* made.reaches("paused")
          const silent = yield* Effect.promise(() =>
            driver.run(driver.client["executor.hello"]().pipe(Effect.timeout("500 millis"))),
          )
          expect(ExecutorDriver.errorTag(silent)).toBe("TimeoutError")
          const resumed = yield* made.connect
          expect(yield* made.provider.life.status(made.binding)).toBe("running")
          const kept = yield* Effect.promise(() => resumed.ok(resumed.client["files.read"]({ path: "kept" })))
          expect(new TextDecoder().decode(kept.bytes)).toBe("1")
          yield* Effect.promise(() =>
            resumed.ok(resumed.client["files.write"]({ path: "go", bytes: encoder.encode("") })),
          )
          expect((yield* Effect.promise(() => driver.output(spawned.id))).stdout).toBe("went\n")
        }),
      ),
    180_000,
  )

  test(
    "a machine that is lost is reported one time, and is gone for every call",
    () =>
      run((made) =>
        Effect.gen(function* () {
          const lost = yield* made.provider.lost.pipe(Stream.take(1), Stream.runCollect, Effect.forkChild)
          const container = yield* Schema.decodeUnknownEffect(Schema.Struct({ containerId: Schema.String }))(
            made.binding,
          )
          yield* Effect.sync(() => Bun.spawnSync(["docker", "rm", "--force", container.containerId]))
          expect(yield* Fiber.join(lost)).toMatchObject([{ kind: "hand", id: made.labels.id, generation: 1 }])
          expect(yield* made.provider.life.status(made.binding)).toBe("gone")
          expect(
            (yield* made.provider.life.resume(made.binding, MachineProvider.unrestricted).pipe(Effect.flip))._tag,
          ).toBe("MachineProvider.Gone")
          expect((yield* made.provider.keepAlive(made.binding, Duration.minutes(1)).pipe(Effect.flip))._tag).toBe(
            "MachineProvider.Gone",
          )
          expect(yield* made.provider.life.list).toEqual([])
        }),
      ),
    180_000,
  )
})
