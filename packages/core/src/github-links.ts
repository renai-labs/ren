export * as GitHubLinks from "./github-links.js"

import { Database } from "@ren/db/database"
import { Auth } from "@ren/schema/auth"
import { GitHubAccount } from "@ren/schema/github-account"
import { Random } from "@ren/util/random"
import { and, asc, count, eq, isNull, type SQLWrapper } from "drizzle-orm"
import { Clock, Config, Context, Effect, Layer, Option, Schema } from "effect"
import { Access } from "./access.js"
import type { Actor } from "./actor.js"
import { GitHubAccounts } from "./github-accounts.js"
import { GitHubApp } from "./github-app.js"
import { GitHubLinkPolicy } from "./github-links/policy.js"
import { Primitive } from "./primitive.js"
import { createHash } from "node:crypto"

export class Unavailable extends Schema.TaggedError<Unavailable>()("GitHubLinks.Unavailable", {
  message: Schema.String,
}) {}

export class NotRecent extends Schema.TaggedError<NotRecent>()("GitHubLinks.NotRecent", {
  message: Schema.String,
}) {}

export class LastSignIn extends Schema.TaggedError<LastSignIn>()("GitHubLinks.LastSignIn", {
  message: Schema.String,
}) {}

export interface Caller {
  readonly userId: Auth.UserID
  readonly sessionId?: string | undefined
  readonly authenticatedAt?: number | undefined
}

export type Outcome =
  | { readonly ok: true; readonly organizationId: Auth.OrganizationID; readonly login: string }
  | { readonly ok: false; readonly organizationId: Option.Option<Auth.OrganizationID>; readonly reason: string }

export const statePrefix = "ghlink_"

export const isLinkState = (state: string | undefined) => Boolean(state?.startsWith(statePrefix))

export interface Interface {
  readonly status: (caller: Caller) => Effect.Effect<GitHubAccount.Status>
  readonly start: (
    caller: Caller,
    organizationId: Auth.OrganizationID,
  ) => Effect.Effect<GitHubAccount.LinkStart, Unavailable | NotRecent | GitHubAccounts.Conflict>
  readonly complete: (query: Readonly<Record<string, string>>, browser: Option.Option<Caller>) => Effect.Effect<Outcome>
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

const challengeOf = (verifier: string) => createHash("sha256").update(verifier).digest("base64url")

const methodOf: Readonly<Record<string, GitHubAccount.SignInMethod>> = {
  credential: "password",
  google: "google",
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
    const base = (yield* Config.String("REN_URL").pipe(Config.withDefault("http://localhost:4000"))).replace(/\/$/u, "")
    const redirectUri = `${base}/channels/github/callback`
    const account = Database.Schema.account
    const credential = Database.Schema.credential
    const states = Database.Schema.github_link_state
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

    const linkedOf = (userId: Auth.UserID) =>
      database.db
        .select({ login: credential.name })
        .from(account)
        .leftJoin(credential, personCredentialOf(account.userId))
        .where(and(eq(account.userId, userId), eq(account.providerId, "github")))
        .limit(1)
        .pipe(
          Effect.orDie,
          Effect.map((rows) => Option.map(Option.fromNullishOr(rows.at(0)), (row) => ({ login: row.login }))),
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
        const linked = yield* linkedOf(caller.userId)
        return {
          configured: Option.isSome(github.client),
          linked: Option.getOrNull(Option.map(linked, (found) => ({ login: found.login }))),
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

      start: Effect.fn("GitHubLinks.start")(function* (caller: Caller, organizationId: Auth.OrganizationID) {
        if (Option.isNone(github.client))
          return yield* new Unavailable({ message: "GitHub linking is not set up on this Ren server." })
        yield* requireRecent(caller)
        if (!caller.sessionId) return yield* notRecent
        if (Option.isSome(yield* linkedOf(caller.userId)))
          return yield* new GitHubAccounts.Conflict({ reason: "other", message: GitHubAccounts.conflicts.other })
        const state = `${statePrefix}${Random.token(32)}`
        const verifier = Random.token(48)
        const now = yield* Clock.currentTimeMillis
        yield* database.db
          .insert(states)
          .values({
            state,
            user_id: caller.userId,
            session_id: caller.sessionId,
            organization_id: organizationId,
            code_verifier: verifier,
            expires_at: new Date(now + GitHubAccount.linkLifetimeMinutes * 60_000),
          })
          .pipe(Effect.orDie)
        return {
          redirectUrl: github.client.value.authorizeUrl({ state, challenge: challengeOf(verifier), redirectUri }),
        }
      }),

      complete: Effect.fn("GitHubLinks.complete")(function* (
        query: Readonly<Record<string, string>>,
        browser: Option.Option<Caller>,
      ) {
        const failed = (reason: string, organizationId?: Auth.OrganizationID): Outcome => ({
          ok: false,
          organizationId: Option.fromNullishOr(organizationId),
          reason,
        })
        if (Option.isNone(github.client)) return failed("GitHub linking is not set up on this Ren server.")
        const client = github.client.value
        const now = yield* Clock.currentTimeMillis
        const row = (yield* database.db
          .update(states)
          .set({ consumed_at: new Date(now) })
          .where(and(eq(states.state, query.state ?? ""), isNull(states.consumed_at)))
          .returning()
          .pipe(Effect.orDie)).at(0)
        if (!row)
          return failed(
            "This link request was already used, ended when you signed out, or Ren did not make it. Start again.",
          )
        const organizationId = row.organization_id
        if (row.expires_at.getTime() <= now) return failed("This link request expired. Start again.", organizationId)
        if (
          Option.isNone(browser) ||
          browser.value.userId !== row.user_id ||
          browser.value.sessionId !== row.session_id
        )
          return failed(
            "You signed out or switched Ren accounts after you started. Sign in and start again.",
            organizationId,
          )
        if (query.error) return failed("You cancelled on GitHub. Your GitHub link didn’t change.", organizationId)
        if (!query.code) return failed("GitHub sent no authorization. Start again.", organizationId)
        const approved = yield* Effect.gen(function* () {
          const token = yield* client.exchangeCode(query.code ?? "", { verifier: row.code_verifier, redirectUri })
          return { token, user: yield* client.user(token.accessToken) }
        }).pipe(
          Effect.map(Option.some),
          Effect.catchTag("GitHubApp.Failed", (error) =>
            Effect.logWarning("A GitHub link could not be checked", error).pipe(Effect.as(Option.none())),
          ),
        )
        if (Option.isNone(approved)) return failed("GitHub did not confirm the link. Start again.", organizationId)
        const found = approved.value.user
        const bound = yield* database
          .transaction((transaction) =>
            GitHubAccounts.bind(transaction, {
              userId: row.user_id,
              accountId: String(found.id),
              token: approved.value.token,
            }),
          )
          .pipe(Effect.result)
        if (bound._tag === "Failure") return failed(bound.failure.message, organizationId)
        yield* accounts
          .sync(row.user_id)
          .pipe(
            Effect.catchTag("GitHubApp.Failed", (error) =>
              Effect.logWarning("Personal GitHub access could not be saved after a link", error),
            ),
          )
        return { ok: true, organizationId, login: found.login } satisfies Outcome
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
