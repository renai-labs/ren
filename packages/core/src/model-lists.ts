export * as ModelLists from "./model-lists.js"

import { PgClient } from "@effect/sql-pg"
import { Postgres } from "@ren/db/postgres"
import { Auth } from "@ren/schema/auth"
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

export const endpointId = (
  providerId: string,
  method: Models.Method | undefined,
  primary: Models.Method | undefined,
) => (method === primary ? providerId : `${providerId}:${method}`)

export const connectionOf = (endpointId: string) => {
  const at = endpointId.lastIndexOf(":")
  const method = at === -1 ? undefined : endpointId.slice(at + 1)
  return method === "key" || method === "subscription"
    ? { providerId: endpointId.slice(0, at), method }
    : { providerId: endpointId }
}

export interface State extends Omit<InferenceBackend.Settings, "key" | "allowed"> {
  readonly allowed: ReadonlyArray<Models.Method>
  readonly upgraded: boolean
  readonly usable: ReadonlyArray<Models.Method | undefined>
}

export const stateOf = (
  provider: InferenceBackend.Provider,
  settings: InferenceBackend.Settings | undefined,
): State => {
  const enabled = settings?.enabled ?? true
  const method = settings?.method ?? methodsOf(provider).at(0)
  const allowed = settings?.allowed ?? methodsOf(provider).filter((each) => each === method)
  const connected = (each: Models.Method) => each === "subscription" || Boolean(settings?.key)
  return {
    enabled,
    ...(method && { method }),
    allowed,
    upgraded: !settings?.allowed,
    off: settings?.off ?? [],
    usable: usableOf(provider, { enabled, connected: settings ? allowed.filter(connected) : [] }),
  }
}

const connectionWord: Readonly<Record<Models.Method, string>> = { key: "key", subscription: "subscriptions" }

export const closedReason = (provider: InferenceBackend.Provider, state: State, method: Models.Method | undefined) => {
  if (!state.enabled) return `${provider.name} is off.`
  if (method && !state.allowed.includes(method)) return `${provider.name} doesn’t allow its ${connectionWord[method]}.`
  if (!state.usable.includes(method)) return `${provider.name} has no ${method === "key" ? "key" : "subscription"}.`
  return
}

const usableOf = (
  provider: InferenceBackend.Provider,
  state: { readonly enabled: boolean; readonly connected: ReadonlyArray<Models.Method> },
): ReadonlyArray<Models.Method | undefined> => {
  if (!state.enabled) return []
  return builtIn(provider) ? [undefined] : state.connected
}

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
            const methods = builtIn(each.provider) ? [undefined] : methodsOf(each.provider)
            return methods.flatMap((method) => {
              const reason = closedReason(each.provider, state, method)
              return reason ? [[endpointId(each.provider.id, method, state.method), reason] as const] : []
            })
          }),
        )
      }),
      notifyBrains: (organizationId) =>
        pg
          .notify(Postgres.brainsChannel, `org:${organizationId}`)
          .pipe(Effect.catch((error) => Effect.logWarning("Brains were not told of a model change", error))),
      list: Effect.fn("ModelLists.list")(function* (organizationId) {
        const owned = yield* providers
        const found = yield* settings(organizationId)
        return yield* Effect.forEach(
          owned.flatMap((each) => {
            const state = stateOf(each.provider, found[each.provider.id])
            return state.usable.map((method) => ({ each, state, method }))
          }),
          (connection) =>
            Effect.map(models(organizationId, connection.each, connection.method), (listed): Entry => ({
              backend: connection.each.backend.id,
              id: endpointId(connection.each.provider.id, connection.method, connection.state.method),
              providerId: connection.each.provider.id,
              name: connection.each.provider.name,
              protocol: connection.each.provider.protocol,
              payer: connection.each.provider.payer,
              ...(connection.method && methodsOf(connection.each.provider).length > 1 && { method: connection.method }),
              models: listed.filter((model) => !connection.state.off.includes(inferenceId(model))),
            })),
          { concurrency: "unbounded" },
        )
      }),
    })
  }),
)
