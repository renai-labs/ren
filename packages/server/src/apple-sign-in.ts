export * as AppleSignIn from "./apple-sign-in.js"

import { DurableRunner } from "@ren/core/durable-runner"
import type { AuthDatabase } from "@ren/db/auth-database"
import { Database } from "@ren/db/database"
import { Auth } from "@ren/schema/auth"
import { APIError, createAuthEndpoint } from "better-auth/api"
import { setSessionCookie } from "better-auth/cookies"
import { handleOAuthUserInfo } from "better-auth/oauth2"
import { and, eq, lt } from "drizzle-orm"
import { Config, Context, Effect, FiberSet, Option, Redacted, Schedule, Schema } from "effect"
import { createRemoteJWKSet, decodeJwt, errors, importPKCS8, jwtVerify, type JWTVerifyOptions, SignJWT } from "jose"

export const issuer = "https://appleid.apple.com"

export const Endpoint = Context.Reference<string>("@ren/server/AppleSignIn/Endpoint", { defaultValue: () => issuer })

const Revoke = DurableRunner.make("AppleSignInRevoke", {
  payload: { userId: Auth.UserID },
  idempotencyKey: ({ userId }) => `apple-sign-in-revoke:${userId}`,
})

const NativeBody = Schema.toStandardSchemaV1(
  Schema.Struct({
    authorizationCode: Schema.NonEmptyString,
    nonce: Schema.NonEmptyString,
    name: Schema.optional(Schema.String.check(Schema.isMaxLength(256))),
  }),
)

const Tokens = Schema.Struct({ id_token: Schema.NonEmptyString, refresh_token: Schema.NonEmptyString })
const Refusal = Schema.Struct({ error: Schema.String })

const Notification = Schema.toStandardSchemaV1(Schema.Struct({ payload: Schema.NonEmptyString }))
const Event = Schema.Struct({ type: Schema.String, sub: Schema.NonEmptyString, event_time: Schema.Int })
const decodeEvent = Schema.decodeUnknownOption(Schema.Union([Event, Schema.fromJsonString(Event)]))

export const make = Effect.fnUntraced(function* (db: AuthDatabase.Interface["db"]) {
  const clientId = yield* Config.String("APPLE_CLIENT_ID").pipe(Config.withDefault(""))
  if (!clientId) return
  const config = yield* Config.all({
    teamId: Config.NonEmptyString("APPLE_TEAM_ID"),
    keyId: Config.NonEmptyString("APPLE_KEY_ID"),
    bundle: Config.NonEmptyString("APPLE_APP_BUNDLE_IDENTIFIER"),
    key: Config.Redacted("APPLE_PRIVATE_KEY"),
  })
  const endpoint = yield* Endpoint
  const key = yield* Effect.promise(() =>
    importPKCS8(Redacted.value(config.key).replaceAll("\\n", "\n").trim(), "ES256"),
  )
  const sign = (subject: string) =>
    new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: config.keyId })
      .setIssuer(config.teamId)
      .setAudience(issuer)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime("30d")
      .sign(key)
  let secret = yield* Effect.promise(() => sign(clientId))
  yield* Effect.tryPromise(() => sign(clientId)).pipe(
    Effect.tap((next) =>
      Effect.sync(() => {
        secret = next
      }),
    ),
    Effect.catchCause((cause) => Effect.logError("Could not renew Apple client secret", cause)),
    Effect.schedule(Schedule.spaced("1 day")),
    Effect.forkScoped,
  )
  const run = yield* FiberSet.makeRuntime()
  const unavailable = (error: unknown) => {
    run(Effect.logError("Sign in with Apple failed", error))
    return new APIError("SERVICE_UNAVAILABLE", {
      code: "APPLE_UNAVAILABLE",
      message: "Sign in with Apple isn’t working right now. Try again later or use another sign-in method.",
    })
  }
  const keys = createRemoteJWKSet(new URL("/auth/keys", endpoint))
  const verify = (token: string, options: JWTVerifyOptions) =>
    jwtVerify(token, keys, { issuer, algorithms: ["RS256"], ...options }).then(
      (verified) => verified.payload,
      (error: unknown) => {
        if (
          error instanceof errors.JOSEError &&
          error.code !== errors.JOSEError.code &&
          error.code !== errors.JWKSTimeout.code
        )
          return
        throw unavailable(error)
      },
    )
  const exchange = async (code: string) => {
    const response = await fetch(`${endpoint}/auth/token`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: config.bundle,
        client_secret: await sign(config.bundle),
        code,
      }),
    }).catch((error: unknown) => {
      throw unavailable(error)
    })
    const answer: unknown = await response.json().catch(() => undefined)
    if (response.ok) {
      const tokens = Schema.decodeUnknownOption(Tokens)(answer)
      if (Option.isSome(tokens)) return tokens.value
    }
    const refusal = Option.getOrUndefined(Schema.decodeUnknownOption(Refusal)(answer))?.error
    if (refusal === "invalid_grant") return
    throw unavailable(new Error(`Apple’s token exchange answered ${response.status} ${refusal ?? "without tokens"}`))
  }
  const revoke = yield* DurableRunner.supervised(Revoke, ({ userId }) =>
    Effect.tryPromise({
      try: async () => {
        const accounts = await db.query.account.findMany({
          columns: { id: true, idToken: true, refreshToken: true },
          where: { userId, providerId: "apple" },
        })
        await Promise.all(
          accounts.map(async (account) => {
            if (!account.refreshToken) return
            const subject =
              account.idToken && decodeJwt(account.idToken).aud === config.bundle ? config.bundle : clientId
            const response = await fetch(`${endpoint}/auth/revoke`, {
              method: "POST",
              redirect: "error",
              signal: AbortSignal.timeout(5000),
              body: new URLSearchParams({
                client_id: subject,
                client_secret: await sign(subject),
                token: account.refreshToken,
                token_type_hint: "refresh_token",
              }),
            })
            if (!response.ok) throw new Error(`Apple revocation failed (${response.status})`)
            await db
              .update(Database.Schema.account)
              .set({ accessToken: null, refreshToken: null, idToken: null })
              .where(eq(Database.Schema.account.id, account.id))
          }),
        )
      },
      catch: (error) => new Error(`Could not revoke Apple authorization: ${String(error)}`),
    }),
  )
  const identity = async (profile: { sub: string; email?: unknown; email_verified?: unknown }, name?: string) => {
    if (!profile.email) {
      const linked = await db.query.account.findFirst({
        columns: {},
        where: { accountId: profile.sub, providerId: "apple" },
        with: { user: { columns: { name: true, email: true, emailVerified: true } } },
      })
      return linked?.user
    }
    if (typeof profile.email !== "string" || !Auth.isEmail(profile.email)) return
    return {
      email: profile.email,
      emailVerified: profile.email_verified === true || profile.email_verified === "true",
      name: name?.trim() ?? "",
    }
  }

  return {
    revoke,
    provider: {
      clientId,
      get clientSecret() {
        return secret
      },
      requireEmailVerification: true,
      disableIdTokenSignIn: true,
      mapProfileToUser: async (profile: { sub: string; name: string; email?: string; email_verified: unknown }) =>
        (await identity(profile, profile.name)) ?? {},
    },
    plugin: {
      id: "ren-apple",
      endpoints: {
        appleNotifications: createAuthEndpoint(
          "/apple/notifications",
          { method: "POST", body: Notification },
          async (ctx) => {
            const payload = await verify(ctx.body.payload, {
              audience: [config.bundle, clientId],
              requiredClaims: ["iat", "jti"],
            })
            if (!payload) throw new APIError("UNAUTHORIZED")
            const decoded = decodeEvent(payload.events)
            if (Option.isNone(decoded)) throw new APIError("BAD_REQUEST")
            const event = decoded.value
            if (event.type === "consent-revoked" || event.type === "account-deleted") {
              const until = new Date(event.event_time > 1e12 ? event.event_time + 1 : (event.event_time + 1) * 1000)
              const account = Database.Schema.account
              const session = Database.Schema.session
              const refreshToken = Database.Schema.oauthRefreshToken
              await db.transaction(async (tx) => {
                const linked = await tx.query.account.findFirst({
                  columns: { id: true, userId: true },
                  where: { providerId: "apple", accountId: event.sub, createdAt: { lt: until } },
                })
                if (!linked) return
                await tx
                  .update(account)
                  .set({ accessToken: null, refreshToken: null, idToken: null })
                  .where(and(eq(account.id, linked.id), lt(account.updatedAt, until)))
                await tx.delete(session).where(and(eq(session.userId, linked.userId), lt(session.createdAt, until)))
                // oxlint-disable-next-line ren/no-comments -- A refreshed token is a new row; authTime keeps the sign-in it came from.
                await tx
                  .delete(refreshToken)
                  .where(and(eq(refreshToken.userId, linked.userId), lt(refreshToken.authTime, until)))
              })
            }
            return ctx.json({ ok: true })
          },
        ),
        signInApple: createAuthEndpoint("/sign-in/apple", { method: "POST", body: NativeBody }, async (ctx) => {
          const invalid = new APIError("UNAUTHORIZED", { message: "Couldn’t verify Apple sign-in. Try again." })
          const tokens = await exchange(ctx.body.authorizationCode)
          if (!tokens) throw invalid
          const profile = await verify(tokens.id_token, {
            audience: config.bundle,
            maxTokenAge: "10m",
            requiredClaims: ["exp", "sub", "nonce"],
          })
          if (!profile?.sub || profile.nonce !== new Bun.CryptoHasher("sha256").update(ctx.body.nonce).digest("hex"))
            throw invalid
          const user = await identity(
            { sub: profile.sub, email: profile.email, email_verified: profile.email_verified },
            ctx.body.name,
          )
          if (!user?.emailVerified)
            throw new APIError("UNAUTHORIZED", {
              code: "VERIFIED_EMAIL_REQUIRED",
              message: "Apple didn’t share a verified email address. Use another sign-in method.",
            })
          const result = await handleOAuthUserInfo(ctx, {
            userInfo: { id: profile.sub, ...user },
            account: {
              providerId: "apple",
              accountId: profile.sub,
              refreshToken: tokens.refresh_token,
              idToken: tokens.id_token,
            },
          })
          if (result.error === "account not linked")
            throw new APIError("UNAUTHORIZED", {
              code: "ACCOUNT_NOT_LINKED",
              message: "You already have an account with this email. Sign in with an emailed code instead.",
            })
          if (!result.data) throw invalid
          await setSessionCookie(ctx, result.data)
          return ctx.json({ token: result.data.session.token, user: result.data.user })
        }),
      },
    },
  }
})

export type Client = NonNullable<Effect.Success<ReturnType<typeof make>>>
