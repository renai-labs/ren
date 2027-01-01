export * as ModelLists from "./model-lists.js"

import { PgClient } from "@effect/sql-pg"
import { Postgres } from "@ren/db/postgres"
import { Auth } from "@ren/schema/auth"
import { ModelTypes } from "@ren/schema/model-types"
import type { Models } from "@ren/schema/models"
import { Context, Duration, Effect, Exit, Layer } from "effect"
import { Billing } from "./billing.js"
import { InferenceBackend } from "./inference-backend.js"

export interface Entry {
  readonly backend: string
  readonly id: string
  readonly providerId: string
  readonly name: string
  readonly protocol: Models.Protocol
  readonly payer: InferenceBackend.Provider["payer"]
  readonly method?: Models.Method
  readonly models: ReadonlyArray<Models.Info>
}

const shared = (provider: InferenceBackend.Provider) => provider.models === "shared"

export const builtIn = (provider: InferenceBackend.Provider) => provider.auth.some((auth) => auth._tag === "operator")

export const methodsOf = (provider: InferenceBackend.Provider) =>
  provider.auth.flatMap((auth) => (auth._tag === "operator" ? [] : [auth._tag]))

export const inferenceId = (model: Models.Info) => model.gateway ?? model.id

export interface State extends Omit<InferenceBackend.Settings, "key"> {
  readonly connected: ReadonlyArray<Models.Method>
}

export const stateOf = (
  provider: InferenceBackend.Provider,
  settings: InferenceBackend.Settings | undefined,
): State => {
  const method = settings?.method ?? methodsOf(provider).at(0)
  return {
    enabled: settings?.enabled ?? true,
    ...(method && { method }),
    off: settings?.off ?? [],
    connected: settings
      ? methodsOf(provider).filter((each) =>
          each === "subscription" ? (settings.subscribed ?? method === "subscription") : Boolean(settings.key),
        )
      : [],
  }
}

export const closedReason = (provider: InferenceBackend.Provider, state: State, method: Models.Method | undefined) => {
  if (!state.enabled) return `${provider.name} is off.`
  if (method && !state.connected.includes(method))
    return `${provider.name} has no ${method === "key" ? "key" : "subscription"}.`
  return
}

export const enabledOf = (state: State, method: Models.Method | undefined, models: ReadonlyArray<Models.Info>) =>
  method === "subscription" ? models : models.filter((model) => !state.off.includes(inferenceId(model)))

export interface Interface {
  readonly providers: Effect.Effect<ReadonlyArray<InferenceBackend.Owned>, InferenceBackend.Unavailable>
  readonly list: (
    organizationId: Auth.OrganizationID,
  ) => Effect.Effect<ReadonlyArray<Entry>, InferenceBackend.Unavailable>
  readonly closed: (organizationId: Auth.OrganizationID) => Effect.Effect<Models.Closed, InferenceBackend.Unavailable>
  readonly settings: (
    organizationId: Auth.OrganizationID,
  ) => Effect.Effect<InferenceBackend.OrganizationSettings, InferenceBackend.Unavailable>
  readonly models: (
    organizationId: Auth.OrganizationID,
    owned: InferenceBackend.Owned,
    method?: Models.Method,
  ) => Effect.Effect<ReadonlyArray<Models.Info>, InferenceBackend.Unavailable>
  readonly notifyBrains: (organizationId: Auth.OrganizationID) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/ModelLists") {}

const providersLifetime = Duration.minutes(1)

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
      method?: Models.Method,
    ) {
      const listed = (yield* owned.backend.models(
        owned.provider.id,
        shared(owned.provider) ? undefined : organizationId,
        method,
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
        owned.flatMap((each) => {
          const state = stateOf(each.provider, found[each.provider.id])
          if (!state.enabled) return []
          const methods = builtIn(each.provider) ? [undefined] : state.connected
          return methods.map((method) => ({ each, state, method }))
        }),
        (connection) =>
          Effect.map(models(organizationId, connection.each, connection.method), (all): ReadonlyArray<Entry> => {
            const provider = connection.each.provider
            const method = connection.method
            const enabled = enabledOf(connection.state, method, all)
            const chat = enabled.filter((model) => model.type === "chat")
            const tools = enabled.filter((model) => model.type !== "chat")
            const shared = {
              backend: connection.each.backend.id,
              providerId: provider.id,
              name: provider.name,
              protocol: provider.protocol,
              payer: provider.payer,
            }
            if (!method) return [{ ...shared, id: provider.id, models: [...chat, ...tools] }]
            const paid = methodsOf(provider).length > 1 ? { method } : {}
            return [
              ...(method === connection.state.method ? [{ ...shared, ...paid, id: provider.id, models: chat }] : []),
              ...(tools.length > 0
                ? [{ ...shared, method, id: ModelTypes.connectionId(provider.id, method), models: tools }]
                : []),
            ]
          }),
        { concurrency: "unbounded" },
      )).flat()
    })

    return Service.of({
      providers,
      settings,
      models,
      closed: Effect.fn("ModelLists.closed")(function* (organizationId) {
        const owned = yield* providers
        const found = yield* settings(organizationId)
        return Object.fromEntries(
          owned.flatMap((each) => {
            const state = stateOf(each.provider, found[each.provider.id])
            const connections = builtIn(each.provider)
              ? [{ id: each.provider.id, method: undefined }]
              : [
                  { id: each.provider.id, method: state.method },
                  ...methodsOf(each.provider).map((method) => ({
                    id: ModelTypes.connectionId(each.provider.id, method),
                    method,
                  })),
                ]
            return connections.flatMap((connection) => {
              const reason = closedReason(each.provider, state, connection.method)
              return reason ? [[connection.id, reason] as const] : []
            })
          }),
        )
      }),
      notifyBrains: (organizationId) =>
        pg
          .notify(Postgres.brainsChannel, `org:${organizationId}`)
          .pipe(Effect.catch((error) => Effect.logWarning("Brains were not told of a model change", error))),
      list,
    })
  }),
)
