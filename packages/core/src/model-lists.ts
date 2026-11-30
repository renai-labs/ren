export * as ModelLists from "./model-lists.js"

import { PgClient } from "@effect/sql-pg"
import { Postgres } from "@ren/db/postgres"
import { Auth } from "@ren/schema/auth"
import type { Models } from "@ren/schema/models"
import { Cache, Context, Duration, Effect, Exit, Layer, Struct } from "effect"
import { InferencePlugin } from "./inference-plugin.js"

export interface Entry {
  readonly plugin: string
  readonly id: string
  readonly name: string
  readonly protocol: Models.Protocol
  readonly method?: Models.Method
  readonly models: ReadonlyArray<Models.Info>
}

const shared = (provider: InferencePlugin.Provider) => provider.models === "shared"

export const builtIn = (provider: InferencePlugin.Provider) => provider.auth.some((auth) => auth._tag === "operator")

export const methodsOf = (provider: InferencePlugin.Provider) =>
  provider.auth.flatMap((auth) => (auth._tag === "operator" ? [] : [auth._tag]))

export const switchId = (model: Models.Info) => model.gateway ?? model.id

export interface State extends InferencePlugin.Settings {
  readonly usable: boolean
}

export const stateOf = (
  provider: InferencePlugin.Provider,
  settings: InferencePlugin.ProviderSettings | undefined,
): State => {
  const enabled = settings?.enabled ?? true
  const method = settings?.method ?? methodsOf(provider).at(0)
  return {
    enabled,
    ...(method && { method }),
    off: settings?.off ?? [],
    usable: enabled && (builtIn(provider) || Boolean(settings && (method === "subscription" || settings.key))),
  }
}

export interface Interface {
  readonly providers: Effect.Effect<ReadonlyArray<InferencePlugin.Owned>, InferencePlugin.Unavailable>
  readonly list: (
    organizationId: Auth.OrganizationID,
  ) => Effect.Effect<ReadonlyArray<Entry>, InferencePlugin.Unavailable>
  readonly settings: (
    organizationId: Auth.OrganizationID,
  ) => Effect.Effect<Readonly<Record<string, InferencePlugin.ProviderSettings>>, InferencePlugin.Unavailable>
  readonly models: (
    organizationId: Auth.OrganizationID,
    owned: InferencePlugin.Owned,
  ) => Effect.Effect<ReadonlyArray<Models.Info>, InferencePlugin.Unavailable>
  readonly refresh: (organizationId: Auth.OrganizationID) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/ModelLists") {}

const providersLifetime = Duration.minutes(1)

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const registry = yield* InferencePlugin.Registry
    const pg = yield* PgClient.PgClient

    const providers = yield* Cache.makeWith((_: "providers") => registry.providers, {
      capacity: 1,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? providersLifetime : Duration.zero),
    })

    const settings = Effect.fn("ModelLists.settings")(function* (organizationId: Auth.OrganizationID) {
      const all = yield* Effect.forEach(registry.plugins, (plugin) => plugin.settings(organizationId), {
        concurrency: "unbounded",
      })
      return Object.fromEntries(all.flatMap((found) => Object.entries(found)))
    })

    const models = (organizationId: Auth.OrganizationID, owned: InferencePlugin.Owned) =>
      Effect.map(
        owned.plugin.models(owned.provider.id, shared(owned.provider) ? undefined : organizationId),
        (listed) => listed.models,
      )

    const notify = (organizationId: Auth.OrganizationID) =>
      pg
        .notify(Postgres.brainsChannel, `org:${organizationId}`)
        .pipe(Effect.catch((error) => Effect.logWarning("Brains were not told of a model change", error)))

    return Service.of({
      providers: Cache.get(providers, "providers"),
      settings,
      models,
      refresh: notify,
      list: Effect.fn("ModelLists.list")(function* (organizationId) {
        const owned = yield* Cache.get(providers, "providers")
        const found = yield* settings(organizationId)
        return (yield* Effect.forEach(
          owned,
          (each) => {
            const state = stateOf(each.provider, found[each.provider.id])
            if (!state.usable) return Effect.succeed([])
            return Effect.map(models(organizationId, each), (listed): ReadonlyArray<Entry> => [
              {
                plugin: each.plugin.id,
                id: each.provider.id,
                name: each.provider.name,
                protocol: each.provider.protocol,
                ...(state.method && methodsOf(each.provider).length > 1 && { method: state.method }),
                models: listed
                  .filter((model) => !state.off.includes(switchId(model)))
                  .map((model) => (each.provider.payer === "ren" ? model : Struct.omit(model, ["price"]))),
              },
            ])
          },
          { concurrency: "unbounded" },
        )).flat()
      }),
    })
  }),
)
