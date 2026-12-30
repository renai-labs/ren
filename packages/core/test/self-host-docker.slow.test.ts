import { describe, expect } from "bun:test"
import { BunServices } from "@effect/platform-bun"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Space } from "@ren/schema/space"
import { ConfigProvider, Effect, Layer, Option, Schedule } from "effect"
import { FetchHttpClient } from "effect/http"
import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SelfHostDocker } from "../src/machine-provider/self-host-docker.js"
import { MachineProvider } from "../src/machine-provider.js"
import { testEffect } from "./lib/effect.js"

const hasDocker = Bun.spawnSync(["docker", "info"], { stdout: "ignore", stderr: "ignore" }).exitCode === 0

const owner = `ren-test-${crypto.randomUUID().slice(0, 8)}`

// oxlint-disable-next-line ren/no-comments -- The real start.sh with a stub brain that answers with its REN_BRAIN_ID.
const image = Effect.promise(async () => {
  const context = await mkdtemp(join(tmpdir(), "ren-self-host-docker-"))
  await Bun.write(join(context, "start.sh"), Bun.file(join(import.meta.dir, "../../brain/machine/start.sh")))
  await Bun.write(
    join(context, "start.js"),
    `Bun.serve({ hostname: "0.0.0.0", port: Number(process.env.BRAIN_PORT), fetch: () => new Response(process.env.REN_BRAIN_ID) })\n`,
  )
  await Bun.write(
    join(context, "Dockerfile"),
    `FROM oven/bun:1.4.2-slim
RUN useradd --create-home user
COPY start.sh /opt/ren/
RUN chmod 0755 /opt/ren/start.sh
COPY --chown=user:user start.js /home/user/.ren/code/starter/0000000000000001/
RUN cd /home/user/.ren/code/starter/0000000000000001 && touch .ready iron-proxy && chmod +x iron-proxy && chown -R user:user /home/user/.ren
ENV BRAIN_PORT=4800
CMD ["/opt/ren/start.sh"]
`,
  )
  const tag = `ren-self-host-docker-test:${owner}`
  const built = Bun.spawnSync(["docker", "build", "--quiet", "--tag", tag, context], { stderr: "pipe" })
  if (built.exitCode !== 0) throw new Error(`docker build: ${built.stderr.toString()}`)
  return tag
})

const it = testEffect(Layer.mergeAll(BunServices.layer, FetchHttpClient.layer))

describe.skipIf(!hasDocker)("the self-hosted Docker provider", () => {
  it.live(
    "makes one container for a brain's generation however often it is asked, starts its brain with the variables Ren gives, a new one for the next generation, and destroys it",
    () =>
      Effect.gen(function* () {
        const tag = yield* image
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => Bun.spawnSync(["docker", "image", "rm", "--force", tag], { stdout: "ignore" })),
        )
        const provider = yield* SelfHostDocker.provider.pipe(
          Effect.flatMap(MachineProvider.managed),
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({ SELF_HOST_MACHINE_IMAGE: tag, SELF_HOST_DOCKER_OWNER: owner }),
            ),
          ),
        )
        const brainId = Brain.ID.create()
        const input = {
          labels: {
            kind: "brain" as const,
            id: brainId,
            generation: 1,
            organizationId: Auth.OrganizationID.create(),
            spaceId: Space.ID.create(),
          },
          config: yield* provider.check({}),
          variables: { REN_BRAIN_ID: brainId },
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
        const url = (yield* provider.life.resume(binding, MachineProvider.unrestricted)).url
        const answer = yield* Effect.tryPromise(() => fetch(url).then((response) => response.text())).pipe(
          Effect.retry({ times: 50, schedule: Schedule.spaced("200 millis") }),
        )
        expect(answer).toBe(brainId)
        yield* Effect.fromNullishOr(provider.rest?.(binding)).pipe(Effect.flatten)
        expect(yield* Effect.exit(Effect.tryPromise(() => fetch(url)))).toMatchObject({ _tag: "Failure" })
        const again = (yield* provider.life.resume(binding, MachineProvider.unrestricted)).url
        yield* Effect.tryPromise(() => fetch(again)).pipe(
          Effect.retry({ times: 50, schedule: Schedule.spaced("200 millis") }),
        )
        expect(
          (yield* provider.life.list).map((listed) => ({
            kind: listed.kind,
            id: listed.id,
            generation: listed.generation,
          })),
        ).toEqual(
          expect.arrayContaining([
            { kind: "brain", id: brainId, generation: 1 },
            { kind: "brain", id: brainId, generation: 2 },
          ]),
        )
        yield* provider.life.destroy(binding)
        yield* provider.life.destroy(binding)
        expect((yield* provider.life.resume(binding, MachineProvider.unrestricted).pipe(Effect.flip))._tag).toBe(
          "MachineProvider.Gone",
        )
      }),
    180_000,
  )
})
