export * as WebhookSetup from "./webhook-setup.js"

import type { SessionMessage } from "@ren/schema/session/message"
import { Space } from "@ren/schema/space"
import { Webhook } from "@ren/schema/webhook"
import { Option, Predicate, Schema } from "effect"
import { ToolState } from "./tool-state.js"

const Reference = Schema.Struct({ id: Webhook.ID, spaceId: Space.ID })
export type Reference = typeof Reference.Type
const isReference = Schema.is(Reference)
const isCreated = Schema.is(
  Schema.Struct({ ...Reference.fields, mode: Webhook.Mode, hasSigningSecret: Schema.Boolean }),
)
const parse = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))
const calls = Schema.decodeUnknownOption(Schema.Array(Schema.Struct({ tool: Schema.String, status: Schema.String })))

const references = (value: unknown, mode: "create" | "get" | "setup"): ReadonlyArray<Reference> => {
  if (typeof value === "string")
    return Option.match(parse(value), { onNone: () => [], onSome: (data) => references(data, mode) })
  if (!Predicate.isObjectOrArray(value)) return []
  if ("webhookSetup" in value) return references(value.webhookSetup, "setup")
  if ((mode === "setup" && isReference(value)) || (mode === "create" && isCreated(value)))
    return [{ id: value.id, spaceId: value.spaceId }]
  return Object.values(value).flatMap((item) => references(item, mode))
}

export const unique = (hooks: ReadonlyArray<Reference>) => [...new Map(hooks.map((hook) => [hook.id, hook])).values()]

export const of = (content: SessionMessage.Tool): ReadonlyArray<Reference> => {
  if (content.state.status !== "completed") return []
  const tools =
    content.name === "execute"
      ? Option.getOrElse(calls(ToolState.metadata(content).toolCalls), () => [])
          .filter((call) => call.status === "completed")
          .map((call) => call.tool)
      : []
  const create = content.name.endsWith("_webhook_create") || tools.includes("ren.webhook_create")
  if (!create && !tools.includes("ren.webhook_get")) return []
  return unique(references(ToolState.output(content), create ? "create" : "get"))
}

export const shown = (content: SessionMessage.Tool) => of(content).length > 0
