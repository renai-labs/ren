export * as Workload from "./workload.js"

import { Schema } from "effect"
import { Brain } from "./brain.js"
import { Hand } from "./hand.js"
import { Machine } from "./machine.js"

const Generation = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))

export const Kind = Schema.Literals(["brain", "hand"]).annotate({ identifier: "Workload.Kind" })
export type Kind = typeof Kind.Type

export const Info = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("brain"), id: Brain.ID, generation: Generation }),
  Schema.Struct({ kind: Schema.Literal("hand"), id: Schema.Union([Hand.ID, Machine.ID]), generation: Generation }),
]).annotate({
  identifier: "Workload.Info",
  description: "Code that runs for Ren, a brain or a hand, in one generation of its machine.",
})
export type Info = typeof Info.Type

// oxlint-disable-next-line ren/no-comments -- A brain or a hand whose platform does not say which generation ran.
export type AnyGeneration =
  | (Omit<Extract<Info, { readonly kind: "brain" }>, "generation"> & { readonly generation?: never })
  | (Omit<Extract<Info, { readonly kind: "hand" }>, "generation"> & { readonly generation?: never })

export const key = (workload: Info | AnyGeneration) =>
  [workload.kind, workload.id, ...(workload.generation ? [workload.generation] : [])].join(":")
