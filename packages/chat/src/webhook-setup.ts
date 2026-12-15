export * as WebhookSetup from "./webhook-setup.js"

import type { SessionMessage } from "@ren/schema/session/message"
import { Webhook } from "@ren/schema/webhook"
import { Option, Predicate, Schema } from "effect"
import { ToolState } from "./tool-state.js"

export type Reference = Webhook.SetupRequest

const isReference = Schema.is(Webhook.SetupRequest)
const parse = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))
const calls = Schema.decodeUnknownOption(Schema.Array(Schema.Struct({ tool: Schema.String, status: Schema.String })))

const showing = ["webhook_create", "webhook_requestSetup"]

const called = (content: SessionMessage.Tool) =>
  showing.some((tool) => content.name.endsWith(`_${tool}`)) ||
  (content.name === "execute" &&
    Option.exists(calls(ToolState.metadata(content).toolCalls), (list) =>
      list.some((call) => call.status === "completed" && showing.some((tool) => call.tool === `ren.${tool}`)),
    ))

const references = (value: unknown): ReadonlyArray<Reference> => {
  if (isReference(value)) return [{ id: value.id, spaceId: value.spaceId }]
  if (typeof value === "string") return Option.match(parse(value), { onNone: () => [], onSome: references })
  return Predicate.isObjectOrArray(value) ? Object.values(value).flatMap(references) : []
}

export const unique = (hooks: ReadonlyArray<Reference>) => [...new Map(hooks.map((hook) => [hook.id, hook])).values()]

export const of = (content: SessionMessage.Tool): ReadonlyArray<Reference> =>
  content.state.status === "completed" && called(content) ? unique(references(ToolState.output(content))) : []

export const shown = (content: SessionMessage.Tool) => of(content).length > 0
