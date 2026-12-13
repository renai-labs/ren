export * as HostMcp from "./host-mcp.js"

import { Auth } from "@ren/schema/auth"
import type { Channel } from "@ren/schema/channel"
import { Session } from "@ren/schema/session"
import { Option, Schema } from "effect"

export const path = "/mcp"

export const Tool = Schema.Struct({
  name: Schema.String,
  description: Schema.optional(Schema.String),
  inputSchema: Schema.Record(Schema.String, Schema.Unknown),
  outputSchema: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
})
export interface Tool extends Schema.Schema.Type<typeof Tool> {}

export const Catalog = Schema.Struct({ tools: Schema.Array(Tool), instructions: Schema.String })
export interface Catalog extends Schema.Schema.Type<typeof Catalog> {}

export const channelServers: Readonly<
  Partial<Record<Channel.Provider, { readonly reply: string; readonly posting: ReadonlyArray<string> }>>
> = {
  slack: {
    reply: "send_message",
    posting: [
      "send_message",
      "schedule_message",
      "edit_message",
      "delete_message",
      "add_reaction",
      "remove_reaction",
      "create_canvas",
      "update_canvas",
    ],
  },
}

export const brainTools = [
  "artifact_create",
  "artifact_update",
  "artifact_read",
  "artifact_delete",
  "artifact_status",
] as const

export type BrainTool = (typeof brainTools)[number]

export const channelPath = (provider: Channel.Provider): `${typeof path}/${Channel.Provider}` => `${path}/${provider}`

// oxlint-disable-next-line ren/no-comments -- no x-ren- prefix: the egress removes x-ren-* headers from every request (credentials README row 24).
export const sessionHeader = "ren-session"

export const userHeader = "ren-user"

const decodeSession = Schema.decodeUnknownOption(Session.ID)

const decodeUser = Schema.decodeUnknownOption(Auth.UserID)

export interface Chat {
  readonly sessionId: Session.ID
  readonly userId: Auth.UserID | undefined
}

export const chatOf = (headers: Headers): Option.Option<Chat> => {
  const sessionId = decodeSession(headers.get(sessionHeader))
  const sender = headers.get(userHeader)
  if (Option.isNone(sessionId)) return Option.none()
  // ast-grep-ignore: no-nullish-comparison, -- an empty ren-user names no valid sender and is refused, not read as absent
  if (sender === null) return Option.some({ sessionId: sessionId.value, userId: undefined })
  return Option.map(decodeUser(sender), (userId) => ({ sessionId: sessionId.value, userId }))
}
