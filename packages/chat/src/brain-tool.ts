export * as BrainTool from "./brain-tool.js"

import type { SessionMessage } from "@ren/schema/session/message"
import { Option, Predicate, Schema } from "effect"
import { ToolState } from "./tool-state.js"

const parse = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))
const calls = Schema.decodeUnknownOption(Schema.Array(Schema.Struct({ tool: Schema.String, status: Schema.String })))

const hasCalled = (content: SessionMessage.Tool, tool: string) =>
  content.name.endsWith(`_${tool}`) ||
  (content.name === "execute" &&
    Option.exists(calls(ToolState.metadata(content).toolCalls), (list) =>
      list.some((call) => call.status === "completed" && call.tool === `ren.${tool}`),
    ))

const search = <A>(value: unknown, is: (value: unknown) => value is A): ReadonlyArray<A> => {
  if (is(value)) return [value]
  if (typeof value === "string")
    return Option.match(parse(value), { onNone: () => [], onSome: (parsed) => search(parsed, is) })
  return Predicate.isObjectOrArray(value) ? Object.values(value).flatMap((each) => search(each, is)) : []
}

// oxlint-disable-next-line ren/no-comments -- The agent calls a tool of the brain by itself or from code, which can return its answer inside another value.
export const answers = <A>(content: SessionMessage.Tool, tool: string, is: (value: unknown) => value is A) =>
  content.state.status === "completed" && hasCalled(content, tool) ? search(ToolState.output(content), is) : []
