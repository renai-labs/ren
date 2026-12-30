export * as GitHubLinks from "./github-links.js"

import { Database } from "@ren/db/database"
import { Auth } from "@ren/schema/auth"
import { GitHubAccount } from "@ren/schema/github-account"
import { and, asc, count, eq, type SQLWrapper } from "drizzle-orm"
import { Clock, Context, Effect, Layer, Option, Schema } from "effect"
import { Access } from "./access.js"
import type { Actor } from "./actor.js"
import { GitHubAccounts } from "./github-accounts.js"
import { GitHubApp } from "./github-app.js"
import { GitHubLinkPolicy } from "./github-links/policy.js"
import { Primitive } from "./primitive.js"

export class NotRecent extends Schema.TaggedError<NotRecent>()("GitHubLinks.NotRecent", {
  message: Schema.String,
}) {}

export class LastSignIn extends Schema.TaggedError<LastSignIn>()("GitHubLinks.LastSignIn", {
  message: Schema.String,
}) {}

export interface Caller {
  readonly userId: Auth.UserID
  readonly authenticatedAt?: number | undefined
}

export interface Interface {
  readonly status: (caller: Caller) => Effect.Effect<GitHubAccount.Status>
  readonly unlink: (caller: Caller) => Effect.Effect<void, NotRecent | LastSignIn>
  readonly requireRecent: (caller: Caller) => Effect.Effect<void, NotRecent>
  readonly members: (
    actor: Actor.Info,
    input: GitHubAccount.MemberListInput,
  ) => Effect.Effect<GitHubAccount.MemberPage, Primitive.Forbidden>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/GitHubLinks") {}

const notRecent = new NotRecent({
  message: `Confirm it’s you: sign in again, then try within ${Auth.recentSignInMinutes} minutes.`,
})

const methodOf: Readonly<Record<string, GitHubAccount.SignInMethod>> = {
  credential: "password",
  google: "google",
  apple: "apple",
  github: "github",
  slack: "slack",
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const github = yield* GitHubApp.Service
    const accounts = yield* GitHubAccounts.Service
    const access = yield* Access.Service
    const account = Database.Schema.account
    const credential = Database.Schema.credential
    const member = Database.Schema.member
    const user = Database.Schema.user

    const requireRecent = Effect.fn("GitHubLinks.requireRecent")(function* (caller: Caller) {
      if (!Auth.isRecentSignIn(caller.authenticatedAt, yield* Clock.currentTimeMillis)) return yield* notRecent
    })

    const personCredentialOf = (userId: SQLWrapper) =>
      and(
        eq(credential.user_id, userId),
        eq(credential.owner, "person"),
        eq(credential.label, GitHubApp.label),
        eq(credential.provider_account_id, account.accountId),
      )

    return Service.of({
      requireRecent,

      status: Effect.fn("GitHubLinks.status")(function* (caller: Caller) {
        const rows = yield* database.db
          .select({ providerId: account.providerId })
          .from(account)
          .where(eq(account.userId, caller.userId))
          .pipe(Effect.orDie)
        const verified = (yield* database.db
          .select({ emailVerified: user.emailVerified })
          .from(user)
          .where(eq(user.id, caller.userId))
          .pipe(Effect.orDie)).at(0)?.emailVerified
        const linked = yield* database.db
          .select({ login: credential.name })
          .from(account)
          .leftJoin(credential, personCredentialOf(account.userId))
          .where(and(eq(account.userId, caller.userId), eq(account.providerId, "github")))
          .limit(1)
          .pipe(Effect.orDie)
        return {
          configured: Option.isSome(github.client),
          linked: linked.at(0) ?? null,
          recentSignIn: Auth.isRecentSignIn(caller.authenticatedAt, yield* Clock.currentTimeMillis),
          signInMethods: [
            ...new Set([
              ...rows.flatMap((row) => {
                const method = methodOf[row.providerId]
                return method ? [method] : []
              }),
              ...(verified ? ["email" as const] : []),
            ]),
          ],
        }
      }),

      unlink: Effect.fn("GitHubLinks.unlink")(function* (caller: Caller) {
        yield* requireRecent(caller)
        const rows = yield* database.db
          .select({ providerId: account.providerId })
          .from(account)
          .where(eq(account.userId, caller.userId))
          .pipe(Effect.orDie)
        if (!rows.some((row) => row.providerId === "github")) return
        const verified = (yield* database.db
          .select({ emailVerified: user.emailVerified })
          .from(user)
          .where(eq(user.id, caller.userId))
          .pipe(Effect.orDie)).at(0)?.emailVerified
        if (!verified && !rows.some((row) => row.providerId !== "github"))
          return yield* new LastSignIn({
            message: "GitHub is your only way to sign in to Ren. Add another sign-in method first.",
          })
        yield* database.db
          .delete(account)
          .where(and(eq(account.userId, caller.userId), eq(account.providerId, "github")))
          .pipe(Effect.orDie)
        yield* accounts.disconnect(caller.userId)
      }),

      members: Effect.fn("GitHubLinks.members")(function* (actor: Actor.Info, input: GitHubAccount.MemberListInput) {
        if (!access.isAllowed({ actor, action: GitHubLinkPolicy.actions.list, resource: Access.organization }))
          return yield* new Primitive.Forbidden({ message: "Only organization admins can see member GitHub accounts." })
        const where = eq(member.organizationId, actor.organizationId)
        const github = and(eq(account.userId, member.userId), eq(account.providerId, "github"))
        const rows = yield* database.db
          .select({
            userId: user.id,
            name: user.name,
            image: user.image,
            accountId: account.accountId,
            login: credential.name,
          })
          .from(member)
          .innerJoin(user, eq(user.id, member.userId))
          .leftJoin(account, github)
          .leftJoin(
            credential,
            and(personCredentialOf(member.userId), eq(credential.organization_id, actor.organizationId)),
          )
          .where(where)
          .orderBy(asc(user.name), asc(user.id))
          .limit(input.pageSize)
          .offset((input.page - 1) * input.pageSize)
          .pipe(Effect.orDie)
        const totals = (yield* database.db
          .select({ total: count(), linked: count(account.id) })
          .from(member)
          .leftJoin(account, github)
          .where(where)
          .pipe(Effect.orDie)).at(0)
        return {
          items: rows.map((row) => ({
            userId: Auth.UserID.make(row.userId),
            name: row.name,
            image: row.image,
            linked: Boolean(row.accountId),
            login: row.login,
          })),
          page: input.page,
          pageSize: input.pageSize,
          total: totals?.total ?? 0,
          linked: totals?.linked ?? 0,
        }
      }),
    })
  }),
)
