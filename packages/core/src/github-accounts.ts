export * as GitHubAccounts from "./github-accounts.js"

import { Database } from "@ren/db/database"
import { Auth } from "@ren/schema/auth"
import { and, eq, isNotNull, or } from "drizzle-orm"
import { Clock, Context, Effect, Layer, Option, Redacted, Schema } from "effect"
import { GitHubApp } from "./github-app.js"
import { PersonCredentials } from "./person-credentials.js"

export class Conflict extends Schema.TaggedError<Conflict>()("GitHubAccounts.Conflict", {
  reason: Schema.Literals(["taken", "other"]),
  message: Schema.String,
}) {}

export const conflicts = {
  taken: "This GitHub account is linked to another Ren account.",
  other:
    "Your Ren account is linked to a different GitHub account. Unlink it in Settings → Channels → GitHub → Accounts first.",
} as const

export const ownerIndex = "account_github_userId_uidx"

export interface Binding {
  readonly userId: Auth.UserID
  readonly accountId: string
  readonly login?: string
  readonly token?: GitHubApp.UserToken
}

const account = Database.Schema.account
const handle = Database.Schema.github_handle

const remember = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  userId: Auth.UserID,
  accountId: string,
  login: string,
) {
  const now = new Date(yield* Clock.currentTimeMillis)
  yield* transaction
    .insert(handle)
    .values({ user_id: userId, account_id: accountId, login, updated_at: now })
    .onConflictDoUpdate({ target: handle.user_id, set: { account_id: accountId, login, updated_at: now } })
    .pipe(Effect.orDie)
})

// oxlint-disable-next-line ren/no-comments -- Every writer of a GitHub binding (personal link, install) goes through here, so one Ren user has one GitHub ID and one GitHub ID has one Ren user. The insert skips on either unique index, then the rows that are there decide; a concurrent writer is serialized by the index.
export const bind = Effect.fnUntraced(function* (transaction: Database.Transaction, binding: Binding) {
  const millis = yield* Clock.currentTimeMillis
  const now = new Date(millis)
  const token = binding.token
  yield* transaction
    .insert(account)
    .values({
      id: Auth.AccountID.create(),
      providerId: "github",
      accountId: binding.accountId,
      userId: binding.userId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .pipe(Effect.orDie)
  const held = yield* transaction
    .select({ id: account.id, accountId: account.accountId, userId: account.userId })
    .from(account)
    .where(
      and(
        eq(account.providerId, "github"),
        or(eq(account.accountId, binding.accountId), eq(account.userId, binding.userId)),
      ),
    )
    .pipe(Effect.orDie)
  const own = held.find((row) => row.accountId === binding.accountId)
  if (own && own.userId !== binding.userId) return yield* new Conflict({ reason: "taken", message: conflicts.taken })
  if (!own) return yield* new Conflict({ reason: "other", message: conflicts.other })
  if (token)
    yield* transaction
      .update(account)
      .set({
        accessToken: Redacted.value(token.accessToken),
        refreshToken: token.refreshToken ? Redacted.value(token.refreshToken) : null,
        accessTokenExpiresAt: token.expiresIn ? new Date(millis + token.expiresIn * 1000) : null,
        updatedAt: now,
      })
      .where(eq(account.id, own.id))
      .pipe(Effect.orDie)
  if (binding.login) yield* remember(transaction, binding.userId, binding.accountId, binding.login)
})

export interface Interface {
  readonly signIn: Option.Option<{ readonly clientId: string; readonly clientSecret: Redacted.Redacted }>
  readonly sync: (userId: Auth.UserID) => Effect.Effect<void, GitHubApp.Failed>
  readonly disconnect: (userId: Auth.UserID) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/GitHubAccounts") {}

export const layerNone = Layer.succeed(
  Service,
  Service.of({ signIn: Option.none(), sync: () => Effect.void, disconnect: () => Effect.void }),
)

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const github = yield* GitHubApp.Service
    const people = yield* PersonCredentials.Service
    return Service.of({
      signIn: Option.map(github.client, (client) => ({
        clientId: client.settings.clientId,
        clientSecret: client.settings.clientSecret,
      })),
      disconnect: Effect.fn("GitHubAccounts.disconnect")(function* (userId: Auth.UserID) {
        const left = yield* database.db
          .select({ id: account.id })
          .from(account)
          .where(and(eq(account.userId, userId), eq(account.providerId, "github")))
          .pipe(Effect.orDie)
        if (left.length > 0) return
        yield* people.remove(userId, GitHubApp.label)
        yield* database.db.delete(handle).where(eq(handle.user_id, userId)).pipe(Effect.orDie)
      }),
      sync: Effect.fn("GitHubAccounts.sync")(function* (userId: Auth.UserID) {
        if (Option.isNone(github.client)) return
        const client = github.client.value
        const signedIn = yield* database.db
          .select()
          .from(account)
          .where(and(eq(account.userId, userId), eq(account.providerId, "github"), isNotNull(account.accessToken)))
          .pipe(Effect.orDie)
        if (signedIn.length === 0) return
        const organizations = yield* database.db
          .select({ id: Database.Schema.member.organizationId })
          .from(Database.Schema.member)
          .where(eq(Database.Schema.member.userId, userId))
          .pipe(Effect.orDie)
        const now = yield* Clock.currentTimeMillis
        yield* Effect.forEach(
          signedIn,
          Effect.fnUntraced(function* (row) {
            if (!row.accessToken) return
            const accessToken = Redacted.make(row.accessToken)
            const user = yield* client.user(accessToken)
            yield* database.transaction((transaction) => remember(transaction, userId, row.accountId, user.login))
            if (organizations.length === 0) return
            const expiresIn = row.accessTokenExpiresAt && Math.floor((row.accessTokenExpiresAt.getTime() - now) / 1000)
            const credential = GitHubApp.personCredential(
              client.settings,
              user,
              {
                accessToken,
                ...(row.refreshToken && { refreshToken: Redacted.make(row.refreshToken) }),
                ...(expiresIn && expiresIn > 0 && { expiresIn }),
              },
              now,
            )
            yield* Effect.forEach(
              organizations,
              (organization) => people.save(Auth.OrganizationID.make(organization.id), userId, credential),
              { discard: true },
            )
            yield* database.db
              .update(account)
              .set({ accessToken: null, refreshToken: null })
              .where(eq(account.id, row.id))
              .pipe(Effect.orDie)
          }),
          { discard: true },
        )
      }),
    })
  }),
)
