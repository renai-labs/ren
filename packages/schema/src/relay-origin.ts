export * as RelayOrigin from "./relay-origin.js"

import { Schema } from "effect"

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  fromSessionId: Schema.String,
  fromTitle: Schema.NullOr(Schema.String),
  agent: Schema.String.annotate({ description: "The name of the agent that sent it from that chat." }),
  person: Schema.String.annotate({ description: "The person the agent acted for, as their name and email." }),
}).annotate({
  identifier: "RelayOrigin.Info",
  description: "The chat that an agent sent a message from, on behalf of the person it acts for.",
})
