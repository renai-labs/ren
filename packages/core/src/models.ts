export * as Models from "./models.js"

import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Models } from "@ren/schema/models"
import { Space } from "@ren/schema/space"
import { Cache, Context, DateTime, Duration, Effect, Exit, Layer, Option, Schema, Struct } from "effect"
import { InferenceBackend } from "./inference-backend.js"
import { ModelLists } from "./model-lists.js"

export {
  Access,
  Catalog,
  CatalogEndpoint,
  Endpoint,
  Info,
  Registration,
  registrations,
  catalog,
  personLabel,
  placeholderKey,
} from "@ren/schema/models"

export class Unavailable extends Schema.TaggedError<Unavailable>()("Models.Unavailable", {
  cause: Schema.Defect(),
}) {}

export interface Interface {
  readonly providers: (organizationId: Auth.OrganizationID) => Effect.Effect<Models.Providers, Unavailable>
  readonly closed: (organizationId: Auth.OrganizationID) => Effect.Effect<Models.Closed, Unavailable>
  readonly catalog: (organizationId: Auth.OrganizationID) => Effect.Effect<Models.Catalog, Unavailable>
  readonly baseUrls: Effect.Effect<ReadonlyArray<string>>
  readonly brainAccess: (
    brainId: Brain.ID,
    organizationId: Auth.OrganizationID,
    spaceId: Space.ID,
  ) => Effect.Effect<Models.Access, Unavailable>
  readonly brainKeys: (
    brainId: Brain.ID,
    organizationId: Auth.OrganizationID,
    spaceId: Space.ID,
  ) => Effect.Effect<ReadonlyArray<BrainKey>, Unavailable>
  readonly forgetBrainKey: (
    brainId: Brain.ID,
    organizationId: Auth.OrganizationID,
    spaceId: Space.ID,
    backend: string,
  ) => Effect.Effect<void>
}

export interface BrainKey {
  readonly backend: string
  readonly baseUrl: string
  readonly apiKey: Models.ApiKey
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/Models") {}

// oxlint-disable-next-line ren/no-comments -- Longer than the 15 minutes the egress reuses its last answer while Ren is down, so a value it keeps has not expired.
export const brainKeyRenewBefore = Duration.minutes(20)

const BrainKeyScope = Schema.fromJsonString(
  Schema.Struct({ brainId: Brain.ID, organizationId: Auth.OrganizationID, spaceId: Space.ID, backend: Schema.String }),
)
const encodeBrainKeyScope = Schema.encodeSync(BrainKeyScope)
const decodeBrainKeyScope = Schema.decodeSync(BrainKeyScope)

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const registry = yield* InferenceBackend.Registry
    const lists = yield* ModelLists.Service

    const brainKeyCache = yield* Cache.makeWith(
      (key: string) =>
        Effect.gen(function* () {
          const scope = decodeBrainKeyScope(key)
          const backend = registry.backend(scope.backend)
          if (Option.isNone(backend)) return yield* Effect.die(new Error(`No inference backend ${scope.backend}`))
          return {
            apiKey: yield* backend.value.mintBrainKey(Struct.omit(scope, ["backend"])),
            mintedAt: yield* DateTime.now,
          }
        }),
      {
        capacity: 10_000,
        timeToLive: (exit) => {
          if (Exit.isFailure(exit)) return Duration.zero
          const entry = exit.value
          if (!entry.apiKey.expiresAt) return Duration.infinity
          const left = DateTime.distance(entry.mintedAt, entry.apiKey.expiresAt)
          return Duration.max(Duration.zero, Duration.subtract(left, brainKeyRenewBefore))
        },
      },
    )
    const brainKey = (scope: typeof BrainKeyScope.Type) =>
      Cache.get(brainKeyCache, encodeBrainKeyScope(scope)).pipe(
        Effect.map((entry) => entry.apiKey),
        Effect.mapError((cause) => new Unavailable({ cause })),
      )

    const endpoints = Effect.fn("Models.endpoints")(function* (organizationId: Auth.OrganizationID) {
      const entries = yield* lists.list(organizationId).pipe(Effect.mapError((cause) => new Unavailable({ cause })))
      return entries.flatMap((entry) =>
        Option.match(registry.backend(entry.backend), {
          onNone: (): ReadonlyArray<Models.CatalogEndpoint & { readonly backend: string }> => [],
          onSome: (backend) => [
            {
              backend: backend.id,
              id: entry.id,
              name: entry.name,
              protocol: entry.protocol,
              ...(entry.method && { method: entry.method }),
              baseUrl: backend.baseUrl,
              ...(Object.keys(backend.headers).length > 0 && { headers: backend.headers }),
              ...(backend.keyHeader && { keyHeader: backend.keyHeader }),
              models: entry.payer === "ren" ? entry.models : entry.models.map((model) => Struct.omit(model, ["price"])),
            },
          ],
        }),
      )
    })

    const catalogOf = (
      endpoints: ReadonlyArray<Models.CatalogEndpoint & { readonly backend: string }>,
    ): Models.Catalog => ({
      endpoints: endpoints.map((endpoint) => Struct.omit(endpoint, ["backend"])),
    })

    return Service.of({
      providers: Effect.fn("Models.providers")(function* (organizationId) {
        return Models.registrations(catalogOf(yield* endpoints(organizationId)))
      }),
      closed: (organizationId) =>
        lists.closed(organizationId).pipe(Effect.mapError((cause) => new Unavailable({ cause }))),
      catalog: Effect.fn("Models.catalog")(function* (organizationId) {
        return catalogOf(yield* endpoints(organizationId))
      }),
      baseUrls: Effect.succeed([...new Set(registry.backends.map((backend) => backend.baseUrl))]),
      brainAccess: Effect.fn("Models.brainAccess")(function* (brainId, organizationId, spaceId) {
        const found = yield* endpoints(organizationId)
        const granted = yield* Effect.forEach(
          found,
          (endpoint) =>
            Effect.map(
              brainKey({ brainId, organizationId, spaceId, backend: endpoint.backend }),
              (apiKey): Models.Endpoint => ({ ...Struct.omit(endpoint, ["backend"]), apiKey }),
            ),
          { concurrency: "unbounded" },
        )
        return Models.Access.make({ endpoints: granted })
      }),
      brainKeys: Effect.fn("Models.brainKeys")(function* (brainId, organizationId, spaceId) {
        return yield* Effect.forEach(
          registry.backends,
          (backend) =>
            Effect.map(brainKey({ brainId, organizationId, spaceId, backend: backend.id }), (apiKey): BrainKey => ({
              backend: backend.id,
              baseUrl: backend.baseUrl,
              apiKey,
            })),
          { concurrency: "unbounded" },
        )
      }),
      forgetBrainKey: (brainId, organizationId, spaceId, backend) =>
        Cache.invalidate(brainKeyCache, encodeBrainKeyScope({ brainId, organizationId, spaceId, backend })),
    })
  }),
)

export const layerNone = Layer.succeed(
  Service,
  Service.of({
    providers: () => Effect.succeed([]),
    closed: () => Effect.succeed({}),
    catalog: () => Effect.succeed({ endpoints: [] }),
    baseUrls: Effect.succeed([]),
    brainAccess: () => Effect.succeed(Models.Access.make({ endpoints: [] })),
    brainKeys: () => Effect.succeed([]),
    forgetBrainKey: () => Effect.void,
  }),
)
