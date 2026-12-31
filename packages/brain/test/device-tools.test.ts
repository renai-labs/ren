import { expect, setDefaultTimeout } from "bun:test"
import { TestHand, testEffect } from "@ren/executor/testing"
import { Machine } from "@ren/schema/machine"
import type { SessionHand } from "@ren/schema/session-hand"
import { Effect, Option } from "effect"
import { mkdtemp, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { TestGitHub } from "./lib/github.js"
import { ReferenceChat } from "./lib/reference-chat.js"
import { FakeRen } from "./lib/ren.js"

setDefaultTimeout(60_000)

const machineId = Machine.ID.create()
const workspace = await realpath(await mkdtemp(join(tmpdir(), "ren-hand-")))
const it = testEffect(TestHand.layer({ machineId, workspace }))

const cloud = (
  name: string,
  computer: Pick<SessionHand.Offer, "os" | "arch" | "platforms"> = {},
): SessionHand.Offer => ({
  hand: { placement: "colocated" },
  group: "cloud",
  name,
  ownerName: null,
  isDefault: false,
  isOnline: true,
  offlineSince: null,
  sessionsPerMachine: null,
  ...computer,
})

it.live("an agent lists the devices and asks Ren for a move by name, and reads why Ren refuses", () =>
  Effect.gen(function* () {
    const ren = yield* Effect.acquireRelease(
      Effect.sync(() => FakeRen.start()),
      (fake) => Effect.promise(() => fake.stop()),
    )
    const github = yield* TestGitHub.make({ repo: `docs-${crypto.randomUUID().slice(0, 8)}` })
    const chat = yield* Effect.flatMap(TestHand.url, (url) =>
      ReferenceChat.open(
        { url, machineId, directoryOf: (sessionId) => join(workspace, sessionId) },
        github,
        {},
        undefined,
        {
          ren: {
            address: Effect.succeed(Option.some(ren.url)),
            token: Effect.promise(() => FakeRen.brainToken()).pipe(Effect.map(Option.some)),
          },
        },
      ),
    )
    ren.offers([
      cloud("Space device", { os: "linux", arch: "x64", platforms: ["web", "android"] }),
      cloud("Twin"),
      cloud("Twin"),
    ])
    const call = (code: string) => chat.tool("execute", { code })
    const tools = () => call('return (await search({ namespace: "ren", limit: 100 })).items.map((item) => item.path)')
    expect(JSON.stringify(yield* tools())).not.toContain("move_chat")
    yield* chat.pull([], { canMove: true })
    expect(JSON.stringify(yield* tools())).toContain("move_chat")
    const move = (device: string) =>
      call(`return await tools.ren.move_chat({ device: ${JSON.stringify(device)}, reason: "asked" })`)
    const listed = JSON.stringify(yield* call("return JSON.stringify(await tools.ren.list_devices({}))")).replaceAll(
      "\\",
      "",
    )
    expect(listed).toContain(
      '"name":"Space device","group":"cloud","ownerName":null,"isOnline":true,"os":"linux","arch":"x64","platforms":["web","android"]}',
    )
    expect(listed).toContain('"name":"Twin","group":"cloud","ownerName":null,"isOnline":true}')
    expect(JSON.stringify(yield* move("Mac Pro"))).toContain("cannot move to")
    expect(JSON.stringify(yield* move("Twin"))).toContain("2 devices have the name")
    expect(ren.moves).toEqual([])
    expect(JSON.stringify(yield* move("Space device"))).toContain("Moves by agents are off for Mac mini.")
    expect(ren.moves).toEqual([
      { to: { placement: "colocated" }, reason: "asked", messageId: expect.stringMatching(/^msg_/u) },
    ])
  }),
)
