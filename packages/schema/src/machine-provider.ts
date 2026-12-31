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

const Seconds = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

export interface Price extends Schema.Schema.Type<typeof Price> {}
export const Price = Schema.Struct({
  microUsdPerHour: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  billedEverySeconds: Seconds.annotate({ description: "A run is billed in steps of this length." }),
  minimumSeconds: Seconds.annotate({ description: "The least time that one run is billed for. 0: no minimum." }),
  renewsEverySeconds: Schema.NullOr(Seconds).annotate({
    description:
      "The term after which the machine is billed again until someone ends it. Null: no term; it is billed only while it runs.",
  }),
}).annotate({ identifier: "MachineProvider.Price" })

export interface Offer extends Schema.Schema.Type<typeof Offer> {}
export const Offer = Schema.Struct({
  config: Schema.Record(Schema.String, Schema.Json).annotate({
    description: "The values of the provider’s config that have this price.",
  }),
  providerPrice: Price.annotate({ description: "What the provider charges this Ren, at its public list price." }),
  customerPrice: Schema.NullOr(Price).annotate({
    description: "What Ren charges a customer. Null: this Ren knows no such price; do not show the provider’s as one.",
  }),
  notIncluded: Schema.Array(Schema.String).annotate({
    description: "What the provider also bills to the account of this Ren, outside this price.",
  }),
}).annotate({ identifier: "MachineProvider.Offer" })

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
  prices: Schema.optionalKey(Schema.Array(Offer)).annotate({
    description: "What its machines cost while they run. Absent: this Ren knows no price.",
  }),
}).annotate({ identifier: "MachineProvider.Info" })

export const Infos = Schema.Array(Info).annotate({ identifier: "MachineProvider.Infos" })
