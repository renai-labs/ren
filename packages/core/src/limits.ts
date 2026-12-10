export * as Limits from "./limits.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import { Limits } from "@ren/schema/limits"
import type { Session } from "@ren/schema/session"
import { and, desc, eq, isNull, sql } from "drizzle-orm"
import { Context, Effect, Layer, Option } from "effect"
import { Access } from "./access.js"
import type { Actor } from "./actor.js"
import { Billing } from "./billing.js"
import type { InferenceBackend } from "./inference-backend.js"
import { ModelLists } from "./model-lists.js"
import { Primitive } from "./primitive.js"
import { OpenCodeStore } from "./session/opencode-store.js"
import { SessionPolicy } from "./session/policy.js"
import { SpaceQueries } from "./space/queries.js"

export interface Interface {
  readonly get: (actor: Actor.Info, id: Session.ID) => Effect.Effect<Limits.Info, Primitive.NotFound>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/Limits") {}

const notFound = new Primitive.NotFound({ message: "Session not found." })

const noLimits: Limits.Info = { limits: [], credit: null, renCredit: null }

const wholePercent = (value: number) => Math.max(0, Math.floor(value))

const percentOf = (used: number, total: number) => wholePercent((used / total) * 100)

const orFallback = <A, E>(effect: Effect.Effect<A, E>, fallback: A) =>
  effect.pipe(
    Effect.tapError((cause) => Effect.logWarning("A limit source did not answer", cause)),
    Effect.orElseSucceed(() => fallback),
  )

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const access = yield* Access.Service
    const billing = yield* Billing.Service
    const lists = yield* ModelLists.Service
    const sessions = Database.Schema.agent_session
    const events = Database.Schema.usage_event

    const rootOf = Effect.fnUntraced(function* (actor: Actor.Info, id: Session.ID) {
      const root = (yield* database.db
        .select({ id: sessions.root_id })
        .from(sessions)
        .where(and(eq(sessions.id, id), eq(sessions.organization_id, actor.organizationId)))
        .pipe(Effect.orDie)).at(0)
      if (!root) return yield* notFound
      const visible = yield* database.db
        .select({ id: sessions.id })
        .from(sessions)
        .innerJoin(Database.Schema.space, eq(Database.Schema.space.id, sessions.space_id))
        .leftJoin(SpaceQueries.membership, SpaceQueries.membershipOf(actor))
        .where(
          and(
            eq(sessions.id, root.id),
            isNull(Database.Schema.space.archived_at),
            Access.where(access.plan(actor, SessionPolicy.actions.get), SpaceQueries.where),
          ),
        )
        .pipe(Effect.orDie)
      if (visible.length === 0) return yield* notFound
      return root.id
    })

    // oxlint-disable-next-line ren/no-comments -- The usage row's provider is the model gateway's, which names a subscription's provider as Ren does.
    const lastSubscriptionId = (organizationId: Auth.OrganizationID, root: Session.ID, provider: string) => {
      const subscriptionId = sql<string>`${events.data} ->> 'seat'`
      return database.db
        .select({ subscriptionId })
        .from(events)
        .where(
          and(
            eq(events.organization, organizationId),
            eq(events.root_session, root),
            eq(events.provider, provider),
            sql`${subscriptionId} is not null`,
          ),
        )
        .orderBy(desc(events.time))
        .limit(1)
        .pipe(
          Effect.orDie,
          Effect.map((rows) => rows.at(0)?.subscriptionId),
        )
    }

    const subscriptionNameOf = Effect.fnUntraced(function* (subscription: InferenceBackend.Seat) {
      const connectedByName = subscription.connectedBy
        ? (yield* database.db
            .select({ name: Database.Schema.user.name })
            .from(Database.Schema.user)
            .where(eq(Database.Schema.user.id, subscription.connectedBy))
            .pipe(Effect.orDie)).at(0)?.name
        : undefined
      return connectedByName && subscription.plan ? `${connectedByName}’s ${subscription.plan}` : subscription.label
    })

    const limitsOf = Effect.fnUntraced(function* (
      reported: ReadonlyArray<InferenceBackend.Limit>,
      providerName: string,
    ) {
      return (yield* Effect.forEach(reported, (limit) =>
        limit._tag === "free"
          ? Effect.succeed<ReadonlyArray<Limits.Limit>>([
              {
                _tag: "free",
                key: "free",
                percent: percentOf(limit.used, limit.limit),
                resetsAt: limit.resetsAt,
                used: limit.used,
                limit: limit.limit,
              },
            ])
          : Effect.map(subscriptionNameOf(limit), (subscriptionName) =>
              limit.windows.flatMap((window): ReadonlyArray<Limits.Limit> =>
                typeof window.percent !== "number"
                  ? []
                  : [
                      {
                        _tag: "seat",
                        key: `seat:${limit.id}:${window.key}`,
                        percent: wholePercent(window.percent),
                        resetsAt: window.resetsAt,
                        seat: subscriptionName,
                        providerName,
                        window: window.key,
                        title: window.title,
                      },
                    ],
              ),
            ),
      )).flat()
    })

    const creditOf = (organizationId: Auth.OrganizationID) =>
      orFallback(
        Effect.map(billing.summary(organizationId), (summary): Limits.Credit | null =>
          summary.grantedMicroUsd > 0
            ? {
                _tag: "credit",
                key: "credit",
                percent: percentOf(summary.grantedMicroUsd - summary.availableMicroUsd, summary.grantedMicroUsd),
                resetsAt: summary.renewsAt,
                availableMicroUsd: summary.availableMicroUsd,
              }
            : null,
        ),
        null,
      )

    return Service.of({
      get: Effect.fn("Limits.get")(function* (actor, id) {
        const root = yield* rootOf(actor, id)
        const chatModel = yield* OpenCodeStore.chatModel(database.db, root)
        if (Option.isNone(chatModel)) return noLimits
        const connection = ModelLists.connectionOf(chatModel.value.providerID)
        const owned = (yield* orFallback(lists.providers, [])).find(
          (each) => each.provider.id === connection.providerId,
        )
        if (!owned) return noLimits
        const model = (yield* orFallback(lists.models(actor.organizationId, owned, connection.method), [])).find(
          (each) => each.id === chatModel.value.id,
        )
        if (!model) return noLimits
        const subscriptionId = yield* lastSubscriptionId(actor.organizationId, root, owned.provider.id)
        const reported = yield* orFallback(
          owned.backend.limits(actor.organizationId, owned.provider.id, {
            model: ModelLists.inferenceId(model),
            ...(subscriptionId && { seat: subscriptionId }),
          }),
          [],
        )
        const credit = yield* creditOf(actor.organizationId)
        return {
          limits: yield* limitsOf(reported, owned.provider.name),
          credit: owned.provider.payer === "ren" && !model.free ? credit : null,
          renCredit: credit?.availableMicroUsd ?? null,
        }
      }),
    })
  }),
)
