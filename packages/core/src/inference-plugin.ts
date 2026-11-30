export * as InferencePlugin from "./inference-plugin.js"

import type { Auth } from "@ren/schema/auth"
import type { Brain } from "@ren/schema/brain"
import { Changed, Field, Limit, Listed, Provider, Window } from "@ren/schema/inference-plugin"
import type { Models } from "@ren/schema/models"
import type { Provider as ProviderInput } from "@ren/schema/provider"
import type { Space } from "@ren/schema/space"
import { Context, type DateTime, Effect, Layer, Option, type Redacted, Schema } from "effect"

export { Changed, Field, Limit, Listed, Provider, Window }

export class Rejected extends Schema.TaggedError<Rejected>()("InferencePlugin.Rejected", { message: Schema.String }) {}

export class Unavailable extends Schema.TaggedError<Unavailable>()("InferencePlugin.Unavailable", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export interface Settings {
  readonly enabled: boolean
  readonly method?: Models.Method
  readonly off: ReadonlyArray<string>
}

export interface Fields {
  readonly [name: string]: Redacted.Redacted
}

export interface Saved {
  readonly last4: string
  readonly testedAt: DateTime.Utc
}

export interface Key extends Saved {
  readonly savedBy?: typeof Auth.MemberID.Type
}

export interface ProviderSettings extends Settings {
  readonly key?: Key
}

export interface GrantInput {
  readonly brainId: Brain.ID
  readonly organizationId: Auth.OrganizationID
  readonly spaceId: Space.ID
}

export type Grant =
  | { readonly _tag: "Minted"; readonly key: Redacted.Redacted; readonly expiresAt: DateTime.Utc }
  | { readonly _tag: "Fixed"; readonly key: Redacted.Redacted }

export interface Plugin {
  readonly id: string
  readonly baseUrl: string
  readonly headers: Readonly<Record<string, string>>
  readonly keyHeader?: string
  readonly providers: Effect.Effect<ReadonlyArray<Provider>, Unavailable>
  readonly models: (provider: string, organizationId?: Auth.OrganizationID) => Effect.Effect<Listed, Unavailable>
  readonly grant: (input: GrantInput) => Effect.Effect<Grant, Unavailable>
  readonly settings: (
    organizationId: Auth.OrganizationID,
  ) => Effect.Effect<Readonly<Record<string, ProviderSettings>>, Unavailable>
  readonly update: (
    provider: string,
    organizationId: Auth.OrganizationID,
    change: ProviderInput.UpdateInput,
  ) => Effect.Effect<void, Unavailable | Rejected>
  readonly switchModels: (
    provider: string,
    organizationId: Auth.OrganizationID,
    models: ProviderInput.ModelListInput["models"],
  ) => Effect.Effect<void, Unavailable | Rejected>
  readonly test: (
    provider: string,
    organizationId: Auth.OrganizationID,
    fields: Fields,
  ) => Effect.Effect<{ readonly ok: boolean; readonly message?: string }, Unavailable | Rejected>
  readonly saveKey: (
    provider: string,
    organizationId: Auth.OrganizationID,
    fields: Fields,
    savedBy: typeof Auth.MemberID.Type,
  ) => Effect.Effect<Saved, Unavailable | Rejected>
  readonly removeKey: (
    provider: string,
    organizationId: Auth.OrganizationID,
  ) => Effect.Effect<void, Unavailable | Rejected>
  readonly limits: (
    provider: string,
    organizationId: Auth.OrganizationID,
    query: { readonly model: string; readonly seat?: string },
  ) => Effect.Effect<ReadonlyArray<Limit>, Unavailable>
}

export interface Owned {
  readonly plugin: Plugin
  readonly provider: Provider
}

export interface Interface {
  readonly plugins: ReadonlyArray<Plugin>
  readonly providers: Effect.Effect<ReadonlyArray<Owned>, Unavailable>
  readonly plugin: (id: string) => Option.Option<Plugin>
}

export class Registry extends Context.Service<Registry, Interface>()("@ren/core/InferencePlugin/Registry") {}

export const registry = <E, R>(plugins: ReadonlyArray<Effect.Effect<Plugin, E, R>>) =>
  Effect.gen(function* () {
    const all = yield* Effect.all(plugins)
    const ids = all.map((plugin) => plugin.id)
    if (new Set(ids).size !== ids.length)
      return yield* Effect.die(new Error(`Two inference plugins share an id: ${ids.join(", ")}`))
    return Registry.of({
      plugins: all,
      providers: Effect.gen(function* () {
        const owned = (yield* Effect.forEach(
          all,
          (plugin) =>
            Effect.map(plugin.providers, (providers) => providers.map((provider): Owned => ({ plugin, provider }))),
          { concurrency: "unbounded" },
        )).flat()
        const providerIds = owned.map((each) => each.provider.id)
        if (new Set(providerIds).size !== providerIds.length)
          return yield* new Unavailable({ message: `Two providers share an id: ${providerIds.join(", ")}` })
        return owned
      }),
      plugin: (id) => Option.fromNullishOr(all.find((plugin) => plugin.id === id)),
    })
  })

export const layer = <E = never, R = never>(plugins: ReadonlyArray<Effect.Effect<Plugin, E, R>>) =>
  Layer.effect(Registry, registry(plugins))
