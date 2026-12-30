export * as MachineProvider from "./machine-provider.js"

import { Schema } from "effect"

export const ID = Schema.NonEmptyString.pipe(
  Schema.brand("MachineProvider.ID"),
  Schema.annotate({ identifier: "MachineProvider.ID" }),
)
export type ID = typeof ID.Type

export const BrainKind = Schema.Literals(["HasOwnHand", "NeedsHand"]).annotate({
  identifier: "MachineProvider.BrainKind",
  description:
    "HasOwnHand: a machine that runs a brain can run its tools too. NeedsHand: the brain needs a separate hand.",
})
export type BrainKind = typeof BrainKind.Type

export const Placement = Schema.Literals(["colocated", "remote", "standard", "device", "none"]).annotate({
  identifier: "MachineProvider.Placement",
})
export type Placement = typeof Placement.Type

const choices: Readonly<Record<BrainKind, ReadonlyArray<Placement>>> = {
  HasOwnHand: ["colocated", "remote", "standard", "device", "none"],
  NeedsHand: ["remote", "standard", "device"],
}

export const handChoices = (brain: BrainKind) => choices[brain]

export const defaultHand = (brain: BrainKind) =>
  brain === "HasOwnHand" ? ({ placement: "colocated" } as const) : ({ placement: "standard" } as const)

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  id: ID,
  title: Schema.String,
  description: Schema.String,
  configSchema: Schema.Json.annotate({
    description: "A JSON Schema document (draft 2020-12) of the provider’s config.",
  }),
  canLimitHosts: Schema.Boolean.annotate({ description: "Its machines can keep to a list of hosts." }),
  canColocate: Schema.Boolean.annotate({
    description: "Its machines can run a brain and its tools on one machine: its templates can be co-located hands.",
  }),
  life: Schema.Literals(["Managed", "OnDemand", "Connected"]).annotate({
    description:
      "Managed: Ren makes and destroys its machines. OnDemand: its platform starts them. Connected: a person does.",
  }),
  brain: Schema.NullOr(BrainKind).annotate({ description: "Null: its machines cannot run a brain." }),
  isHand: Schema.Boolean.annotate({ description: "Its machines can be a separate hand." }),
}).annotate({ identifier: "MachineProvider.Info" })

export const Infos = Schema.Array(Info).annotate({ identifier: "MachineProvider.Infos" })
