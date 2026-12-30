export * as Machines from "./machines.js"

import type { Brain } from "@ren/schema/brain"
import type { Machine } from "@ren/schema/machine"
import { Context, Effect, Layer, Option, Schema } from "effect"
import type { MachineProvider } from "./machine-provider.js"

export class ProviderMissing extends Schema.TaggedError<ProviderMissing>()("Machines.ProviderMissing", {
  provider: Schema.String,
}) {
  override get message() {
    return `This Ren does not register the machine provider ${this.provider}`
  }
}

export type BrainProvider = MachineProvider.Provider & {
  readonly brain: MachineProvider.BrainSupport<Schema.Json>
}

export type HandProvider = MachineProvider.Provider & { readonly hand: MachineProvider.HandSupport }

export interface Providers {
  readonly providers: ReadonlyArray<MachineProvider.Provider>
  readonly get: (id: string) => Effect.Effect<MachineProvider.Provider, ProviderMissing>
  // oxlint-disable-next-line ren/no-comments -- For new brains of a space that names no provider. None: this Ren makes no machines for brains.
  readonly defaultBrain: Option.Option<BrainProvider>
  readonly standardHand: Option.Option<HandProvider>
}

// oxlint-disable-next-line ren/no-comments -- Every machine provider of this deployment, in the order of its settings.
export class Registry extends Context.Service<Registry, Providers>()("@ren/core/Machines/Registry") {}

const canBeBrain = (provider: MachineProvider.Provider): provider is BrainProvider => Boolean(provider.brain)

const canBeHand = (provider: MachineProvider.Provider): provider is HandProvider => Boolean(provider.hand)

export const brains = (registry: Pick<Providers, "providers">) => registry.providers.filter(canBeBrain)

export const hands = (registry: Pick<Providers, "providers">) => registry.providers.filter(canBeHand)

export const brain = (registry: Pick<Providers, "providers">, id: string | null) =>
  Option.fromUndefinedOr(brains(registry).find((provider) => provider.id === id))

export const hand = (registry: Pick<Providers, "providers">, id: string | null) =>
  Option.fromUndefinedOr(hands(registry).find((provider) => provider.id === id))

export const layer = <E = never, R = never>(providers: ReadonlyArray<Effect.Effect<MachineProvider.Provider, E, R>>) =>
  Layer.effect(
    Registry,
    Effect.gen(function* () {
      const all = yield* Effect.all(providers)
      const ids = all.map((provider) => provider.id)
      if (new Set<string>(ids).size !== ids.length)
        return yield* Effect.die(new Error(`Two providers share an id: ${ids.join(", ")}`))
      return {
        providers: all,
        get: (id) =>
          Effect.fromNullishOr(all.find((provider) => provider.id === id)).pipe(
            Effect.mapError(() => new ProviderMissing({ provider: id })),
          ),
        defaultBrain: Option.fromUndefinedOr(all.find(canBeBrain)),
        standardHand: Option.fromUndefinedOr(
          hands({ providers: all }).find((provider) => Boolean(provider.images) || Boolean(provider.systemImage)),
        ),
      } satisfies Providers
    }),
  )

export const defaultBrain = Effect.flatMap(Registry, (registry) =>
  Option.match(registry.defaultBrain, {
    onNone: () => Effect.die(new Error("This Ren registers no provider for brains")),
    onSome: Effect.succeed,
  }),
)

// oxlint-disable-next-line ren/no-comments -- A brain that runs no tools itself serves one chat, whatever the space's setting: the setting counts again on a provider that can share.
export const scopeOf = (
  registry: Pick<Providers, "providers" | "defaultBrain">,
  space: { readonly provider: string | null; readonly scope: Brain.Scope },
): Brain.Scope => {
  const provider = space.provider ? brain(registry, space.provider) : registry.defaultBrain
  return Option.exists(provider, (found) => found.brain._tag === "NeedsHand") ? "session" : space.scope
}

// oxlint-disable-next-line ren/no-comments -- The brains whose platform starts them, such as Cloudflare. Ren makes no machine for these.
export const isOnDemand = (provider: Pick<BrainProvider, "life">) => provider.life._tag === "OnDemand"

// oxlint-disable-next-line ren/no-comments -- What a caller gets for a machine that it wants to use now. `since` is when the machine entered its phase.
export type Access<Target> =
  | { readonly _tag: "Ready"; readonly target: Target }
  | { readonly _tag: "Starting"; readonly phase: Machine.Phase; readonly since: Date }
  | { readonly _tag: "Offline"; readonly since: Date }
  | { readonly _tag: "Capacity"; readonly retryAt: Date }
  | { readonly _tag: "Failed"; readonly reason: string; readonly retryAt: Date | null }
  | { readonly _tag: "Stopped" }

// oxlint-disable-next-line ren/no-comments -- The one contract that Ren calls for a machine, whatever its kind. `check` is for a caller whose call to the machine failed.
export interface Interface<Id extends string, Target> {
  readonly ensure: (id: Id) => Effect.Effect<void>
  readonly access: (id: Id) => Effect.Effect<Access<Target>>
  readonly check: (id: Id) => Effect.Effect<void>
  readonly retry: (id: Id) => Effect.Effect<void>
}
