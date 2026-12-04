export * as ChannelConnect from "./channel-connect.js"

import { Channel } from "@ren/schema/channel"
import type { SessionMessage } from "@ren/schema/session/message"
import { Option, Predicate, Schema } from "effect"
import { ToolState } from "./tool-state.js"

const Request = Schema.Struct({
  provider: Channel.Provider,
  spaceId: Schema.String,
  agentId: Schema.optionalKey(Schema.String),
  triggers: Schema.Array(Schema.Struct({ id: Schema.String, prompt: Schema.optionalKey(Schema.String) })),
})
export type Request = typeof Request.Type

const isRequest = Schema.is(Request)

const parse = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

const calls = Schema.decodeUnknownOption(Schema.Array(Schema.Struct({ tool: Schema.String })))

const called = (content: SessionMessage.Tool) =>
  content.name.endsWith("_channel_install_request_connect") ||
  (content.name === "execute" &&
    Option.exists(calls(ToolState.metadata(content).toolCalls), (list) =>
      list.some((call) => call.tool.endsWith(".channel_install_request_connect")),
    ))

const found = (value: unknown): ReadonlyArray<Request> => {
  if (isRequest(value)) return [value]
  if (typeof value === "string") return Option.match(parse(value), { onNone: () => [], onSome: found })
  return Predicate.isObjectOrArray(value) ? Object.values(value).flatMap(found) : []
}

export const of = (content: SessionMessage.Tool) =>
  content.state.status === "completed" && called(content)
    ? found(ToolState.output(content) ?? "").filter(
        (request, index, all) =>
          all.findIndex(
            (each) =>
              each.provider === request.provider &&
              each.spaceId === request.spaceId &&
              each.agentId === request.agentId,
          ) === index,
      )
    : []

export const shown = (content: SessionMessage.Tool) => of(content).length > 0
