export * as OrganizationMember from "./organization-member.js"

import { Database } from "@ren/db/database"
import { Auth } from "@ren/schema/auth"
import { OrganizationMember } from "@ren/schema/organization-member"
import { asc, count, eq } from "drizzle-orm"
import { Context, DateTime, Effect, Layer } from "effect"
import { Access } from "./access.js"
import type { Actor } from "./actor.js"
import { OrganizationMemberPolicy } from "./organization-member/policy.js"
import type { Primitive } from "./primitive.js"

export type Interface = Primitive.Interface<typeof OrganizationMember.definition>

export class Service extends Context.Service<Service, Interface>()("@ren/core/OrganizationMember") {}

export const role = (stored: string | null) =>
  Auth.Role.literals.find((each) => Auth.roles(stored ?? "").includes(each)) ?? "member"

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const access = yield* Access.Service
    return Service.of({
      list: Effect.fn("OrganizationMember.list")(function* (actor: Actor.Info, input: OrganizationMember.ListInput) {
        if (!access.isAllowed({ actor, action: OrganizationMemberPolicy.actions.list, resource: Access.organization }))
          return { items: [], page: input.page, pageSize: input.pageSize, total: 0 }
        const inOrganization = eq(Database.Schema.member.organizationId, actor.organizationId)
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const rows = yield* transaction
              .select({
                id: Database.Schema.member.id,
                userId: Database.Schema.member.userId,
                role: Database.Schema.member.role,
                joinedAt: Database.Schema.member.createdAt,
                name: Database.Schema.user.name,
                email: Database.Schema.user.email,
              })
              .from(Database.Schema.member)
              .innerJoin(Database.Schema.user, eq(Database.Schema.user.id, Database.Schema.member.userId))
              .where(inOrganization)
              .orderBy(asc(Database.Schema.member.createdAt), asc(Database.Schema.member.id))
              .limit(input.pageSize)
              .offset((input.page - 1) * input.pageSize)
            const totals = yield* transaction
              .select({ total: count() })
              .from(Database.Schema.member)
              .where(inOrganization)
            return {
              items: rows.map(
                (row) =>
                  ({
                    id: Auth.MemberID.make(row.id),
                    userId: Auth.UserID.make(row.userId),
                    name: row.name,
                    email: row.email,
                    role: role(row.role),
                    joinedAt: DateTime.fromDateUnsafe(row.joinedAt),
                  }) satisfies OrganizationMember.Info,
              ),
              page: input.page,
              pageSize: input.pageSize,
              total: totals.at(0)?.total ?? 0,
            }
          }),
        )
      }),
    })
  }),
)
