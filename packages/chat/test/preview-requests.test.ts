import { describe, expect, test } from "bun:test"
import { Preview } from "@ren/schema/preview"
import { PreviewRequest } from "@ren/schema/preview-request"
import { SessionMessage } from "@ren/schema/session/message"
import { Schema } from "effect"
import { PreviewRequests } from "../src/index.js"

const decode = Schema.decodeUnknownSync(SessionMessage.Info)

const says = (text: string) => decode({ id: SessionMessage.ID.create(), type: "user", time: { created: 1 }, text })

const calls = (tool: string, output: unknown, status = "completed") =>
  decode({
    id: SessionMessage.ID.create(),
    type: "assistant",
    agent: "ren",
    model: { id: "m", providerID: "p" },
    time: { created: 2 },
    content: [
      {
        type: "tool",
        id: "call_1",
        name: "execute",
        time: { created: 2, completed: 3 },
        state: {
          status: "completed",
          input: {},
          content: [{ type: "text", text: JSON.stringify(output) }],
          metadata: { toolCalls: [{ tool: `ren.${tool}`, status }] },
        },
      },
    ],
  })

const asks = (request: PreviewRequest.Input, status?: string) =>
  calls("preview_request", { id: PreviewRequest.ID.create(), request }, status)

const steps = [{ name: "Android Emulator", detail: "Runs the phone", by: "ren" }] as const
const install = { platform: "android", ask: "install", steps } as const
const manual = {
  platform: "ios",
  ask: "manual",
  steps: [{ name: "Install Xcode", detail: "Get it from the App Store.", by: "person" }],
} as const

const openAsks = (...messages: ReadonlyArray<SessionMessage.Info>) =>
  PreviewRequests.open(messages).map((each) => `${each.question.platform} ${each.question.ask}`)

describe("what a platform still needs from the person", () => {
  test("a question waits until the next message, and a yes names what it covers", () => {
    expect(openAsks(asks(install))).toEqual(["android install"])
    expect(openAsks(asks(install), says("What does the license say?"))).toEqual([])
    expect(PreviewRequests.answers.install(install)).toBe("Yes, set up Android on this device: Android Emulator.")
  })

  test("steps at the device wait while the person writes about other things, until an answer of the card", () => {
    const asked = asks(manual)
    expect(openAsks(asked, says("Also make the total bold."))).toEqual(["ios manual"])
    for (const answer of [
      PreviewRequests.answers.checkAgain(manual),
      PreviewRequests.answers.cancel(manual),
      PreviewRequests.answers.otherDevice(manual),
    ])
      expect(openAsks(asked, says(answer))).toEqual([])
  })

  test("a new request, a withdrawal and a live preview of the platform end the old one, and only that", () => {
    const other = {
      platform: "ios",
      ask: "device",
      devices: [{ name: "Studio", detail: "Yours", isOnline: true }],
    } as const
    expect(openAsks(asks(manual), asks(other))).toEqual(["ios device"])
    expect(openAsks(asks(manual), asks({ platform: "ios", ask: "withdraw" }))).toEqual([])
    const show = (kind: Preview.Kind) =>
      calls("preview_show", { preview: { id: Preview.ID.create(), kind, name: "Shop", address: "localhost:3000" } })
    expect(openAsks(asks(manual), show("ios"))).toEqual([])
    expect(openAsks(asks(manual), show("web"))).toEqual(["ios manual"])
    expect(openAsks(asks(manual), show("artifact"))).toEqual(["ios manual"])
  })

  test("a call that failed asks nothing", () => {
    expect(openAsks(asks(install, "error"))).toEqual([])
  })
})
