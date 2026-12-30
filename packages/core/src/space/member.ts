export * as SpaceMember from "./member.js"

import { Database } from "@ren/db/database"
import { Auth } from "@ren/schema/auth"
import { Space } from "@ren/schema/space"
import { SpaceMember } from "@ren/schema/space-member"
import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import { Access } from "../access.js"
import { CredentialOffboarding } from "../credential/offboarding.js"
import { EgressControl } from "../egress-control.js"
import { Actor } from "../actor.js"
import { DeviceRemoval } from "../device/removal.js"
import { Primitive } from "../primitive.js"
import { SpacePolicy } from "./policy.js"
import { SpaceQueries } from "./queries.js"

export type Interface = Primitive.Interface<typeof SpaceMember.definition>

export class Service extends Context.Service<Service, Interface>()("@ren/core/SpaceMember") {}

const notFound = new Primitive.NotFound({ message: "Space member not found." })

const selectMembers = (transaction: Database.Transaction) =>
  transaction
    .select({
      id: sql<string>`${Database.Schema.space_member.id}`.as("id"),
      spaceId: Database.Schema.space_member.space_id,
      status: sql<SpaceMember.Status>`'active'`.as("status"),
      userId: sql<string | null>`${Database.Schema.space_member.user_id}`.as("user_id"),
      name: sql<string | null>`${Database.Schema.user.name}`.as("name"),
      image: Database.Schema.user.image,
      email: sql<string | null>`${Database.Schema.user.email}`.as("email"),
      createdAt: Database.Schema.space_member.created_at,
      archivedAt: Database.Schema.space_member.archived_at,
    })
    .from(Database.Schema.space_member)
    .innerJoin(Database.Schema.user, eq(Database.Schema.user.id, Database.Schema.space_member.user_id))

const selectPendingMembers = (transaction: Database.Transaction) =>
  transaction
    .select({
      id: sql<string>`${Database.Schema.space_pending_member.id}`.as("id"),
      spaceId: Database.Schema.space_pending_member.space_id,
      status: sql<SpaceMember.Status>`'pending'`.as("status"),
      userId: sql<string | null>`null`.as("user_id"),
      name: sql<string | null>`null`.as("name"),
      image: sql<string | null>`null`.as("image"),
      email: sql<string | null>`${Database.Schema.space_pending_member.email}`.as("email"),
      createdAt: Database.Schema.space_pending_member.created_at,
      archivedAt: Database.Schema.space_pending_member.archived_at,
    })
    .from(Database.Schema.space_pending_member)

const toInfo = (row: Effect.Success<ReturnType<typeof selectPendingMembers>>[number]) =>
  Schema.decodeUnknownEffect(SpaceMember.Info)({
    ...row,
    createdAt: DateTime.fromDateUnsafe(row.createdAt),
    archivedAt: row.archivedAt && DateTime.fromDateUnsafe(row.archivedAt),
  }).pipe(Effect.orDie)

const findMember = Effect.fnUntraced(function* (transaction: Database.Transaction, id: SpaceMember.ID) {
  const rows = Schema.is(Space.MembershipID)(id)
    ? yield* selectMembers(transaction).where(eq(Database.Schema.space_member.id, id))
    : yield* selectPendingMembers(transaction).where(eq(Database.Schema.space_pending_member.id, id))
  const row = rows.at(0)
  if (!row) return yield* notFound
  return yield* toInfo(row)
})

const addMember = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  actor: Actor.Info,
  spaceId: Space.ID,
  userId: Auth.UserID,
) {
  const organizationMember = yield* SpaceQueries.organizationMember(transaction, actor.organizationId, userId)
  if (!organizationMember) {
    return yield* new Primitive.Conflict({ message: "The user is not a member of this organization." })
  }
  const id = Space.MembershipID.create()
  yield* transaction
    .insert(Database.Schema.space_member)
    .values({ id, space_id: spaceId, user_id: userId })
    .pipe(
      Effect.catchTag(
        "EffectDrizzleQueryError",
        Primitive.uniqueConflict(
          Database.Schema.spaceMemberUserConstraint,
          "The user is already a member of this space.",
        ),
      ),
    )
  yield* SpaceQueries.cancelJoinRequests(
    transaction,
    and(
      eq(Database.Schema.space_join_request.space_id, spaceId),
      eq(Database.Schema.space_join_request.user_id, userId),
    ),
  )
  return yield* findMember(transaction, id)
})

const addPendingMember = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  actor: Actor.Info,
  spaceId: Space.ID,
  email: string,
) {
  const normalizedEmail = Auth.normalizeEmail(email)
  const existingMembers = yield* transaction
    .select({ id: Database.Schema.member.id })
    .from(Database.Schema.member)
    .innerJoin(Database.Schema.user, eq(Database.Schema.user.id, Database.Schema.member.userId))
    .where(
      and(
        eq(Database.Schema.member.organizationId, actor.organizationId),
        eq(sql`lower(${Database.Schema.user.email})`, normalizedEmail),
      ),
    )
  if (existingMembers.length > 0) {
    return yield* new Primitive.Conflict({ message: "This person is already in the organization. Add them directly." })
  }
  const pendingInvitations = yield* transaction
    .select({ id: Database.Schema.invitation.id })
    .from(Database.Schema.invitation)
    .where(
      and(
        eq(Database.Schema.invitation.organizationId, actor.organizationId),
        eq(Database.Schema.invitation.status, "pending"),
        eq(sql`lower(${Database.Schema.invitation.email})`, normalizedEmail),
      ),
    )
  if (pendingInvitations.length === 0) {
    return yield* new Primitive.Conflict({ message: "Invite this person to the organization first." })
  }
  const id = Space.AssignmentID.create()
  yield* transaction
    .insert(Database.Schema.space_pending_member)
    .values({ id, space_id: spaceId, email: normalizedEmail })
    .pipe(
      Effect.catchTag(
        "EffectDrizzleQueryError",
        Primitive.uniqueConflict(
          Database.Schema.spacePendingMemberEmailConstraint,
          "This email is already pending in this space.",
        ),
      ),
    )
  return yield* findMember(transaction, id)
})

const actions = {
  readSpace: SpacePolicy.actions.read,
  list: Primitive.action(SpaceMember.definition, "list"),
  create: Primitive.action(SpaceMember.definition, "create"),
  archive: Primitive.action(SpaceMember.definition, "archive"),
  join: SpacePolicy.actions.join,
}

const forbidden = new Primitive.Forbidden({ message: "You cannot manage the members of this space." })

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const access = yield* Access.Service
    const control = yield* EgressControl.Service

    const lockSpace = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      actor: Actor.Info,
      spaceId: Space.ID,
    ) {
      const rows = yield* transaction
        .select({
          archivedAt: Database.Schema.space.archived_at,
          kind: Database.Schema.space.kind,
          ownerUserId: Database.Schema.space.owner_user_id,
          membershipId: SpaceQueries.membership.id,
        })
        .from(Database.Schema.space)
        .leftJoin(SpaceQueries.membership, SpaceQueries.membershipOf(actor))
        .where(
          and(eq(Database.Schema.space.id, spaceId), eq(Database.Schema.space.organization_id, actor.organizationId)),
        )
        .for("share", { of: Database.Schema.space })
      const row = rows.at(0)
      if (!row || row.archivedAt) return
      const resource = SpacePolicy.resource({
        membershipId: row.membershipId,
        kind: row.kind,
        isOwner: row.ownerUserId === actor.userId,
      })
      if (!access.isAllowed({ actor, action: actions.readSpace, resource })) return
      return { row, resource }
    })

    return Service.of({
      list: Effect.fn("SpaceMember.list")(function* (actor: Actor.Info, input: SpaceMember.ListInput) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const empty = { items: [], page: input.page, pageSize: input.pageSize, total: 0 }
            if (input.userId && !input.spaceId) {
              const candidates = yield* transaction
                .select({
                  id: Database.Schema.space_member.id,
                  kind: Database.Schema.space.kind,
                  membershipId: SpaceQueries.membership.id,
                })
                .from(Database.Schema.space_member)
                .innerJoin(Database.Schema.space, eq(Database.Schema.space.id, Database.Schema.space_member.space_id))
                .leftJoin(SpaceQueries.membership, SpaceQueries.membershipOf(actor))
                .where(
                  and(
                    eq(Database.Schema.space_member.user_id, input.userId),
                    isNull(Database.Schema.space_member.archived_at),
                    isNull(Database.Schema.space.archived_at),
                    eq(Database.Schema.space.organization_id, actor.organizationId),
                  ),
                )
              const visible = candidates
                .filter((row) =>
                  access.isAllowed({
                    actor,
                    action: actions.list,
                    resource: SpacePolicy.resource({ membershipId: row.membershipId, kind: row.kind }),
                  }),
                )
                .map((row) => row.id)
              const rows =
                visible.length === 0
                  ? []
                  : yield* selectMembers(transaction)
                      .where(inArray(Database.Schema.space_member.id, visible))
                      .orderBy(asc(Database.Schema.space_member.created_at), asc(Database.Schema.space_member.id))
                      .limit(input.pageSize)
                      .offset((input.page - 1) * input.pageSize)
              return {
                items: yield* Effect.forEach(rows, toInfo),
                page: input.page,
                pageSize: input.pageSize,
                total: visible.length,
              }
            }
            if (!input.spaceId) return empty
            const spaceId = input.spaceId
            const space = yield* lockSpace(transaction, actor, spaceId)
            if (!space || !access.isAllowed({ actor, action: actions.list, resource: space.resource })) return empty
            const members = selectMembers(transaction)
              .where(
                and(
                  eq(Database.Schema.space_member.space_id, spaceId),
                  isNull(Database.Schema.space_member.archived_at),
                ),
              )
              .unionAll(
                selectPendingMembers(transaction).where(
                  and(
                    eq(Database.Schema.space_pending_member.space_id, spaceId),
                    isNull(Database.Schema.space_pending_member.archived_at),
                  ),
                ),
              )
              .as("members")
            const statusFilter = input.status ? eq(members.status, input.status) : undefined
            const rows = yield* transaction
              .select()
              .from(members)
              .where(statusFilter)
              .orderBy(asc(members.createdAt), asc(members.id))
              .limit(input.pageSize)
              .offset((input.page - 1) * input.pageSize)
            const totals = yield* transaction.select({ total: count() }).from(members).where(statusFilter)
            return {
              items: yield* Effect.forEach(rows, toInfo),
              page: input.page,
              pageSize: input.pageSize,
              total: totals.at(0)?.total ?? 0,
            }
          }),
        )
      }),
      create: Effect.fn("SpaceMember.create")(function* (actor: Actor.Info, input: SpaceMember.CreateInput) {
        const created = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const space = yield* lockSpace(transaction, actor, input.spaceId)
            if (!space) return yield* notFound
            const isJoin = "userId" in input && input.userId === actor.userId && !space.row.membershipId
            if (!access.isAllowed({ actor, action: isJoin ? actions.join : actions.create, resource: space.resource }))
              return yield* forbidden
            if (!("userId" in input))
              return { member: yield* addPendingMember(transaction, actor, input.spaceId, input.email), workloads: [] }
            return {
              member: yield* addMember(transaction, actor, input.spaceId, input.userId),
              workloads: yield* CredentialOffboarding.spaceBrains(transaction, [input.spaceId]),
            }
          }),
        )
        yield* CredentialOffboarding.invalidate({ labels: [], workloads: created.workloads, providers: [] }).pipe(
          Effect.provideService(EgressControl.Service, control),
        )
        return created.member
      }),
      archive: Effect.fn("SpaceMember.archive")(function* (actor: Actor.Info, id: SpaceMember.ID) {
        const archived = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const member = yield* findMember(transaction, id)
            const space = yield* lockSpace(transaction, actor, member.spaceId)
            if (!space) return yield* notFound
            if (member.archivedAt) return { member, removed: Option.none() }
            if (!access.isAllowed({ actor, action: actions.archive, resource: space.resource })) return yield* forbidden
            const table =
              member.status === "active" ? Database.Schema.space_member : Database.Schema.space_pending_member
            yield* transaction
              .update(table)
              .set({ archived_at: sql`now()` })
              .where(and(eq(table.id, member.id), isNull(table.archived_at)))
            if (member.status === "active")
              yield* DeviceRemoval.unshare(
                transaction,
                and(
                  eq(Database.Schema.device_space.space_id, member.spaceId),
                  inArray(
                    Database.Schema.device_space.device_id,
                    transaction
                      .select({ id: Database.Schema.device.id })
                      .from(Database.Schema.device)
                      .where(eq(Database.Schema.device.owner_user_id, member.userId)),
                  ),
                ),
              )
            const removed =
              member.status === "active"
                ? Option.some(yield* CredentialOffboarding.forSpaceMember(transaction, member.spaceId, member.userId))
                : Option.none()
            return { member: yield* findMember(transaction, id), removed }
          }),
        )
        if (Option.isSome(archived.removed))
          yield* CredentialOffboarding.invalidate(archived.removed.value).pipe(
            Effect.provideService(EgressControl.Service, control),
          )
        return archived.member
      }),
    })
  }),
)
