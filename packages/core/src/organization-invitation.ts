export * as OrganizationInvitation from "./organization-invitation.js"

import { Database } from "@ren/db/database"
import { Auth } from "@ren/schema/auth"
import { OrganizationInvitation } from "@ren/schema/organization-invitation"
import { Space } from "@ren/schema/space"
import { SpaceMember } from "@ren/schema/space-member"
import { and, asc, count, desc, eq, gt, inArray, isNull, lte, type SQL } from "drizzle-orm"
import { Clock, Context, DateTime, Effect, Layer, Schema } from "effect"
import { Access } from "./access.js"
import type { Actor } from "./actor.js"
import { OrganizationInvitationPolicy } from "./organization-invitation/policy.js"
import { OrganizationMember } from "./organization-member.js"
import { Primitive } from "./primitive.js"
import { SpacePolicy } from "./space/policy.js"
import { SpaceQueries } from "./space/queries.js"

export interface Caller {
  readonly userId: Auth.UserID
  readonly organizationId: Auth.OrganizationID
}

export type Invite = (
  input: Caller & { readonly email: string; readonly role: OrganizationInvitation.Role },
) => Effect.Effect<OrganizationInvitation.ID, Primitive.Forbidden | Primitive.Conflict>

export type Cancel = (
  input: Caller & { readonly invitationId: OrganizationInvitation.ID },
) => Effect.Effect<void, Primitive.Forbidden | Primitive.Conflict>

export interface Interface extends Pick<Primitive.Interface<typeof OrganizationInvitation.definition>, "list"> {
  readonly create: (
    actor: Actor.Info,
    input: OrganizationInvitation.CreateInput,
    invite: Invite,
  ) => Effect.Effect<OrganizationInvitation.Info, Primitive.Forbidden | Primitive.Conflict | Primitive.Invalid>
  readonly cancel: (
    actor: Actor.Info,
    id: OrganizationInvitation.ID,
    cancel: Cancel,
  ) => Effect.Effect<OrganizationInvitation.Info, Primitive.NotFound | Primitive.Forbidden | Primitive.Conflict>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/OrganizationInvitation") {}

const notFound = new Primitive.NotFound({ message: "Invitation not found." })

const addToSpace = Primitive.action(SpaceMember.definition, "create")

const selectInvitations = (transaction: Database.Transaction) =>
  transaction
    .select({
      id: Database.Schema.invitation.id,
      email: Database.Schema.invitation.email,
      role: Database.Schema.invitation.role,
      status: Database.Schema.invitation.status,
      expiresAt: Database.Schema.invitation.expiresAt,
      createdAt: Database.Schema.invitation.createdAt,
      inviterId: Database.Schema.invitation.inviterId,
      inviterName: Database.Schema.user.name,
    })
    .from(Database.Schema.invitation)
    .innerJoin(Database.Schema.user, eq(Database.Schema.user.id, Database.Schema.invitation.inviterId))

type Row = Effect.Success<ReturnType<typeof selectInvitations>>[number]

const isPending = (row: Pick<Row, "status" | "expiresAt">, now: number) =>
  row.status === "pending" && row.expiresAt.getTime() > now

const infos = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  organizationId: Auth.OrganizationID,
  rows: ReadonlyArray<Row>,
  now: number,
) {
  const emails = rows.filter((row) => isPending(row, now)).map((row) => Auth.normalizeEmail(row.email))
  const spaces =
    emails.length === 0
      ? []
      : yield* transaction
          .select({
            email: Database.Schema.space_pending_member.email,
            id: Database.Schema.space.id,
            name: Database.Schema.space.name,
          })
          .from(Database.Schema.space_pending_member)
          .innerJoin(Database.Schema.space, eq(Database.Schema.space.id, Database.Schema.space_pending_member.space_id))
          .where(
            and(
              eq(Database.Schema.space.organization_id, organizationId),
              isNull(Database.Schema.space.archived_at),
              isNull(Database.Schema.space_pending_member.archived_at),
              inArray(Database.Schema.space_pending_member.email, emails),
            ),
          )
          .orderBy(asc(Database.Schema.space.created_at), asc(Database.Schema.space.id))
  return yield* Effect.forEach(rows, (row) =>
    Schema.decodeUnknownEffect(OrganizationInvitation.Info)({
      id: row.id,
      email: row.email,
      role: OrganizationMember.role(row.role),
      status: row.status === "pending" && !isPending(row, now) ? "expired" : row.status,
      invitedBy: { id: row.inviterId, name: row.inviterName },
      spaces: isPending(row, now)
        ? spaces
            .filter((space) => space.email === Auth.normalizeEmail(row.email))
            .map((space) => ({ id: space.id, name: space.name }))
        : [],
      expiresAt: DateTime.fromDateUnsafe(row.expiresAt),
      createdAt: DateTime.fromDateUnsafe(row.createdAt),
    }).pipe(Effect.orDie),
  )
})

const statusIs = (status: OrganizationInvitation.Status, now: Date): SQL | undefined => {
  switch (status) {
    case "pending":
      return and(eq(Database.Schema.invitation.status, "pending"), gt(Database.Schema.invitation.expiresAt, now))
    case "expired":
      return and(eq(Database.Schema.invitation.status, "pending"), lte(Database.Schema.invitation.expiresAt, now))
    default:
      return eq(Database.Schema.invitation.status, status)
  }
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const access = yield* Access.Service

    const allows = (actor: Actor.Info, action: string) =>
      access.isAllowed({ actor, action, resource: Access.organization })

    const read = Effect.fnUntraced(function* (actor: Actor.Info, id: OrganizationInvitation.ID) {
      const now = yield* Clock.currentTimeMillis
      return yield* database.transaction((transaction) =>
        Effect.gen(function* () {
          const rows = yield* selectInvitations(transaction).where(
            and(
              eq(Database.Schema.invitation.id, id),
              eq(Database.Schema.invitation.organizationId, actor.organizationId),
            ),
          )
          return (yield* infos(transaction, actor.organizationId, rows, now)).at(0)
        }),
      )
    })

    return Service.of({
      list: Effect.fn("OrganizationInvitation.list")(function* (
        actor: Actor.Info,
        input: OrganizationInvitation.ListInput,
      ) {
        if (!allows(actor, OrganizationInvitationPolicy.actions.list))
          return { items: [], page: input.page, pageSize: input.pageSize, total: 0 }
        const now = yield* Clock.currentTimeMillis
        const where = and(
          eq(Database.Schema.invitation.organizationId, actor.organizationId),
          input.status ? statusIs(input.status, new Date(now)) : undefined,
        )
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const rows = yield* selectInvitations(transaction)
              .where(where)
              .orderBy(desc(Database.Schema.invitation.createdAt), desc(Database.Schema.invitation.id))
              .limit(input.pageSize)
              .offset((input.page - 1) * input.pageSize)
            const totals = yield* transaction.select({ total: count() }).from(Database.Schema.invitation).where(where)
            return {
              items: yield* infos(transaction, actor.organizationId, rows, now),
              page: input.page,
              pageSize: input.pageSize,
              total: totals.at(0)?.total ?? 0,
            }
          }),
        )
      }),
      create: Effect.fn("OrganizationInvitation.create")(function* (
        actor: Actor.Info,
        input: OrganizationInvitation.CreateInput,
        invite: Invite,
      ) {
        if (!allows(actor, OrganizationInvitationPolicy.actions.create))
          return yield* new Primitive.Forbidden({ message: "Only organization admins and owners can invite people." })
        const spaceIds = [...new Set(input.spaceIds)]
        const spaces =
          spaceIds.length === 0
            ? []
            : yield* database.transaction((transaction) =>
                transaction
                  .select({
                    id: Database.Schema.space.id,
                    kind: Database.Schema.space.kind,
                    membershipId: SpaceQueries.membership.id,
                  })
                  .from(Database.Schema.space)
                  .leftJoin(SpaceQueries.membership, SpaceQueries.membershipOf(actor))
                  .where(
                    and(
                      eq(Database.Schema.space.organization_id, actor.organizationId),
                      isNull(Database.Schema.space.archived_at),
                      inArray(Database.Schema.space.id, spaceIds),
                    ),
                  ),
              )
        const addable = spaces.filter((space) =>
          access.isAllowed({
            actor,
            action: addToSpace,
            resource: SpacePolicy.resource({ membershipId: space.membershipId, kind: space.kind }),
          }),
        )
        if (addable.length !== spaceIds.length)
          return yield* new Primitive.Invalid({ message: "Choose shared spaces that you are in.", field: "spaceIds" })
        const email = Auth.normalizeEmail(input.email)
        const id = yield* invite({
          userId: actor.userId,
          organizationId: actor.organizationId,
          email,
          role: input.role,
        })
        if (spaceIds.length > 0)
          yield* database.transaction((transaction) =>
            transaction
              .insert(Database.Schema.space_pending_member)
              .values(spaceIds.map((spaceId) => ({ id: Space.AssignmentID.create(), space_id: spaceId, email })))
              .onConflictDoNothing(),
          )
        const created = yield* read(actor, id)
        if (!created) return yield* Effect.die(new Error("The invitation vanished after Better Auth made it."))
        return created
      }),
      cancel: Effect.fn("OrganizationInvitation.cancel")(function* (
        actor: Actor.Info,
        id: OrganizationInvitation.ID,
        cancel: Cancel,
      ) {
        if (!allows(actor, OrganizationInvitationPolicy.actions.cancel))
          return yield* new Primitive.Forbidden({
            message: "Only organization admins and owners can cancel invitations.",
          })
        const found = yield* read(actor, id)
        if (!found) return yield* notFound
        if (found.status !== "pending" && found.status !== "expired")
          return yield* new Primitive.Conflict({ message: `This invitation is already ${found.status}.` })
        yield* cancel({ userId: actor.userId, organizationId: actor.organizationId, invitationId: id })
        const canceled = yield* read(actor, id)
        if (!canceled) return yield* notFound
        return canceled
      }),
    })
  }),
)
