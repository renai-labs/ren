import { expect, test } from "bun:test"
import { Agent } from "@ren/schema/agent"
import type { SessionMessage } from "@ren/schema/session/message"
import { Space } from "@ren/schema/space"
import { DateTime } from "effect"
import { ChannelConnect } from "../src/channel-connect.js"

const request = {
  provider: "github" as const,
  spaceId: Space.ID.create(),
  agentId: Agent.ID.create(),
  triggers: [{ id: "pull_request_ready" }],
}

test("code mode: an execute call that asks to link a channel shows its card, and other calls keep their tool row", () => {
  const tool = (call: string, output: unknown): SessionMessage.Tool => ({
    type: "tool",
    id: "execute",
    name: "execute",
    state: {
      status: "completed",
      input: { code: `return await tools.ren.${call}({ provider: "github" })` },
      metadata: { toolCalls: [{ tool: `ren.${call}`, status: "completed", input: { provider: "github" } }] },
      content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
    },
    time: { created: DateTime.makeUnsafe(1), completed: DateTime.makeUnsafe(2) },
  })
  expect(ChannelConnect.of(tool("channel_install_request_connect", { linked: request }))).toEqual([request])
  expect(ChannelConnect.shown(tool("channel_place_list", request))).toBe(false)
})
