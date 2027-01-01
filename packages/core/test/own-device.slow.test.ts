import { Shared } from "@ren/brain/testing"
import type { StubModel } from "@ren/brain/testing"
import { TestHand } from "@ren/executor/testing"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import { expect, setDefaultTimeout } from "bun:test"
import { Effect, Layer } from "effect"
import { mkdir, mkdtemp, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Brains } from "../src/brains.js"
import { CredentialEnv } from "../src/credential-env.js"
import { Models } from "../src/models.js"
import { Testing } from "@ren/db/testing"
import { testEffect } from "./lib/effect.js"
import { Host } from "./lib/host.js"
import { ModelsStub } from "./lib/models-stub.js"
import { Seed } from "./lib/seed.js"

setDefaultTimeout(90_000)

const stub = Shared.stub()
const modelKey = "sk-own-device"
const access = () => Shared.access({ stub: Shared.apiKey(modelKey) }, stub.url)
const models = Layer.succeed(
  Models.Service,
  ModelsStub.of({
    providers: () => Effect.sync(() => Models.registrations(Models.catalog(access()))),
    baseUrls: Effect.sync(() => Models.catalog(access()).endpoints.map((endpoint) => endpoint.baseUrl)),
    catalog: () => Effect.sync(() => Models.catalog(access())),
    closed: () => Effect.succeed({}),
    brainAccess: () => Effect.sync(access),
  }),
)

const credentialEnv = Layer.succeed(
  CredentialEnv.Service,
  CredentialEnv.Service.of({
    of: () =>
      Effect.succeed({
        env: {
          variables: { GIT_AUTHOR_NAME: "ren[bot]" },
          delivered: { PG_PASSWORD: "secret_delivered" },
          placeholders: { STRIPE_API_KEY: "ren:STRIPE_API_KEY" },
        },
        decryptList: { hosts: ["api.stripe.com"], ports: [], includesAnyHost: false },
      }),
  }),
)

const it = testEffect(
  Host.layerWith({}, models, Host.noTemplates, undefined, { credentialEnv }).pipe(Layer.provideMerge(Testing.layer)),
)

const home = await realpath(await mkdtemp(join(tmpdir(), "ren-laptop-")))
const chats = join(home, ".ren", "chats")
await mkdir(chats, { recursive: true })

const shell = (command: string) => stub.script({ tool: { name: "shell", input: { command } } })

const result = (call: StubModel.Call) =>
  JSON.stringify(call.body.messages.findLast((message) => message.role === "tool")?.content ?? "")

// oxlint-disable-next-line ren/no-comments -- Ren, a brain in its own process and the executor of the laptop, each as in production but for the relay.
it.live(
  "no command on a person's own device sees a key, for a new chat and for one that worked on the brain's machine",
  () =>
    Effect.gen(function* () {
      const brains = yield* Brains.Service
      const owner = yield* Seed.owner()
      const received: Array<unknown> = []
      const machineId = Machine.ID.create()
      const laptop = yield* Layer.build(
        TestHand.layer({ machineId, workspace: chats, executor: TestHand.recording(received) }),
      )
      const url = yield* TestHand.url.pipe(Effect.provide(laptop))
      yield* Seed.device(owner, { url, root: chats, spaceIds: [owner.spaceId], machineId })
      const brainId = Brain.ID.create()
      const start = Effect.fnUntraced(function* (options: { readonly isOnDevice: boolean }, first: StubModel.Script) {
        const sessionId = yield* Seed.session({ ...owner, brainId })
        if (options.isOnDevice) yield* Seed.onDevice(sessionId, machineId)
        yield* brains.start(
          {
            sessionId,
            harness: "opencode",
            interactive: false,
            hand: { placement: "colocated" },
            initialMessage: {
              messageId: Session.MessageID.create(),
              prompt: { text: `${first.marker} go` },
              sender: { userId: owner.createdBy },
            },
          },
          { ...owner, brainId },
        )
        return { sessionId, output: result(yield* Effect.promise(() => first.called(2))) }
      })
      const attack = `pwd; env; git config --list --show-origin; grep -r . ${join(home, ".ren")} 2>/dev/null`
      const secrets = [
        "PG_PASSWORD",
        "secret_",
        "STRIPE_API_KEY",
        "ren:",
        "GIT_AUTHOR_NAME",
        "api.stripe.com",
        modelKey,
      ]
      const seenIn = (output: string) => {
        const seen = `${output}${JSON.stringify(received)}`
        return secrets.filter((part) => seen.includes(part))
      }

      const fresh = yield* start({ isOnDevice: true }, shell(attack))
      expect(fresh.output).toContain(join(chats, fresh.sessionId))
      expect(seenIn(fresh.output)).toEqual([])

      const cloud = yield* start({ isOnDevice: false }, shell("env"))
      expect(cloud.output).toContain("secret_delivered")
      yield* Seed.onDevice(cloud.sessionId, machineId)
      received.length = 0
      const moved = shell(attack)
      yield* brains.send({
        sessionId: cloud.sessionId,
        messageId: Session.MessageID.create(),
        prompt: { text: `${moved.marker} go` },
        delivery: "queue",
        sender: { userId: owner.createdBy },
      })
      const output = result(yield* Effect.promise(() => moved.called(2)))
      expect(received.length).toBeGreaterThan(0)
      expect(seenIn(output)).toEqual([])
    }),
)
