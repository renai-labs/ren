export * as ModelLists from "./model-lists.js"

import { PgClient } from "@effect/sql-pg"
import { Postgres } from "@ren/db/postgres"
import { Auth } from "@ren/schema/auth"
import type { Models } from "@ren/schema/models"
import { Cache, Context, Duration, Effect, Exit, Layer, Struct } from "effect"
import { Billing } from "./billing.js"
import { InferenceBackend } from "./inference-backend.js"

export interface Entry {
  readonly backend: string
  readonly id: string
  readonly name: string
  readonly protocol: Models.Protocol
  readonly method?: Models.Method
  readonly models: ReadonlyArray<Models.Info>
}

const shared = (provider: InferenceBackend.Provider) => provider.models === "shared"

export const builtIn = (provider: InferenceBackend.Provider) => provider.auth.some((auth) => auth._tag === "operator")

export const methodsOf = (provider: InferenceBackend.Provider) =>
  provider.auth.flatMap((auth) => (auth._tag === "operator" ? [] : [auth._tag]))

export const inferenceId = (model: Models.Info) => model.gateway ?? model.id

export interface State extends Omit<InferenceBackend.Settings, "key"> {
  readonly usable: boolean
}

export const stateOf = (
  provider: InferenceBackend.Provider,
  settings: InferenceBackend.Settings | undefined,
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
  readonly providers: Effect.Effect<ReadonlyArray<InferenceBackend.Owned>, InferenceBackend.Unavailable>
  readonly list: (
    organizationId: Auth.OrganizationID,
  ) => Effect.Effect<ReadonlyArray<Entry>, InferenceBackend.Unavailable>
  readonly settings: (
    organizationId: Auth.OrganizationID,
  ) => Effect.Effect<InferenceBackend.OrganizationSettings, InferenceBackend.Unavailable>
  readonly models: (
    organizationId: Auth.OrganizationID,
    owned: InferenceBackend.Owned,
  ) => Effect.Effect<ReadonlyArray<Models.Info>, InferenceBackend.Unavailable>
  readonly notifyBrains: (organizationId: Auth.OrganizationID) => Effect.Effect<void>
  readonly invalidate: (organizationId: Auth.OrganizationID) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/ModelLists") {}

const providersLifetime = Duration.minutes(1)

// oxlint-disable-next-line ren/no-comments -- A chat's create and a brain's pull within 30 s share one list; a settings change invalidates it at once.
const listLifetime = Duration.seconds(30)

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const registry = yield* InferenceBackend.Registry
    const pg = yield* PgClient.PgClient
    const billing = yield* Billing.Service

    const providers = yield* Effect.cachedWithTTL(registry.providers, (exit) =>
      Exit.isSuccess(exit) ? providersLifetime : Duration.zero,
    )

    const settings = Effect.fn("ModelLists.settings")(function* (organizationId: Auth.OrganizationID) {
      const all = yield* Effect.forEach(registry.backends, (backend) => backend.settings(organizationId), {
        concurrency: "unbounded",
      })
      return Object.fromEntries(all.flatMap((found) => Object.entries(found)))
    })

    const models = Effect.fn("ModelLists.models")(function* (
      organizationId: Auth.OrganizationID,
      owned: InferenceBackend.Owned,
    ) {
      const listed = (yield* owned.backend.models(
        owned.provider.id,
        shared(owned.provider) ? undefined : organizationId,
      )).models
      if (owned.provider.payer !== "ren") return listed
      const allowed = (yield* billing.entitlements(organizationId)).flags.models
      if (allowed === "all") return listed
      const patterns = allowed.map((pattern) => new Bun.Glob(pattern))
      return listed.filter((model) => model.free || patterns.some((pattern) => pattern.match(model.id)))
    })

    const list = Effect.fn("ModelLists.list")(function* (organizationId: Auth.OrganizationID) {
      const owned = yield* providers
      const found = yield* settings(organizationId)
      return (yield* Effect.forEach(
        owned,
        (each) => {
          const state = stateOf(each.provider, found[each.provider.id])
          if (!state.usable) return Effect.succeed([])
          return Effect.map(models(organizationId, each), (listed): ReadonlyArray<Entry> => [
            {
              backend: each.backend.id,
              id: each.provider.id,
              name: each.provider.name,
              protocol: each.provider.protocol,
              ...(state.method && methodsOf(each.provider).length > 1 && { method: state.method }),
              models: listed
                .filter((model) => !state.off.includes(inferenceId(model)))
                .map((model) => (each.provider.payer === "ren" ? model : Struct.omit(model, ["price"]))),
            },
          ])
        },
        { concurrency: "unbounded" },
      )).flat()
    })

    const listed = yield* Cache.makeWith(list, {
      capacity: 10_000,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? listLifetime : Duration.zero),
    })

    const invalidate = (organizationId: Auth.OrganizationID) => Cache.invalidate(listed, organizationId)
    return Service.of({
      providers,
      settings,
      models,
      invalidate,
      notifyBrains: (organizationId) =>
        invalidate(organizationId).pipe(
          Effect.andThen(pg.notify(Postgres.brainsChannel, `org:${organizationId}`)),
          Effect.catch((error) => Effect.logWarning("Brains were not told of a model change", error)),
        ),
      list: (organizationId) => Cache.get(listed, organizationId),
    })
  }),
)
