export * as ChannelRoute from "./channel-route.js"

import { Database } from "@ren/db/database"
import type { Agent } from "@ren/schema/agent"
import { Auth } from "@ren/schema/auth"
import type { Channel } from "@ren/schema/channel"
import type { Session } from "@ren/schema/session"
import type { Space } from "@ren/schema/space"
import type { Task } from "@ren/schema/task"
import { and, eq, isNull } from "drizzle-orm"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { Access } from "./access.js"
import type { Actor } from "./actor.js"
import { ChannelIdentity } from "./channel-identity.js"
import { ChannelInstallQueries } from "./channel-install/queries.js"
import { ChannelProvider } from "./channel-provider.js"
import { AgentQueries } from "./agent/queries.js"
import { SpaceQueries } from "./space/queries.js"
import { TaskQueries } from "./task/queries.js"

export class Refused extends Schema.TaggedError<Refused>()("ChannelRoute.Refused", {
  reason: Schema.Literals(["unlinked", "not_member", "fallback_gone", "no_private_space"]),
  organizationId: Schema.optionalKey(Auth.OrganizationID),
}) {}

export class Unroutable extends Schema.TaggedError<Unroutable>()("ChannelRoute.Unroutable", {
  message: Schema.String,
}) {}

export class NotTriggered extends Schema.TaggedError<NotTriggered>()("ChannelRoute.NotTriggered", {
  message: Schema.String,
}) {}

export interface Route {
  readonly organizationId: Auth.OrganizationID
  readonly spaceId: Space.ID
  readonly agentId?: Agent.ID
  readonly senderUserId: Auth.UserID
  readonly text: string
  readonly task?:
    | {
        readonly id: Task.ID
        readonly agentId: Agent.ID
        readonly isGlobal: boolean
        readonly title: string
        readonly description: string | null
        readonly sessionId?: Session.ID
      }
    | undefined
}

export interface Interface {
  readonly resolve: (event: Channel.Event) => Effect.Effect<Route, Refused | Unroutable | NotTriggered>
  readonly actorOf: (
    organizationId: Auth.OrganizationID,
    from: Pick<Channel.Event, "provider" | "install" | "sender">,
  ) => Effect.Effect<Option.Option<Actor.Info>>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/ChannelRoute") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const identity = yield* ChannelIdentity.Service
    const registry = yield* ChannelProvider.Registry
    const access = yield* Access.Service
    const install = Database.Schema.channel_install
    const mapping = Database.Schema.channel_mapping
    const space = Database.Schema.space
    const agent = Database.Schema.agent

    const actsIn = (organizationId: Auth.OrganizationID, spaceId: Space.ID, userId: Auth.UserID) =>
      database.transaction((transaction) => SpaceQueries.actsIn(transaction, access, organizationId, spaceId, userId))

    const runAs = Effect.fnUntraced(function* (
      organizationId: Auth.OrganizationID,
      routed: { readonly spaceId: Space.ID; readonly fallback: boolean; readonly fallbackUserId: Auth.UserID | null },
      sender: Option.Option<Auth.UserID>,
    ) {
      if (Option.isSome(sender) && (yield* actsIn(organizationId, routed.spaceId, sender.value))) return sender.value
      if (!routed.fallback)
        return yield* Option.isSome(sender)
          ? new Refused({ reason: "not_member" })
          : new Refused({ reason: "unlinked", organizationId })
      if (routed.fallbackUserId && (yield* actsIn(organizationId, routed.spaceId, routed.fallbackUserId)))
        return routed.fallbackUserId
      return yield* new Refused({ reason: "fallback_gone" })
    })

    const taskOf = Effect.fnUntraced(function* (organizationId: Auth.OrganizationID, event: Channel.Event) {
      const link = Option.flatMap(registry.get(event.provider), (provider) => provider.linkOf(event))
      if (event.trigger || Option.isNone(link)) return
      return Option.getOrUndefined(
        yield* database.transaction((transaction) => TaskQueries.openByLink(transaction, organizationId, link.value)),
      )
    })

    const unmapped = (installedBy: Auth.UserID | null, event: Channel.Event, task: Route["task"]) => ({
      fallback: !task && !event.place.anyoneCanWrite && event.place.kind !== "dm",
      fallbackUserId: installedBy,
    })

    const defaultSpace = (found: {
      readonly organizationId: Auth.OrganizationID
      readonly defaultSpaceId: Space.ID | null
    }) =>
      database
        .transaction((transaction) =>
          ChannelInstallQueries.defaultSpace(transaction, found.organizationId, found.defaultSpaceId),
        )
        .pipe(
          Effect.orDie,
          Effect.map((chosen) => Option.getOrUndefined(Option.map(chosen, (spaceId) => ({ spaceId, agentId: null })))),
        )

    const privateSpace = (organizationId: Auth.OrganizationID, userId: Auth.UserID) =>
      database.db
        .select({ spaceId: space.id })
        .from(space)
        .where(
          and(
            eq(space.organization_id, organizationId),
            eq(space.kind, "private"),
            eq(space.owner_user_id, userId),
            isNull(space.archived_at),
          ),
        )
        .pipe(
          Effect.orDie,
          Effect.map((rows) => Option.fromNullishOr(rows.at(0)?.spaceId)),
        )

    const unmappedSpace = Effect.fnUntraced(function* (
      found: { readonly organizationId: Auth.OrganizationID; readonly defaultSpaceId: Space.ID | null },
      event: Channel.Event,
      sender: Option.Option<Auth.UserID>,
    ) {
      if (event.place.kind !== "dm") return yield* defaultSpace(found)
      if (Option.isNone(sender)) return yield* new Refused({ reason: "unlinked", organizationId: found.organizationId })
      const own = yield* privateSpace(found.organizationId, sender.value)
      if (Option.isNone(own)) return yield* new Refused({ reason: "no_private_space" })
      return { spaceId: own.value, agentId: null }
    })

    return Service.of({
      actorOf: Effect.fn("ChannelRoute.actorOf")(function* (
        organizationId: Auth.OrganizationID,
        from: Pick<Channel.Event, "provider" | "install" | "sender">,
      ) {
        const sender = yield* identity.find(organizationId, from)
        if (Option.isNone(sender)) return Option.none()
        const found = (yield* database.db
          .select({ role: Database.Schema.member.role })
          .from(Database.Schema.member)
          .where(
            and(
              eq(Database.Schema.member.organizationId, organizationId),
              eq(Database.Schema.member.userId, sender.value),
            ),
          )
          .pipe(Effect.orDie)).at(0)
        return Option.map(Option.fromNullishOr(found), (member): Actor.Info => ({
          userId: sender.value,
          organizationId,
          roles: member.role.split(","),
        }))
      }),
      resolve: Effect.fn("ChannelRoute.resolve")(function* (event: Channel.Event) {
        const found = (yield* database.db
          .select({
            id: install.id,
            organizationId: install.organization_id,
            installedBy: install.installed_by,
            defaultSpaceId: install.default_space_id,
          })
          .from(install)
          .where(and(eq(install.provider, event.provider), eq(install.workspace, event.install)))
          .pipe(Effect.orDie)).at(0)
        if (!found)
          return yield* new Unroutable({ message: `No organization installed ${event.provider} ${event.install}` })
        const mapped = (yield* database.db
          .select({
            spaceId: mapping.space_id,
            agentId: agent.id,
            fallback: mapping.fallback,
            fallbackUserId: mapping.fallback_user_id,
            triggers: mapping.triggers,
          })
          .from(mapping)
          .innerJoin(space, and(eq(space.id, mapping.space_id), isNull(space.archived_at)))
          .leftJoin(agent, and(eq(agent.id, mapping.agent_id), AgentQueries.isUsableIn(space.id, found.organizationId)))
          .where(and(eq(mapping.install_id, found.id), eq(mapping.place, event.place.id)))
          .pipe(Effect.orDie)).at(0)
        const trigger = mapped?.triggers.find((setting) => setting.id === event.trigger)
        if (event.trigger && !trigger)
          return yield* new NotTriggered({
            message: `${event.provider} place ${event.place.id} has no mapping with the trigger ${event.trigger}`,
          })
        const task = yield* taskOf(found.organizationId, event)
        const sender = yield* identity.find(found.organizationId, event)
        const place = task ?? mapped ?? (yield* unmappedSpace(found, event, sender))
        if (!place)
          return yield* new Unroutable({ message: `Organization ${found.organizationId} has no active space` })
        const routed = { ...(mapped ?? unmapped(found.installedBy, event, task)), ...place }
        return {
          organizationId: found.organizationId,
          spaceId: routed.spaceId,
          ...(routed.agentId && { agentId: routed.agentId }),
          senderUserId: yield* runAs(found.organizationId, routed, sender),
          text: trigger?.prompt ?? event.text,
          task,
        } satisfies Route
      }),
    })
  }),
)
