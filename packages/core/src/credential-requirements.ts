export * as CredentialRequirements from "./credential-requirements.js"

import { Database } from "@ren/db/database"
import type { AppProfile } from "@ren/schema/app-profile"
import { Brain } from "@ren/schema/brain"
import type { Session } from "@ren/schema/session"
import type { Space } from "@ren/schema/space"
import { and, eq, isNull } from "drizzle-orm"
import { Context, Effect, Layer, Option } from "effect"
import { MachineRows } from "./machine-rows.js"
import { Access } from "./access.js"
import type { Actor } from "./actor.js"
import { AppProfiles } from "./app/profiles.js"
import { AppQueries } from "./app/queries.js"
import { Credentials } from "./credentials.js"
import { Primitive } from "./primitive.js"
import { SessionPolicy } from "./session/policy.js"
import { SpacePolicy } from "./space/policy.js"
import { SpaceQueries } from "./space/queries.js"

export interface Interface {
  readonly forSession: (actor: Actor.Info, sessionId: Session.ID) => Effect.Effect<AppProfile.Reach, Primitive.NotFound>
  readonly forSpace: (actor: Actor.Info, spaceId: Space.ID) => Effect.Effect<AppProfile.Reach, Primitive.NotFound>
  readonly forApp: (
    actor: Actor.Info,
    app: string,
  ) => Effect.Effect<AppProfile.Connect, Primitive.NotFound | Primitive.Forbidden>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/CredentialRequirements") {}

const chats = Database.Schema.agent_session

// oxlint-disable-next-line ren/no-comments -- The composer pill. A chat reaches what its brain's scope reaches; a new chat reaches what its space reaches. Each profile comes with its gaps; one the caller may not see is left out.
export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const access = yield* Access.Service
    const profiles = yield* AppProfiles.Service

    // oxlint-disable-next-line ren/no-comments -- A private space's reach is its owner's only.
    const space = Effect.fnUntraced(function* (
      actor: Actor.Info,
      spaceId: Space.ID,
      allowed: (found: { readonly kind: Space.Kind; readonly membershipId: Space.MembershipID | null }) => boolean,
    ) {
      const found = (yield* database.db
        .select({ kind: Database.Schema.space.kind, membershipId: SpaceQueries.membership.id })
        .from(Database.Schema.space)
        .leftJoin(SpaceQueries.membership, SpaceQueries.membershipOf(actor))
        .where(
          and(
            eq(Database.Schema.space.id, spaceId),
            eq(Database.Schema.space.organization_id, actor.organizationId),
            isNull(Database.Schema.space.archived_at),
          ),
        )
        .pipe(Effect.orDie)).at(0)
      if (!found || !allowed(found)) return yield* new Primitive.NotFound({ message: "Space not found." })
    })

    const reach = Effect.fnUntraced(function* (actor: Actor.Info, scope: AppProfiles.Reach) {
      const reached = yield* profiles.reachable(scope)
      return {
        profiles: yield* profiles.infos(
          actor,
          reached.map((profile) => profile.id),
        ),
      } satisfies AppProfile.Reach
    })

    const forSpace = Effect.fn("CredentialRequirements.forSpace")(function* (actor: Actor.Info, spaceId: Space.ID) {
      yield* space(actor, spaceId, (found) =>
        access.isAllowed({ actor, action: SpacePolicy.actions.reach, resource: SpacePolicy.resource(found) }),
      )
      return yield* reach(actor, { organizationId: actor.organizationId, spaceId: Option.some(spaceId) })
    })

    return Service.of({
      forSpace,
      forApp: Effect.fn("CredentialRequirements.forApp")(function* (actor, app) {
        if (!actor.agent)
          return yield* new Primitive.Forbidden({ message: "Only an agent in a chat can ask to connect an app." })
        const spaceId = actor.agent.spaceId
        const found = yield* database.transaction((transaction) => AppQueries.find(transaction, access, actor, app))
        const reached = yield* forSpace(actor, spaceId)
        return {
          appId: found.app.id,
          spaceId,
          profiles: reached.profiles.filter((profile) => profile.appId === found.app.id),
        } satisfies AppProfile.Connect
      }),
      forSession: Effect.fn("CredentialRequirements.forSession")(function* (actor, sessionId) {
        const chat = (yield* database.db
          .select({ spaceId: chats.space_id, brainId: chats.brain_id, generation: Database.Schema.machine.generation })
          .from(chats)
          .leftJoin(Database.Schema.brain, eq(Database.Schema.brain.id, chats.brain_id))
          .leftJoin(Database.Schema.machine, MachineRows.ownedByBrain)
          .where(and(eq(chats.id, sessionId), eq(chats.organization_id, actor.organizationId)))
          .pipe(Effect.orDie)).at(0)
        if (!chat) return yield* new Primitive.NotFound({ message: "Session not found." })
        yield* space(actor, chat.spaceId, (found) =>
          access.isAllowed({
            actor,
            action: SessionPolicy.actions.get,
            resource: SessionPolicy.resource(found.membershipId),
          }),
        )
        if (!chat.brainId || !chat.generation)
          return yield* reach(actor, { organizationId: actor.organizationId, spaceId: Option.some(chat.spaceId) })
        const scope = yield* Credentials.scopeOf(database.db, {
          kind: "brain",
          id: Brain.ID.make(chat.brainId),
          generation: chat.generation,
        }).pipe(Effect.orDie)
        return yield* reach(
          actor,
          Option.getOrElse(scope, () => ({ organizationId: actor.organizationId, spaceId: Option.none<Space.ID>() })),
        )
      }),
    })
  }),
)
