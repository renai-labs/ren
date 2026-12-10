export * as TestInferenceBackend from "./inference-backend.js"

import { expect, test } from "bun:test"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import type { RenInference } from "@ren/schema/ren-inference"
import { Space } from "@ren/schema/space"
import { DateTime, Duration, Effect, Redacted, Ref, Struct } from "effect"
import { InferenceBackend } from "../../src/inference-backend.js"
import { Primitive } from "../../src/primitive.js"

export const provider = (id: string, fields: Partial<InferenceBackend.Provider> = {}): InferenceBackend.Provider => ({
  id,
  name: id,
  payer: "ren",
  protocol: "openai-chat",
  auth: [{ _tag: "operator" }],
  models: "shared",
  ...fields,
})

export const model = (id: string) => ({ id, type: "chat" as const, protocol: "openai-chat" as const })

export const make = Effect.fnUntraced(function* (options: {
  readonly id?: string
  readonly providers: ReadonlyArray<InferenceBackend.Provider>
  readonly keyLifetime?: Duration.Duration
  readonly fixed?: boolean
}) {
  const lists = yield* Ref.make(new Map<string, InferenceBackend.Listed>())
  const minted = yield* Ref.make(new Map<string, { readonly key: string; readonly expiresAt: DateTime.Utc }>())
  const calls = yield* Ref.make({ models: 0, grants: 0 })
  const settings = yield* Ref.make(new Map<string, InferenceBackend.OrganizationSettings>())
  const keys = yield* Ref.make(new Map<string, string>())
  const limits = yield* Ref.make(new Map<string, ReadonlyArray<InferenceBackend.Limit>>())
  const subscriptions = yield* Ref.make<ReadonlyArray<RenInference.Connection>>([])
  const listsDown = yield* Ref.make(false)
  const unlessDown = Effect.flatMap(Ref.get(listsDown), (down) =>
    down
      ? Effect.fail(new InferenceBackend.Unavailable({ message: "The inference service’s lists are down." }))
      : Effect.void,
  )
  const keyAt = (providerId: string, organizationId: string) => `${providerId}\u0000${organizationId}`
  const change = (
    providerId: string,
    organizationId: string,
    next: (current: InferenceBackend.Settings) => InferenceBackend.Settings,
  ) =>
    Ref.update(settings, (all) => {
      const providers = all.get(organizationId) ?? {}
      return new Map(all).set(organizationId, {
        ...providers,
        [providerId]: next(providers[providerId] ?? { enabled: true, off: [] }),
      })
    })
  const lifetime = options.keyLifetime ?? Duration.hours(6)
  const listOf = (providerId: string, organizationId?: string, method?: string) =>
    `${providerId}\u0000${organizationId ?? ""}\u0000${method ?? ""}`

  const backend: InferenceBackend.Backend = {
    id: options.id ?? "test",
    baseUrl: "https://models.test/v1",
    headers: {},
    providers: Effect.succeed(options.providers),
    models: (providerId, organizationId, method) =>
      Effect.gen(function* () {
        yield* unlessDown
        yield* Ref.update(calls, (found) => ({ ...found, models: found.models + 1 }))
        const all = yield* Ref.get(lists)
        const listed = all.get(listOf(providerId, organizationId, method)) ??
          all.get(listOf(providerId, organizationId)) ??
          all.get(listOf(providerId, undefined, method)) ??
          all.get(listOf(providerId)) ?? { revision: "0", models: [] }
        return listed
      }),
    mintBrainKey: (input) =>
      Effect.gen(function* () {
        yield* Ref.update(calls, (found) => ({ ...found, grants: found.grants + 1 }))
        if (options.fixed) return { key: Redacted.make("fixed-key") }
        const now = yield* DateTime.now
        const kept = (yield* Ref.get(minted)).get(input.brainId)
        if (kept && DateTime.isGreaterThan(kept.expiresAt, DateTime.addDuration(now, Duration.hours(1))))
          return { key: Redacted.make(kept.key), expiresAt: kept.expiresAt }
        const fresh = {
          key: `key-${input.brainId}-${(yield* Ref.get(calls)).grants}`,
          expiresAt: DateTime.addDuration(now, lifetime),
        }
        yield* Ref.update(minted, (all) => new Map(all).set(input.brainId, fresh))
        return { key: Redacted.make(fresh.key), expiresAt: fresh.expiresAt }
      }),
    settings: (organizationId) =>
      Effect.andThen(
        unlessDown,
        Effect.map(Ref.get(settings), (all) => all.get(organizationId) ?? {}),
      ),
    subscriptions: () => Ref.get(subscriptions),
    update: (organizationId, providerId, next) =>
      change(providerId, organizationId, (current) =>
        Struct.assign(current, {
          enabled: next.enabled ?? current.enabled,
          ...(next.allowed && { allowed: next.allowed }),
        }),
      ),
    switchModels: (organizationId, providerId, models) =>
      change(providerId, organizationId, (current) => {
        const switched = new Set(models.map((model) => model.id))
        return Struct.assign(current, {
          off: [
            ...current.off.filter((id) => !switched.has(id)),
            ...models.filter((model) => !model.enabled).map((model) => model.id),
          ],
        })
      }),
    saveKey: (organizationId, providerId, fields, savedBy) =>
      Effect.gen(function* () {
        const key = Object.values(fields)
          .map(Redacted.value)
          .find((value) => value.startsWith("good"))
        if (!key) return yield* new Primitive.Invalid({ message: "Invalid API Key" })
        yield* Ref.update(keys, (all) => new Map(all).set(keyAt(providerId, organizationId), key))
        yield* change(providerId, organizationId, (current) =>
          Struct.assign(current, { key: { last4: key.slice(-4), savedBy } }),
        )
      }),
    removeKey: (organizationId, providerId) =>
      Effect.gen(function* () {
        yield* Ref.update(keys, (all) => {
          const next = new Map(all)
          next.delete(keyAt(providerId, organizationId))
          return next
        })
        yield* change(providerId, organizationId, (current) => ({
          enabled: current.enabled,
          ...(current.method && { method: current.method }),
          off: current.off,
        }))
      }),
    limits: (organizationId, providerId, query) =>
      Effect.gen(function* () {
        const listed = yield* backend.models(providerId, organizationId)
        const free = listed.models.some((model) => (model.gateway ?? model.id) === query.model && model.free)
        return ((yield* Ref.get(limits)).get(providerId) ?? []).filter((limit) =>
          limit._tag === "free" ? free : limit.id === query.seat,
        )
      }),
  }

  return {
    backend,
    calls: Ref.get(calls),
    keyOf: (providerId: string, organizationId: Auth.OrganizationID) =>
      Effect.map(Ref.get(keys), (all) => all.get(keyAt(providerId, organizationId))),
    setModels: (
      providerId: string,
      listed: InferenceBackend.Listed,
      organizationId?: Auth.OrganizationID,
      method?: InferenceBackend.Settings["method"],
    ) => Ref.update(lists, (all) => new Map(all).set(listOf(providerId, organizationId, method), listed)),
    setSettings: (organizationId: Auth.OrganizationID, providerId: string, next: InferenceBackend.Settings) =>
      change(providerId, organizationId, () => next),
    setListsDown: (down: boolean) => Ref.set(listsDown, down),
    setSubscriptions: (found: ReadonlyArray<RenInference.Connection>) => Ref.set(subscriptions, found),
    setLimits: (providerId: string, found: ReadonlyArray<InferenceBackend.Limit>) =>
      Ref.update(limits, (all) => new Map(all).set(providerId, found)),
  }
})

const brain = (organizationId: string) => ({
  brainId: Brain.ID.create(),
  organizationId: Auth.OrganizationID.make(organizationId),
  spaceId: Space.ID.create(),
})

export const contract = <E, R>(
  name: string,
  options: {
    readonly make: Effect.Effect<InferenceBackend.Backend, E, R>
    readonly run: <A>(effect: Effect.Effect<A, E | InferenceBackend.Unavailable, R>) => Promise<A>
    readonly organizationId: string
  },
) => {
  const keyOf = (apiKey: { readonly key: Redacted.Redacted }) => Redacted.value(apiKey.key)

  test(`${name}: mintBrainKey gives one brain the same key twice`, () =>
    options.run(
      Effect.gen(function* () {
        const backend = yield* options.make
        const input = brain(options.organizationId)
        expect(keyOf(yield* backend.mintBrainKey(input))).toBe(keyOf(yield* backend.mintBrainKey(input)))
      }),
    ))

  test(`${name}: mintBrainKey gives the same key after Ren core restarts`, () =>
    options.run(
      Effect.gen(function* () {
        const input = brain(options.organizationId)
        const before = yield* (yield* options.make).mintBrainKey(input)
        const after = yield* (yield* options.make).mintBrainKey(input)
        expect(keyOf(after)).toBe(keyOf(before))
      }),
    ))

  test(`${name}: a minted key is one brain's and expires later`, () =>
    options.run(
      Effect.gen(function* () {
        const backend = yield* options.make
        const first = yield* backend.mintBrainKey(brain(options.organizationId))
        const second = yield* backend.mintBrainKey(brain(options.organizationId))
        expect(keyOf(first)).not.toBe(keyOf(second))
        expect(first.expiresAt && DateTime.isGreaterThan(first.expiresAt, yield* DateTime.now)).toBe(true)
      }),
    ))
}
