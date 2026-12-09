export * as SessionPermissions from "./permissions.js"

import { Schema } from "effect"
import { Permission } from "../permission.js"

export const Level = Schema.Literals(["ren", "organization", "space", "agent"]).annotate({
  identifier: "SessionPermissions.Level",
  description: "Where a rule is set: Ren’s own settings, the organization’s, the chat’s space’s or the chat’s agent’s.",
})
export type Level = typeof Level.Type

export interface Rule extends Schema.Schema.Type<typeof Rule> {}
export const Rule = Schema.Struct({ ...Permission.Rule.fields, level: Level }).annotate({
  identifier: "SessionPermissions.Rule",
})

export interface Decision extends Schema.Schema.Type<typeof Decision> {}
export const Decision = Schema.Struct({
  action: Schema.String,
  resource: Schema.String,
  effect: Schema.Literals(["allow", "ask", "deny"]).annotate({
    description: "What Ren does with the request in this chat. `ask` waits until a person in the chat approves it.",
  }),
  rules: Schema.Array(Rule).annotate({ description: "The rules that match the request. With none, Ren allows it." }),
}).annotate({
  identifier: "SessionPermissions.Decision",
  description: "What Ren decides for one request of the chat’s agent.",
})

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  agent: Schema.String.annotate({
    description: "The agent that the chat runs. The rules of the level `agent` are its own.",
  }),
  interactive: Schema.Boolean.annotate({
    description:
      "Whether a person can approve a request in the chat. Nobody can in a chat that a schedule, a webhook or a channel started, so `ask` works like `deny` there.",
  }),
  rules: Schema.Array(Rule).annotate({
    description: "Every rule that applies in the chat, from Ren’s level to the agent’s.",
  }),
  note: Schema.String.annotate({ description: "How Ren combines the rules in this chat." }),
  decision: Schema.optionalKey(Decision),
}).annotate({
  identifier: "SessionPermissions.Info",
  description: "The permission rules that apply in a chat, each with the level that sets it.",
})
