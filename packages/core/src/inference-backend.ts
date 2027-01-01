export * as InferenceBackend from "./inference-backend.js"

import type { Auth } from "@ren/schema/auth"
import type { Brain } from "@ren/schema/brain"
import {
  Changed,
  Field,
  Limit,
  Listed,
  OrganizationSettings,
  Provider,
  Seat,
  Settings,
  Window,
} from "@ren/schema/inference-backend"
import type { Models } from "@ren/schema/models"
import type { Provider as ProviderInput } from "@ren/schema/provider"
import type { RenInference } from "@ren/schema/ren-inference"
import type { Space } from "@ren/schema/space"
import { Context, Effect, Layer, Option, Schema } from "effect"
import type { Actor } from "./actor.js"
import type { Primitive } from "./primitive.js"

export { Changed, Field, Limit, Listed, OrganizationSettings, Provider, Seat, Settings, Window }

export class Unavailable extends Schema.TaggedError<Unavailable>()("InferenceBackend.Unavailable", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export type Failure = Primitive.NotFound | Primitive.Forbidden | Primitive.Invalid | Primitive.Conflict | Unavailable

export interface Backend {
  readonly id: string
  readonly baseUrl: string
  readonly headers: Readonly<Record<string, string>>
  readonly keyHeader?: string
  readonly providers: Effect.Effect<ReadonlyArray<Provider>, Unavailable>
  readonly models: (
    provider: string,
    organizationId?: Auth.OrganizationID,
    method?: Models.Method,
  ) => Effect.Effect<Listed, Unavailable>
  readonly mintBrainKey: (input: {
    readonly brainId: Brain.ID
    readonly organizationId: Auth.OrganizationID
    readonly spaceId: Space.ID
  }) => Effect.Effect<Models.ApiKey, Unavailable>
  readonly settings: (organizationId: Auth.OrganizationID) => Effect.Effect<OrganizationSettings, Unavailable>
  readonly subscriptions: (actor: Actor.Info) => Effect.Effect<ReadonlyArray<RenInference.Connection>, Failure>
  readonly update: (
    organizationId: Auth.OrganizationID,
    provider: string,
    change: ProviderInput.UpdateInput,
  ) => Effect.Effect<void, Failure>
  readonly switchModels: (
    organizationId: Auth.OrganizationID,
    provider: string,
    models: ProviderInput.ModelListInput["models"],
  ) => Effect.Effect<void, Failure>
  readonly saveKey: (
    organizationId: Auth.OrganizationID,
    provider: string,
    fields: ProviderInput.KeyInput["fields"],
    savedBy: typeof Auth.MemberID.Type,
  ) => Effect.Effect<void, Failure>
  readonly removeKey: (organizationId: Auth.OrganizationID, provider: string) => Effect.Effect<void, Failure>
  readonly limits: (
    organizationId: Auth.OrganizationID,
    provider: string,
    query: { readonly model: string; readonly seat?: string },
  ) => Effect.Effect<ReadonlyArray<Limit>, Unavailable>
}

export interface Owned {
  readonly backend: Backend
  readonly provider: Provider
}

export interface Interface {
  readonly backends: ReadonlyArray<Backend>
  readonly providers: Effect.Effect<ReadonlyArray<Owned>, Unavailable>
  readonly backend: (id: string) => Option.Option<Backend>
}

export class Registry extends Context.Service<Registry, Interface>()("@ren/core/InferenceBackend/Registry") {}

export const registry = <E, R>(backends: ReadonlyArray<Effect.Effect<Backend, E, R>>) =>
  Effect.gen(function* () {
    const all = yield* Effect.all(backends)
    const ids = all.map((backend) => backend.id)
    if (new Set(ids).size !== ids.length)
      return yield* Effect.die(new Error(`Two inference backends share an id: ${ids.join(", ")}`))
    return Registry.of({
      backends: all,
      providers: Effect.gen(function* () {
        const owned = (yield* Effect.forEach(
          all,
          (backend) =>
            Effect.map(backend.providers, (providers) => providers.map((provider): Owned => ({ backend, provider }))),
          { concurrency: "unbounded" },
        )).flat()
        const providerIds = owned.map((each) => each.provider.id)
        if (new Set(providerIds).size !== providerIds.length)
          return yield* new Unavailable({ message: `Two providers share an id: ${providerIds.join(", ")}` })
        return owned
      }),
      backend: (id) => Option.fromNullishOr(all.find((backend) => backend.id === id)),
    })
  })

export const layer = <E = never, R = never>(backends: ReadonlyArray<Effect.Effect<Backend, E, R>>) =>
  Layer.effect(Registry, registry(backends))
