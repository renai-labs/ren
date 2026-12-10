export * as RenInference from "./ren-inference.js"

import { Database } from "@ren/db/database"
import { Auth } from "@ren/schema/auth"
import { Models } from "@ren/schema/models"
import type { Usage } from "@ren/schema/usage"
import { RenInference } from "@ren/schema/ren-inference"
import type { Provider } from "@ren/schema/provider"
import { and, eq, gte, inArray, max, type SQL, sql } from "drizzle-orm"
import { Clock, Config, Context, DateTime, Effect, Layer, Option, Redacted, Schema, Struct } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { Access } from "./access.js"
import { Actor } from "./actor.js"
import { InferenceBackend } from "./inference-backend.js"
import { Primitive } from "./primitive.js"
import { RenInferencePolicy } from "./ren-inference/policy.js"
import { Signer } from "./signer.js"

export type Failure = InferenceBackend.Failure

type Backend = InferenceBackend.Backend

export interface Interface {
  readonly signIn: (actor: Actor.Info, input: RenInference.SignInInput) => Effect.Effect<RenInference.SignIn, Failure>
  readonly completeSignIn: (
    actor: Actor.Info,
    id: string,
    input: RenInference.SignInCode,
  ) => Effect.Effect<void, Failure>
  readonly subscriptions: Backend["subscriptions"]
  readonly renameSubscription: (
    actor: Actor.Info,
    id: string,
    input: RenInference.RenameInput,
  ) => Effect.Effect<RenInference.Connection, Failure>
  readonly removeSubscription: (actor: Actor.Info, id: string) => Effect.Effect<void, Failure>
  readonly removeMember: (
    organizationId: Auth.OrganizationID,
    memberId: typeof Auth.MemberID.Type,
  ) => Effect.Effect<void, InferenceBackend.Unavailable>
  readonly inferenceKeys: (actor: Actor.Info) => Effect.Effect<RenInference.KeyList, Failure>
  readonly createInferenceKey: (
    actor: Actor.Info,
    input: RenInference.CreateKeyInput,
  ) => Effect.Effect<RenInference.CreatedKey, Failure>
  readonly revokeInferenceKey: (actor: Actor.Info, id: string) => Effect.Effect<void, Failure>
  readonly inferenceKeySecret: (actor: Actor.Info, id: string) => Effect.Effect<RenInference.KeySecret, Failure>
  readonly inferenceKeyUsage: (
    actor: Actor.Info,
    period: RenInference.Period,
  ) => Effect.Effect<ReadonlyArray<RenInference.KeyUsage>, Failure>
  readonly harnessPlan: (
    actor: Actor.Info,
    input: RenInference.HarnessPlanInput,
  ) => Effect.Effect<RenInference.HarnessPlan, Failure>
  readonly providers: Backend["providers"]
  readonly models: Backend["models"]
  readonly mintBrainKey: Backend["mintBrainKey"]
  readonly settings: Backend["settings"]
  readonly update: Backend["update"]
  readonly switchModels: Backend["switchModels"]
  readonly saveKey: Backend["saveKey"]
  readonly removeKey: Backend["removeKey"]
  readonly limits: Backend["limits"]
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/RenInference") {}

const serviceTokenLifetimeSeconds = 5 * 60

const globalOrganization = "ren"

const ErrorBody = Schema.Struct({ error: Schema.optional(Schema.String) })

const revealFields = (fields: Provider.KeyInput["fields"]) =>
  Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, Redacted.value(value)]))

const providerPath = (provider: string) => `/v1/providers/${encodeURIComponent(provider)}`

const UpstreamSubscription = Schema.Struct({
  ...Struct.omit(RenInference.Connection.fields, ["canManage"]),
  connectedBy: Schema.NullOr(Schema.String),
})

const subscriptionNotFound = new Primitive.NotFound({ message: "Subscription not found." })

const UpstreamInferenceKey = Schema.Struct({
  ...Struct.pick(RenInference.Key.fields, ["id", "name", "prefix", "status", "expiresAt", "createdAt"]),
  ownerMemberId: Auth.MemberID,
})

const UpstreamInferenceKeyList = Schema.Struct({ baseUrl: Schema.String, keys: Schema.Array(UpstreamInferenceKey) })

const UpstreamCreatedInferenceKey = Schema.Struct({
  ...UpstreamInferenceKey.fields,
  secret: Schema.String,
  baseUrl: Schema.String,
})

const inferenceKeyNotFound = new Primitive.NotFound({ message: "Inference key not found." })

const inferenceKeyWorkload = "inference-key:"

const periodDays = { "7d": 7, "30d": 30, "90d": 90, all: null } as const satisfies Record<
  RenInference.Period,
  number | null
>

const events = Database.Schema.usage_event

const tokens = (...names: ReadonlyArray<keyof Usage.ModelCall>) =>
  sql<number>`coalesce(sum(${sql.join(
    names.map((name) => sql`coalesce((${events.data} ->> ${name})::bigint, 0)`),
    sql` + `,
  )}), 0)`.mapWith(Number)

const total = (expression: SQL) => sql<number>`coalesce(${expression}, 0)`.mapWith(Number)

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const serviceUrl = yield* Config.String("REN_INFERENCE_URL")
    const http = yield* HttpClient.HttpClient
    const signer = yield* Signer.Service
    const database = yield* Database.Service
    const access = yield* Access.Service

    const send = (
      claims: { readonly org: string; readonly sub?: string; readonly member?: string },
      method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
      path: string,
      body?: object,
    ) =>
      Effect.gen(function* () {
        const exp = Math.floor((yield* Clock.currentTimeMillis) / 1000) + serviceTokenLifetimeSeconds
        const token = yield* signer
          .sign("ren-inference", { ...claims, exp })
          .pipe(Effect.mapError((cause) => new InferenceBackend.Unavailable({ message: cause.message, cause })))
        const request = HttpClientRequest.make(method)(new URL(path, serviceUrl)).pipe(
          HttpClientRequest.bearerToken(token),
          HttpClientRequest.acceptJson,
          body ? HttpClientRequest.bodyJsonUnsafe(body) : (self) => self,
        )
        const response = yield* http.execute(request).pipe(
          Effect.timeout("15 seconds"),
          Effect.mapError(
            (cause) =>
              new InferenceBackend.Unavailable({ message: "The Ren Inference Service did not answer.", cause }),
          ),
        )
        if (response.status >= 400) {
          const detail = yield* response.json.pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(ErrorBody)),
            Effect.map((found) => found.error),
            Effect.orElseSucceed(() => undefined),
          )
          const message = detail ?? `The Ren Inference Service answered ${response.status}.`
          if (response.status === 400) return yield* new Primitive.Invalid({ message })
          if (response.status === 403) return yield* new Primitive.Forbidden({ message })
          if (response.status === 404) return yield* new Primitive.NotFound({ message })
          if (response.status === 409) return yield* new Primitive.Conflict({ message })
          return yield* new InferenceBackend.Unavailable({ message })
        }
        return response
      })

    const sendDecoded = <A, I>(
      claims: { readonly org: string; readonly sub?: string; readonly member?: string },
      method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
      path: string,
      success: Schema.Codec<A, I>,
      body?: object,
    ) =>
      Effect.gen(function* () {
        const response = yield* send(claims, method, path, body)
        const json = yield* response.json.pipe(
          Effect.mapError(
            (cause) => new InferenceBackend.Unavailable({ message: "The Ren Inference Service sent no JSON.", cause }),
          ),
        )
        return yield* Schema.decodeUnknownEffect(Schema.toCodecJson(success))(json).pipe(
          Effect.mapError(
            (cause) =>
              new InferenceBackend.Unavailable({
                message: `The Ren Inference Service sent an unexpected answer to ${path}.`,
                cause,
              }),
          ),
        )
      })

    const claimsOf = Effect.fn("RenInference.claimsOf")(function* (actor: Actor.Info) {
      const member = (yield* database.db
        .select({ id: Database.Schema.member.id })
        .from(Database.Schema.member)
        .where(
          and(
            eq(Database.Schema.member.organizationId, actor.organizationId),
            eq(Database.Schema.member.userId, actor.userId),
          ),
        )
        .pipe(Effect.orDie)).at(0)
      if (!member) return yield* new Primitive.Forbidden({ message: "You are not a member of this organization." })
      return { org: actor.organizationId, sub: actor.userId, member: member.id }
    })

    const requireAllowed = (actor: Actor.Info, action: string, resource: Access.Resource) =>
      access.isAllowed({ actor, action, resource })
        ? Effect.void
        : Effect.fail(new Primitive.Forbidden({ message: "You cannot change this connection." }))

    const visibleSubscriptions = Effect.fnUntraced(function* (actor: Actor.Info) {
      yield* requireAllowed(actor, RenInferencePolicy.actions.list, Access.organization)
      const found = yield* sendDecoded(
        yield* claimsOf(actor),
        "GET",
        "/v1/connections",
        Schema.Array(UpstreamSubscription),
      )
      return found.map((connection) => {
        const resource = RenInferencePolicy.connection({ isConnector: connection.connectedBy === actor.userId })
        const canManage = access.isAllowed({ actor, action: RenInferencePolicy.actions.manage, resource })
        return { resource, info: { ...Struct.omit(connection, ["connectedBy"]), canManage } }
      })
    })

    const requireManageSubscription = Effect.fnUntraced(function* (actor: Actor.Info, id: string) {
      const found = (yield* visibleSubscriptions(actor)).find((connection) => connection.info.id === id)
      if (!found) return yield* subscriptionNotFound
      yield* requireAllowed(actor, RenInferencePolicy.actions.manage, found.resource)
    })

    const asUnavailable = Effect.mapError(
      (cause: Failure) => new InferenceBackend.Unavailable({ message: cause.message, cause }),
    )

    const removeMember = Effect.fn("RenInference.removeMember")(function* (
      organizationId: Auth.OrganizationID,
      memberId: typeof Auth.MemberID.Type,
    ) {
      yield* asUnavailable(send({ org: organizationId }, "DELETE", `/v1/members/${encodeURIComponent(memberId)}`))
    })

    const isLive = (status: RenInference.KeyStatus) => status === "active" || status === "revoke_pending"

    // oxlint-disable-next-line ren/no-comments -- The service lists every key of the org; Ren keeps the ones that `key.view` allows.
    const visibleInferenceKeys = Effect.fnUntraced(function* (actor: Actor.Info) {
      const person = yield* claimsOf(actor)
      const found = yield* sendDecoded(person, "GET", "/v1/inference-keys", UpstreamInferenceKeyList)
      const keys = found.keys.flatMap((key) => {
        const resource = RenInferencePolicy.key({ isOwner: key.ownerMemberId === person.member })
        return access.isAllowed({ actor, action: RenInferencePolicy.actions.keyView, resource })
          ? [{ key, resource }]
          : []
      })
      return { person, baseUrl: found.baseUrl, keys }
    })

    const visibleInferenceKey = Effect.fnUntraced(function* (actor: Actor.Info, id: string) {
      const visible = yield* visibleInferenceKeys(actor)
      const found = visible.keys.find((each) => each.key.id === id)
      if (!found) return yield* inferenceKeyNotFound
      return { person: visible.person, ...found }
    })

    const presentInferenceKeys = Effect.fnUntraced(function* (
      actor: Actor.Info,
      keys: ReadonlyArray<{ readonly key: typeof UpstreamInferenceKey.Type; readonly resource: Access.Resource }>,
    ) {
      const ownerIds = [...new Set(keys.map((each) => each.key.ownerMemberId))]
      const workloads = keys.map((each) => `${inferenceKeyWorkload}${each.key.id}`)
      const [owners, lastUseRows] = yield* Effect.all(
        [
          ownerIds.length === 0
            ? Effect.succeed([])
            : database.db
                .select({ id: Database.Schema.member.id, name: Database.Schema.user.name })
                .from(Database.Schema.member)
                .innerJoin(Database.Schema.user, eq(Database.Schema.user.id, Database.Schema.member.userId))
                .where(
                  and(
                    eq(Database.Schema.member.organizationId, actor.organizationId),
                    inArray(Database.Schema.member.id, ownerIds),
                  ),
                ),
          workloads.length === 0
            ? Effect.succeed([])
            : database.db
                .select({ workload: events.workload, time: max(events.time) })
                .from(events)
                .where(and(eq(events.organization, actor.organizationId), inArray(events.workload, workloads)))
                .groupBy(events.workload),
        ],
        { concurrency: "unbounded" },
      ).pipe(Effect.orDie)
      const names = new Map(owners.map((owner) => [owner.id, owner.name]))
      const lastUsed = new Map(lastUseRows.map((each) => [each.workload, each.time]))
      return keys.map(({ key, resource }): RenInference.Key => {
        const lastUsedAt = lastUsed.get(`${inferenceKeyWorkload}${key.id}`)
        return {
          ...Struct.omit(key, ["ownerMemberId"]),
          owner: { memberId: key.ownerMemberId, name: names.get(key.ownerMemberId) ?? null },
          lastUsedAt: lastUsedAt ? DateTime.fromDateUnsafe(lastUsedAt) : null,
          canRevoke:
            isLive(key.status) && access.isAllowed({ actor, action: RenInferencePolicy.actions.keyRevoke, resource }),
        }
      })
    })

    return Service.of({
      signIn: Effect.fn("RenInference.signIn")(function* (actor, input) {
        yield* requireAllowed(actor, RenInferencePolicy.actions.connect, Access.organization)
        return yield* sendDecoded(
          yield* claimsOf(actor),
          "POST",
          `${providerPath(input.provider)}/sign-in`,
          RenInference.SignIn,
        )
      }),
      completeSignIn: Effect.fn("RenInference.completeSignIn")(function* (actor, id, input) {
        yield* requireAllowed(actor, RenInferencePolicy.actions.connect, Access.organization)
        yield* send(
          yield* claimsOf(actor),
          "POST",
          `${providerPath(input.provider)}/sign-in/${encodeURIComponent(id)}`,
          {
            code: input.code,
          },
        )
      }),
      subscriptions: Effect.fn("RenInference.subscriptions")(function* (actor) {
        return (yield* visibleSubscriptions(actor)).map((connection) => connection.info)
      }),
      renameSubscription: Effect.fn("RenInference.renameSubscription")(function* (actor, id, input) {
        yield* requireManageSubscription(actor, id)
        const renamed = yield* sendDecoded(
          yield* claimsOf(actor),
          "PATCH",
          `/v1/connections/${encodeURIComponent(id)}`,
          UpstreamSubscription,
          input,
        )
        return { ...Struct.omit(renamed, ["connectedBy"]), canManage: true }
      }),
      removeSubscription: Effect.fn("RenInference.removeSubscription")(function* (actor, id) {
        yield* requireManageSubscription(actor, id)
        yield* send(yield* claimsOf(actor), "DELETE", `/v1/connections/${encodeURIComponent(id)}`)
      }),
      mintBrainKey: Effect.fn("RenInference.mintBrainKey")(function* (input) {
        return yield* asUnavailable(
          sendDecoded({ org: input.organizationId }, "POST", "/v1/keys", Models.ApiKey, {
            brainId: input.brainId,
            spaceId: input.spaceId,
          }),
        )
      }),
      removeMember,
      inferenceKeys: Effect.fn("RenInference.inferenceKeys")(function* (actor) {
        const visible = yield* visibleInferenceKeys(actor)
        return { baseUrl: visible.baseUrl, keys: yield* presentInferenceKeys(actor, visible.keys) }
      }),
      createInferenceKey: Effect.fn("RenInference.createInferenceKey")(function* (actor, input) {
        if (!access.isAllowed({ actor, action: RenInferencePolicy.actions.keyCreate, resource: Access.organization }))
          return yield* new Primitive.Forbidden({ message: "You cannot create inference keys." })
        const created = yield* sendDecoded(
          yield* claimsOf(actor),
          "POST",
          "/v1/inference-keys",
          UpstreamCreatedInferenceKey,
          input,
        )
        const presented = yield* presentInferenceKeys(actor, [
          { key: Struct.omit(created, ["secret", "baseUrl"]), resource: RenInferencePolicy.key({ isOwner: true }) },
        ])
        const key = presented.at(0)
        if (!key) return yield* Effect.die(new Error("A created key has no presentation."))
        return {
          id: key.id,
          name: key.name,
          prefix: key.prefix,
          status: key.status,
          owner: key.owner,
          expiresAt: key.expiresAt,
          lastUsedAt: key.lastUsedAt,
          createdAt: key.createdAt,
          canRevoke: key.canRevoke,
          secret: created.secret,
          baseUrl: created.baseUrl,
        }
      }),
      revokeInferenceKey: Effect.fn("RenInference.revokeInferenceKey")(function* (actor, id) {
        const found = yield* visibleInferenceKey(actor, id)
        if (!access.isAllowed({ actor, action: RenInferencePolicy.actions.keyRevoke, resource: found.resource }))
          return yield* new Primitive.Forbidden({ message: "You cannot revoke this key." })
        yield* send(found.person, "DELETE", `/v1/inference-keys/${encodeURIComponent(id)}`)
      }),
      inferenceKeySecret: Effect.fn("RenInference.inferenceKeySecret")(function* (actor, id) {
        const found = yield* visibleInferenceKey(actor, id)
        if (!access.isAllowed({ actor, action: RenInferencePolicy.actions.keySecret, resource: found.resource }))
          return yield* new Primitive.Forbidden({ message: "Only the owner of a key can read it." })
        return yield* sendDecoded(
          found.person,
          "GET",
          `/v1/inference-keys/${encodeURIComponent(id)}/secret`,
          RenInference.KeySecret,
        )
      }),
      // oxlint-disable-next-line ren/no-comments -- The owner of a row is its `member`, so `key.view` applies with no call to the service.
      inferenceKeyUsage: Effect.fn("RenInference.inferenceKeyUsage")(function* (actor, period) {
        const seesAllKeys = access.isAllowed({
          actor,
          action: RenInferencePolicy.actions.keyView,
          resource: Access.organization,
        })
        const member = seesAllKeys ? null : yield* Actor.memberOf(database.db, actor)
        const days = periodDays[period]
        const now = yield* Clock.currentTimeMillis
        const rows = yield* database.db
          .select({
            workload: events.workload,
            model: sql<string>`${events.data} ->> 'requested_model'`,
            payer: events.payer,
            calls: total(sql`count(*)`),
            failed: total(sql`count(*) filter (where ${events.error} is not null)`),
            inputTokens: tokens("input_tokens"),
            outputTokens: tokens("output_tokens"),
            reasoningTokens: tokens("reasoning_tokens"),
            cacheReadTokens: tokens("cache_read_tokens"),
            cacheWriteTokens: tokens("cache_write_tokens", "cache_write_1h_tokens"),
            cost: total(sql`sum(${events.cost_micro_usd})`),
          })
          .from(events)
          .where(
            and(
              eq(events.organization, actor.organizationId),
              sql`starts_with(${events.workload}, ${inferenceKeyWorkload})`,
              days ? gte(events.time, new Date(now - days * 24 * 60 * 60 * 1000)) : undefined,
              member ? eq(events.member, member) : undefined,
            ),
          )
          .groupBy(events.workload, sql`2`, events.payer)
          .orderBy(events.workload, sql`2`, events.payer)
          .pipe(Effect.orDie)
        const usageByKeyId = Map.groupBy(rows, (row) => row.workload.slice(inferenceKeyWorkload.length))
        return [...usageByKeyId].map(([keyId, lines]) => ({
          keyId,
          charged: lines.filter((line) => line.payer === "ren").reduce((sum, line) => sum + line.cost, 0),
          calls: lines.reduce((sum, line) => sum + line.calls, 0),
          failed: lines.reduce((sum, line) => sum + line.failed, 0),
          models: lines.map((line) => Struct.omit(line, ["workload"])),
        }))
      }),
      harnessPlan: Effect.fn("RenInference.harnessPlan")(function* (actor, input) {
        return yield* sendDecoded(yield* claimsOf(actor), "POST", "/v1/harness-plans", RenInference.HarnessPlan, input)
      }),
      settings: Effect.fn("RenInference.settings")(function* (organizationId) {
        return yield* asUnavailable(
          sendDecoded({ org: organizationId }, "GET", "/v1/providers/settings", InferenceBackend.OrganizationSettings),
        )
      }),
      update: Effect.fn("RenInference.update")(function* (organizationId, provider, change) {
        yield* send({ org: organizationId }, "PUT", providerPath(provider), change)
      }),
      switchModels: Effect.fn("RenInference.switchModels")(function* (organizationId, provider, models) {
        yield* send({ org: organizationId }, "PATCH", `${providerPath(provider)}/models`, { models })
      }),
      saveKey: Effect.fn("RenInference.saveKey")(function* (organizationId, provider, fields, savedBy) {
        yield* send({ org: organizationId, member: savedBy }, "PUT", `${providerPath(provider)}/key`, {
          fields: revealFields(fields),
        })
      }),
      removeKey: Effect.fn("RenInference.removeKey")(function* (organizationId, provider) {
        yield* send({ org: organizationId }, "DELETE", `${providerPath(provider)}/key`)
      }),
      providers: Effect.gen(function* () {
        return yield* asUnavailable(
          sendDecoded({ org: globalOrganization }, "GET", "/v1/providers", Schema.Array(InferenceBackend.Provider)),
        )
      }).pipe(Effect.withSpan("RenInference.providers")),
      models: Effect.fn("RenInference.models")(function* (provider, organizationId, method) {
        return yield* asUnavailable(
          sendDecoded(
            { org: organizationId ?? globalOrganization },
            "GET",
            `${providerPath(provider)}/models${method ? `?${new URLSearchParams({ method })}` : ""}`,
            InferenceBackend.Listed,
          ),
        )
      }),
      limits: Effect.fn("RenInference.limits")(function* (organizationId, provider, query) {
        const search = new URLSearchParams({ model: query.model, ...(query.seat && { seat: query.seat }) })
        return yield* asUnavailable(
          sendDecoded(
            { org: organizationId },
            "GET",
            `${providerPath(provider)}/limits?${search}`,
            Schema.Array(InferenceBackend.Limit),
          ),
        )
      }),
    })
  }),
)

const notConfigured = () =>
  new InferenceBackend.Unavailable({ message: "The Ren Inference Service is not configured." })

export const layerNone = Layer.succeed(
  Service,
  Service.of({
    signIn: () => Effect.fail(notConfigured()),
    completeSignIn: () => Effect.fail(notConfigured()),
    subscriptions: () => Effect.fail(notConfigured()),
    renameSubscription: () => Effect.fail(notConfigured()),
    removeSubscription: () => Effect.fail(notConfigured()),
    mintBrainKey: () => Effect.fail(notConfigured()),
    removeMember: () => Effect.void,
    inferenceKeys: () => Effect.fail(notConfigured()),
    createInferenceKey: () => Effect.fail(notConfigured()),
    revokeInferenceKey: () => Effect.fail(notConfigured()),
    inferenceKeySecret: () => Effect.fail(notConfigured()),
    inferenceKeyUsage: () => Effect.succeed([]),
    harnessPlan: () => Effect.fail(notConfigured()),
    providers: Effect.fail(notConfigured()),
    settings: () => Effect.fail(notConfigured()),
    update: () => Effect.fail(notConfigured()),
    switchModels: () => Effect.fail(notConfigured()),
    saveKey: () => Effect.fail(notConfigured()),
    removeKey: () => Effect.fail(notConfigured()),
    models: () => Effect.fail(notConfigured()),
    limits: () => Effect.fail(notConfigured()),
  }),
)

export const layerConfig = Layer.unwrap(
  Effect.map(Config.option(Config.String("REN_INFERENCE_URL")), (url) => (Option.isSome(url) ? layer : layerNone)),
)
