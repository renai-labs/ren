export * as Actor from "./actor.js"

import { Database } from "@ren/db/database"
import type { Agent } from "@ren/schema/agent"
import { Auth } from "@ren/schema/auth"
import type { Brain } from "@ren/schema/brain"
import type { Session } from "@ren/schema/session"
import type { Space } from "@ren/schema/space"
import { and, eq, isNull, ne, type SQL, type SQLWrapper } from "drizzle-orm"
import { Context, Effect, Layer } from "effect"
import { Access } from "./access.js"
import { Primitive } from "./primitive.js"
import { SessionPolicy } from "./session/policy.js"

export interface Info {
  readonly userId: Auth.UserID
  readonly organizationId: Auth.OrganizationID
  readonly roles: ReadonlyArray<string>
  readonly agent?: {
    readonly agentId: Agent.ID
    readonly sessionId: Session.ID
    readonly spaceId: Space.ID
    readonly fence: Space.ID | null
  }
}

// oxlint-disable-next-line ren/no-comments -- The sender's private space, hidden from an agent whose chat is elsewhere.
export const isFenced = (actor: Info) => Boolean(actor.agent?.fence)

export const fenced = (actor: Info, spaceId: SQLWrapper): SQL | undefined =>
  actor.agent?.fence ? ne(spaceId, actor.agent.fence) : undefined

export interface AgentInfo extends Info {
  readonly agent: NonNullable<Info["agent"]>
}

export interface SessionRef {
  readonly sessionId: Session.ID
  readonly organizationId: Auth.OrganizationID
  readonly brainId: Brain.ID
  readonly userId?: Auth.UserID | undefined
}

// oxlint-disable-next-line ren/no-comments -- The actor's membership in its organization: a model request names its sender by member id.
export const memberOf = Effect.fn("Actor.memberOf")(function* (
  db: Database.Interface["db"],
  actor: Pick<Info, "userId" | "organizationId">,
) {
  const found = (yield* db
    .select({ id: Database.Schema.member.id })
    .from(Database.Schema.member)
    .where(
      and(
        eq(Database.Schema.member.organizationId, actor.organizationId),
        eq(Database.Schema.member.userId, actor.userId),
      ),
    )
    .pipe(Effect.orDie)).at(0)
  if (!found) return yield* new Primitive.Forbidden({ message: "You are not a member of this organization." })
  return Auth.MemberID.make(found.id)
})

// oxlint-disable-next-line ren/no-comments -- Who sends a message. The mark keeps a message that an agent sends in the name of a person apart from the person's own.
export const senderOf = (db: Database.Interface["db"], actor: Info) =>
  Effect.map(memberOf(db, actor), (memberId) => ({
    userId: actor.userId,
    memberId,
    ...(actor.agent && { byAgent: true as const }),
  }))

export interface Interface {
  readonly fromSession: (session: SessionRef) => Effect.Effect<AgentInfo, Primitive.Forbidden>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/Actor") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const access = yield* Access.Service
    return Service.of({
      fromSession: Effect.fn("Actor.fromSession")(function* (session: SessionRef) {
        const userId = session.userId ?? Database.Schema.agent_session.created_by
        const row = (yield* database.db
          .select({
            session: Database.Schema.agent_session,
            role: Database.Schema.member.role,
            spaceMember: Database.Schema.space_member.id,
          })
          .from(Database.Schema.agent_session)
          .innerJoin(
            Database.Schema.member,
            and(
              eq(Database.Schema.member.organizationId, Database.Schema.agent_session.organization_id),
              eq(Database.Schema.member.userId, userId),
            ),
          )
          .innerJoin(Database.Schema.space, eq(Database.Schema.space.id, Database.Schema.agent_session.space_id))
          .leftJoin(
            Database.Schema.space_member,
            and(
              eq(Database.Schema.space_member.space_id, Database.Schema.agent_session.space_id),
              eq(Database.Schema.space_member.user_id, Database.Schema.member.userId),
              isNull(Database.Schema.space_member.archived_at),
            ),
          )
          .where(
            and(
              eq(Database.Schema.agent_session.id, session.sessionId),
              eq(Database.Schema.agent_session.organization_id, session.organizationId),
              eq(Database.Schema.agent_session.brain_id, session.brainId),
              isNull(Database.Schema.agent_session.archived_at),
              isNull(Database.Schema.space.archived_at),
            ),
          )
          .pipe(Effect.orDie)).at(0)
        if (!row) return yield* new Primitive.Forbidden({ message: "The session is not available." })
        const sender = session.userId ?? row.session.created_by
        if (
          !access.isAllowed({
            actor: { userId: sender, organizationId: session.organizationId, roles: row.role.split(",") },
            action: SessionPolicy.actions.send,
            resource: SessionPolicy.resource(row.spaceMember),
          })
        )
          return yield* new Primitive.Forbidden({ message: "The sender cannot send a turn in this chat." })
        const own = (yield* database.db
          .select({ id: Database.Schema.space.id })
          .from(Database.Schema.space)
          .where(
            and(
              eq(Database.Schema.space.organization_id, session.organizationId),
              eq(Database.Schema.space.kind, "private"),
              eq(Database.Schema.space.owner_user_id, sender),
              isNull(Database.Schema.space.archived_at),
            ),
          )
          .pipe(Effect.orDie)).at(0)?.id
        const agentId =
          row.session.agent_id ??
          (yield* database.db
            .select({ id: Database.Schema.agent.id })
            .from(Database.Schema.agent)
            .where(
              and(
                isNull(Database.Schema.agent.organization_id),
                eq(Database.Schema.agent.name, "ren"),
                isNull(Database.Schema.agent.archived_at),
              ),
            )
            .pipe(Effect.orDie)).at(0)?.id
        if (!agentId) return yield* new Primitive.Forbidden({ message: "The session’s agent is not available." })
        return {
          userId: sender,
          organizationId: session.organizationId,
          roles: row.role.split(","),
          agent: {
            agentId,
            sessionId: session.sessionId,
            spaceId: row.session.space_id,
            fence: own && own !== row.session.space_id ? own : null,
          },
        }
      }),
    })
  }),
)
