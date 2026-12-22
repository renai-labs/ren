export * as UsageSearch from "./usage-search.js"

import { Schema, Struct } from "effect"
import { Insights } from "../../lib/insights.js"

export const Breakdown = Schema.Literals(["space", "member", "agent", "model"])
export type Breakdown = typeof Breakdown.Type

export const Search = Schema.Struct({
  period: Schema.optional(Insights.Period),
  ...Struct.Record(Breakdown.literals, Schema.optional(Schema.String)),
})
export type Search = typeof Search.Type

type Change = (next: Partial<Search>) => void

type Scope = { scope: Insights.Scope; search: Search }
export type Bindings = Scope & { onSearchChange: Change }
