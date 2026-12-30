export * as StandardHand from "./standard-hand.js"

import type { MachineProvider } from "@ren/schema/machine-provider"
import { Option } from "effect"
import { Machines } from "./machines.js"

// oxlint-disable-next-line ren/no-comments -- Whether this Ren can make its standard machine. The menu, the check of a pick and the tools of a chat all read it.
export const isAvailable = () => false

// oxlint-disable-next-line ren/no-comments -- What the brains of a provider can use as a hand. Null is the deployment's own provider, and a Ren that runs brains on Cloudflare registers none. None: this Ren does not know the provider, so nobody may change the hands of its brains.
export const brainKindOf = (
  registry: Pick<Machines.Providers, "providers" | "defaultBrain">,
  provider: string | null,
): Option.Option<MachineProvider.BrainKind> => {
  if (!provider && Machines.brains(registry).length === 0) return Option.some("NeedsHand")
  return Option.map(provider ? Machines.brain(registry, provider) : registry.defaultBrain, (found) => found.brain._tag)
}
