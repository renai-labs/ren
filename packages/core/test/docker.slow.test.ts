import { describe, expect } from "bun:test"
import { BunServices } from "@effect/platform-bun"
import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import { HandToken } from "@ren/hand-api/hand-token"
import { HandClient } from "@ren/hand-api/hand-client"
import { Image, TestHand } from "@ren/executor/testing"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Auth } from "@ren/schema/auth"
import { Space } from "@ren/schema/space"
import { ConfigProvider, Duration, Effect, Layer, Option, Schema } from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"
import { Docker } from "../src/machine-provider/docker.js"
import { MachineProvider } from "../src/machine-provider.js"
import { testEffect } from "./lib/effect.js"

const hasDocker = Bun.spawnSync(["docker", "info"], { stdout: "ignore", stderr: "ignore" }).exitCode === 0

const it = testEffect(Layer.mergeAll(BunServices.layer, FetchHttpClient.layer))

describe.skipIf(!hasDocker)("the Docker machine provider", () => {
  it.live(
    "makes one container for a machine's generation however often it is asked, a new one for the next generation, serves Ren's executor there, and destroys it",
    () =>
      Effect.gen(function* () {
        const owner = `test-${crypto.randomUUID()}`
        const provider = yield* Docker.provider.pipe(
          Effect.flatMap(MachineProvider.managed),
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ DOCKER_OWNER: owner }))),
        )
        const image = yield* Effect.promise(Image.build)
        const config = yield* provider.check({ image, memoryMiB: 512 })
        const machineId = Machine.ID.create()
        const input = {
          labels: {
            kind: "hand" as const,
            id: machineId,
            generation: 1,
            organizationId: Auth.OrganizationID.create(),
            spaceId: Space.ID.create(),
          },
          config,
          variables: ExecutorVariables.make(machineId, [TestHand.keys.publicKey]),
          image: Option.none(),
          network: MachineProvider.unrestricted,
        }
        const created = yield* Effect.all([provider.life.create(input), provider.life.create(input)], {
          concurrency: "unbounded",
        })
        const binding = created[0].binding
        expect(created[1].binding).toEqual(binding)
        yield* Effect.addFinalizer(() => provider.life.destroy(binding).pipe(Effect.ignore))
        const replaced = yield* provider.life.create({ ...input, labels: { ...input.labels, generation: 2 } })
        yield* Effect.addFinalizer(() => provider.life.destroy(replaced.binding).pipe(Effect.ignore))
        expect(replaced.binding).not.toEqual(binding)
        const url = new URL((yield* provider.life.resume(binding, MachineProvider.unrestricted)).url)
        yield* MachineProvider.waitForExecutor(yield* HttpClient.HttpClient, url, Duration.seconds(30))
        const token = yield* HandToken.sign(TestHand.keys.privateKey, {
          machine: machineId,
          brain: Brain.ID.create(),
          exp: Math.floor(Date.now() / 1000) + 60,
        })
        const client = yield* HandClient.make({ url, token: Effect.succeed(token) })
        const hello = yield* client["executor.hello"]()
        expect(hello.machineId).toBe(machineId)
        const written = new TextEncoder().encode("written by the executor")
        yield* client["files.write"]({ path: "session/note.txt", bytes: written })
        expect((yield* client["files.read"]({ path: "session/note.txt" })).bytes).toEqual(written)
        expect(yield* provider.life.status(binding)).toBe("running")
        const { containerId } = yield* Schema.decodeUnknownEffect(Schema.Struct({ containerId: Schema.String }))(
          binding,
        )
        for (const command of ["pause", "stop"]) {
          yield* Effect.sync(() => Bun.spawnSync(["docker", command, containerId]))
          expect(yield* provider.life.status(binding)).toBe("paused")
          const woken = new URL((yield* provider.life.resume(binding, MachineProvider.unrestricted)).url)
          yield* MachineProvider.waitForExecutor(yield* HttpClient.HttpClient, woken, Duration.seconds(30))
          expect(yield* provider.life.status(binding)).toBe("running")
          const again = yield* HandClient.make({ url: woken, token: Effect.succeed(token) })
          expect((yield* again["files.read"]({ path: "session/note.txt" })).bytes).toEqual(written)
        }
        expect((yield* provider.life.list).toSorted((left, right) => left.generation - right.generation)).toEqual([
          { kind: "hand", id: machineId, generation: 1, binding },
          { kind: "hand", id: machineId, generation: 2, binding: replaced.binding },
        ])
        yield* Effect.sync(() => Bun.spawnSync(["docker", "kill", containerId]))
        const endedSince = (since: Date) => Effect.fromNullishOr(provider.ended?.(binding, since)).pipe(Effect.flatten)
        expect(yield* endedSince(new Date(Date.now() - 120_000))).toEqual(
          Option.some("The container ended by itself with exit code 137"),
        )
        // oxlint-disable-next-line ren/no-comments -- As after a restart of the computer: Ren's try began, and Docker has not started the container again.
        expect(yield* endedSince(new Date(Date.now() + 1000))).toEqual(Option.none())
        yield* provider.life.destroy(binding)
        yield* provider.life.destroy(binding)
        expect(yield* provider.life.status(binding)).toBe("gone")
        expect((yield* provider.life.resume(binding, MachineProvider.unrestricted).pipe(Effect.flip))._tag).toBe(
          "MachineProvider.Gone",
        )
      }),
    180_000,
  )
})
