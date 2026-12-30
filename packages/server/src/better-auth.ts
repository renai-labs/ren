export * as BetterAuth from "./better-auth.js"

import { cimd } from "@better-auth/cimd"
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2"
import { expo } from "@better-auth/expo"
import { mcp } from "@better-auth/mcp"
import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider"
import { AccountDeletion } from "@ren/core/account-deletion"
import { GitHubAccounts } from "@ren/core/github-accounts"
import { Mailer } from "@ren/core/mailer"
import { SignupGuard } from "@ren/core/signup-guard"
import type { SignupNotice } from "@ren/core/signup-notice"
import type { SpaceProvisioning } from "@ren/core/space/provisioning"
import { AuthDatabase } from "@ren/db/auth-database"
import { Database } from "@ren/db/database"
import { Auth } from "@ren/schema/auth"
import { ResourceIcon } from "@ren/schema/resource-icon"
import { BASE_ERROR_CODES, betterAuth } from "better-auth"
import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth"
import { APIError, createAuthEndpoint, createAuthMiddleware, getOAuthState, getSessionFromCtx } from "better-auth/api"
import { bearer, emailOTP, jwt, organization } from "better-auth/plugins"
import { genericOAuth } from "better-auth/plugins/generic-oauth"
import { and, eq, sql } from "drizzle-orm"
import { Option, Schema } from "effect"
import { AuthEmail } from "./auth-email.js"
import { AppleSignIn } from "./apple-sign-in.js"
import { DefaultOrganization } from "./default-organization.js"
import { OrganizationAccess } from "./organization-access.js"

export interface Input {
  readonly database: AuthDatabase.Interface["db"]
  readonly secret: string
  readonly baseURL: string
  readonly trustedOrigins: ReadonlyArray<string>
  readonly trustedProxies: ReadonlyArray<string>
  readonly google: { readonly clientId: string; readonly clientSecret: string }
  readonly apple?: AppleSignIn.Client
  readonly github?: {
    readonly clientId: string
    readonly clientSecret: string
    readonly sync: (userId: string) => Promise<void>
    readonly disconnect: (userId: string) => Promise<void>
  }
  readonly slack?: {
    readonly clientId: string
    readonly clientSecret: string
    readonly api: string
    readonly web: string
  }
  readonly appURL: string
  readonly requireEmailVerification: boolean
  readonly organizationLimit: number
  readonly mcpResource: string
  readonly fetchClientMetadataResource: ClientMetadataResourceFetch
  readonly sendEmail: (email: Mailer.Email) => void
  readonly announceSignup: (user: SignupUser) => void
  readonly logFailure: (message: string, error: unknown, userId: string) => Promise<void>
  readonly signupGuard: {
    readonly checkEmailSignUp: (email: string) => Promise<Option.Option<SignupGuard.Rejection>>
    readonly checkAccountCreation: (email: string) => Promise<Option.Option<SignupGuard.Rejection>>
    readonly hasVerifiedAlias: (email: string) => Promise<boolean>
  }
  readonly accountDeletion: { readonly isArchived: (userId: string) => Promise<boolean> }
  readonly provisioning: {
    readonly createInitialMemberships: (organizationId: string, user: ProvisioningUser) => Promise<void>
    readonly activatePendingMemberships: (organizationId: string, user: ProvisioningUser) => Promise<void>
    readonly archiveMemberships: (organizationId: string, userId: string) => Promise<void>
    readonly forgetInferenceMember: (organizationId: string, memberId: string) => Promise<void>
    readonly enrollInBilling: (
      organizationId: string,
      input: { readonly name: string; readonly ownerEmail: string },
    ) => Promise<void>
    readonly recordMemberJoined: (organizationId: string, userId: string) => Promise<void>
    readonly applyDefaultModel: (organizationId: string) => Promise<void>
  }
}

export type ProvisioningUser = Omit<SpaceProvisioning.User, "id"> & { readonly id: string }

export type SignupUser = Omit<SignupNotice.User, "id"> & { readonly id: string }

const ids = new Map<string, () => string>([
  ["user", Auth.UserID.create],
  ["session", Auth.SessionID.create],
  ["account", Auth.AccountID.create],
  ["verification", Auth.VerificationID.create],
  ["organization", Auth.OrganizationID.create],
  ["member", Auth.MemberID.create],
  ["invitation", Auth.InvitationID.create],
  ["jwks", Auth.JwkID.create],
  ["oauthClient", Auth.OAuthClientID.create],
  ["oauthResource", Auth.OAuthResourceID.create],
  ["oauthClientResource", Auth.OAuthClientResourceID.create],
  ["oauthRefreshToken", Auth.OAuthRefreshTokenID.create],
  ["oauthAccessToken", Auth.OAuthAccessTokenID.create],
  ["oauthConsent", Auth.OAuthConsentID.create],
  ["oauthClientAssertion", Auth.OAuthClientAssertionID.create],
])

export const mcpScope = "ren"

export const organizationClaim = "ren_org"

const mobileOrigins = Auth.mobileSchemes.map((scheme) => `${scheme}://`)

const ActiveOrganization = Schema.Struct({ activeOrganizationId: Schema.String })

// oxlint-disable-next-line ren/no-comments -- @better-auth/oauth-provider types its OpenAPI parameters with `items?: undefined`, which exactOptionalPropertyTypes refuses as a BetterAuthPlugin; the value is a valid plugin.
const oauthPlugin = (plugin: ReturnType<typeof mcp> | ReturnType<typeof cimd>) =>
  // ast-grep-ignore: no-chained-type-assertions, -- the value is a valid plugin; only the published type is wrong
  plugin as unknown as BetterAuthPlugin // oxlint-disable-line typescript/no-unsafe-type-assertion -- see the reason above

const signUpPath = "/sign-up/email"

const verifyingPaths = new Set(["/email-otp/verify-email", "/sign-in/email-otp"])

const sharedNetwork = { window: 60, max: 60 }

const sharedNetworkSignUp = { window: 60 * 60, max: 100 }

const SignUp = Schema.Struct({ email: Schema.String })

const CreateOrganization = Schema.Struct({ slug: Schema.String })

const Picture = Schema.optional(Schema.NullOr(ResourceIcon.Descriptor))

const UpdateUser = Schema.Struct({ image: Picture })

const UpdateOrganization = Schema.Struct({ data: Schema.Struct({ logo: Picture }) })

const invalidPicture = { message: "Choose an icon, an emoji or an uploaded image." }

const AcceptedConsent = Schema.Struct({ accept: Schema.Literal(true) })

const SlugConflict = Schema.Struct({
  cause: Schema.Struct({
    errno: Schema.Literal("23505"),
    constraint: Schema.Literals(["organization_slug_key", "organization_slug_uidx"]),
  }),
})

const NewMember = Schema.Struct({ userId: Schema.String, organizationId: Schema.String, role: Schema.String })

const owns = (role: string) => role.split(",").includes("owner")

const ownedOrganizations = (database: Pick<AuthDatabase.Interface["db"], "$count">, userId: string) =>
  database.$count(
    Database.Schema.member,
    and(
      eq(Database.Schema.member.userId, userId),
      sql`'owner' = any(string_to_array(${Database.Schema.member.role}, ','))`,
    ),
  )

const AccountOwnerConflict = Schema.Struct({
  cause: Schema.Struct({ errno: Schema.Literal("23505"), constraint: Schema.Literal(GitHubAccounts.ownerIndex) }),
})

const LinkSocial = Schema.Struct({ provider: Schema.String })

const signInChangePaths = new Set(["/link-social", "/unlink-account", "/oauth2/link"])

const guardSignInChanges = async (ctx: GenericEndpointContext, body: unknown) => {
  if (!signInChangePaths.has(ctx.path)) return
  const session = await getSessionFromCtx(ctx)
  if (!session || !Auth.isRecentSignIn(session.session.createdAt.getTime(), Date.now()))
    throw new APIError("FORBIDDEN", {
      message: `Confirm it’s you: sign in again, then change your sign-in methods within ${Auth.recentSignInMinutes} minutes.`,
    })
  if (ctx.path !== "/link-social" || !Schema.is(LinkSocial)(body) || body.provider !== "github") return
  const accounts = await ctx.context.internalAdapter.findAccounts(session.user.id)
  if (accounts.some((account) => account.providerId === "github"))
    throw new APIError("BAD_REQUEST", { message: GitHubAccounts.conflicts.other })
}

const generateId = (options: { model: string }) => {
  const generate = ids.get(options.model)
  if (!generate) throw new Error(`No ID generator registered for auth model: ${options.model}`)
  return generate()
}

const indexes = {
  id: "ren-indexes",
  schema: { account: { fields: {}, indexes: [{ fields: ["providerId", "accountId"], unique: true }] } },
} satisfies BetterAuthPlugin

const emailCodes = (input: Input) =>
  emailOTP({
    overrideDefaultEmailVerification: true,
    disableSignUp: true,
    otpLength: 6,
    expiresIn: AuthEmail.otpExpirySeconds,
    allowedAttempts: 5,
    storeOTP: "hashed",
    sendVerificationOTP: async (data) => {
      if (!Schema.is(AuthEmail.OTP)(data)) return
      if (data.type === "email-verification") {
        const user = await input.database.query.user.findFirst({
          columns: { emailVerified: true },
          where: { email: Auth.normalizeEmail(data.email) },
        })
        if (user?.emailVerified) return
      }
      input.sendEmail(AuthEmail.code(data))
    },
  })

const joinLinkCookie = "join_link"

const JoinLinkBody = Schema.toStandardSchemaV1(Schema.Struct({ token: Schema.String }))

const joinLink = {
  id: "ren-join-link",
  endpoints: {
    rememberJoinLink: createAuthEndpoint("/join-link/remember", { method: "POST", body: JoinLinkBody }, async (ctx) => {
      const cookie = ctx.context.createAuthCookie(joinLinkCookie, { maxAge: 60 * 60 })
      ctx.setCookie(cookie.name, ctx.body.token, cookie.attributes)
      return ctx.json({ ok: true })
    }),
  },
} satisfies BetterAuthPlugin

// oxlint-disable-next-line ren/no-comments -- The cookie is for sign-up by email. A provider sign-in carries its own destination, so a link the person opened and left does not apply to it.
const takeJoinToken = async (ctx: GenericEndpointContext) => {
  const cookie = ctx.context.createAuthCookie(joinLinkCookie)
  const remembered = ctx.getCookie(cookie.name) ?? ""
  if (remembered) ctx.setCookie(cookie.name, "", { ...cookie.attributes, maxAge: 0 })
  const oauth = await getOAuthState()
  return oauth ? (/\/join\/([^/?#]+)/u.exec(oauth.callbackURL)?.at(1) ?? "") : remembered
}

const provisionOrganization =
  (input: Input) =>
  async <Session extends { userId: string; activeOrganizationId?: string | null | undefined }>(
    session: Session,
    ctx: GenericEndpointContext | null,
  ) => {
    const joinToken = ctx ? await takeJoinToken(ctx) : ""
    if (session.activeOrganizationId) return { data: session }
    const organization = await DefaultOrganization.provision(input.database, session.userId, joinToken).catch(
      (error: unknown) => input.logFailure("Default organization provisioning failed", error, session.userId),
    )
    if (!organization) return { data: session }
    await input.provisioning
      .applyDefaultModel(organization.id)
      .catch((error: unknown) => input.logFailure("Default model failed", error, session.userId))
    if (organization.user) {
      await input.provisioning
        .createInitialMemberships(organization.id, organization.user)
        .catch((error: unknown) => input.logFailure("Space provisioning failed", error, session.userId))
      await input.provisioning
        .enrollInBilling(organization.id, { name: organization.name, ownerEmail: organization.user.email })
        .catch((error: unknown) => input.logFailure("Billing enrollment failed to start", error, session.userId))
    }
    return { data: { ...session, activeOrganizationId: organization.id } }
  }

const refuseArchived =
  (input: Input) =>
  async <Session extends { userId: string; activeOrganizationId?: string | null | undefined }>(
    session: Session,
    ctx: GenericEndpointContext | null,
  ) => {
    if (await input.accountDeletion.isArchived(session.userId)) {
      throw new APIError("FORBIDDEN", {
        code: "ACCOUNT_BEING_DELETED",
        message: `This account is being deleted. Contact ${AccountDeletion.support}.`,
      })
    }
    return provisionOrganization(input)(session, ctx)
  }

const guardRequests = (input: Input) =>
  createAuthMiddleware(async (ctx) => {
    const body: unknown = ctx.body
    switch (ctx.path) {
      case "/email-otp/send-verification-otp":
        if (!Schema.is(AuthEmail.OTP)(body)) throw new APIError("BAD_REQUEST", { message: "Invalid OTP type" })
        return
      case signUpPath: {
        if (!Schema.is(SignUp)(body)) return
        const rejection = await input.signupGuard.checkEmailSignUp(body.email)
        if (Option.isSome(rejection)) throw new APIError("BAD_REQUEST", rejection.value)
        return
      }
      case "/update-user":
        if (!Schema.is(UpdateUser)(body)) throw new APIError("BAD_REQUEST", invalidPicture)
        return
      case "/organization/update":
        if (!Schema.is(UpdateOrganization)(body)) throw new APIError("BAD_REQUEST", invalidPicture)
        return
      case "/organization/create":
        if (!Schema.is(CreateOrganization)(body)) return
        return { context: { body: { ...body, slug: Auth.organizationSlug(body.slug) } } }
      default:
        return guardSignInChanges(ctx, body)
    }
  })

const LeftMember = Schema.Struct({ id: Schema.String, organizationId: Schema.String, userId: Schema.String })

// oxlint-disable-next-line ren/no-comments -- Better Auth's leave runs no hook, so Ren offboards here.
const offboardLeaves = (input: Input) =>
  createAuthMiddleware(async (ctx) => {
    if (ctx.path !== "/organization/leave") return
    const left: unknown = ctx.context.returned
    if (!Schema.is(LeftMember)(left)) return
    await input.provisioning.archiveMemberships(left.organizationId, left.userId)
    await input.provisioning.forgetInferenceMember(left.organizationId, left.id)
  })

const consentOrganization = (input: Input) =>
  ({
    id: "ren-consent-organization",
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === "/oauth2/consent" && Schema.is(AcceptedConsent)(ctx.body),
          handler: createAuthMiddleware(async (ctx) => {
            const session = await getSessionFromCtx(ctx)
            if (!session) return
            const organizationId = ctx.headers?.get(Auth.consentOrganizationHeader) ?? ""
            const member = await input.database.query.member.findFirst({
              columns: { id: true },
              where: { userId: session.user.id, organizationId },
            })
            if (!member) throw new APIError("FORBIDDEN", { message: "Choose an organization that you belong to." })
            return {
              context: {
                context: {
                  session: { ...session, session: { ...session.session, activeOrganizationId: organizationId } },
                },
              },
            }
          }),
        },
      ],
    },
  }) satisfies BetterAuthPlugin

const SlackProfile = Schema.Struct({
  "https://slack.com/team_id": Schema.String,
  "https://slack.com/user_id": Schema.String,
})

const slackSignIn = (slack: NonNullable<Input["slack"]>) => ({
  providerId: "slack",
  name: "Slack",
  authorizationUrl: `${slack.web}/openid/connect/authorize`,
  tokenUrl: `${slack.api}/openid.connect.token`,
  userInfoUrl: `${slack.api}/openid.connect.userInfo`,
  clientId: slack.clientId,
  clientSecret: slack.clientSecret,
  scopes: ["openid", "email", "profile"],
  requireEmailVerification: true,
  accountSubject: (context: { readonly profile: unknown }) => {
    const profile = Schema.decodeUnknownSync(SlackProfile)(context.profile)
    return `${profile["https://slack.com/team_id"]}:${profile["https://slack.com/user_id"]}`
  },
})

const syncGitHub = (input: Input, account: { readonly providerId: string; readonly userId: string }) =>
  account.providerId === "github" ? input.github?.sync(account.userId) : undefined

const guardAccountCreation =
  (input: Input) =>
  async <User extends { email: string }>(user: User, ctx: { path?: string } | null | undefined) => {
    if (ctx?.path === signUpPath) {
      if (await input.signupGuard.hasVerifiedAlias(user.email)) {
        throw APIError.from(
          input.requireEmailVerification ? "FORBIDDEN" : "UNPROCESSABLE_ENTITY",
          BASE_ERROR_CODES.USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL,
        )
      }
      return { data: user }
    }
    const rejection = await input.signupGuard.checkAccountCreation(user.email)
    if (Option.isSome(rejection)) throw new APIError("BAD_REQUEST", rejection.value)
    return { data: user }
  }

export const make = (input: Input) => {
  const appURL = `${input.appURL.replace(/\/$/, "")}/`
  const organizationPlugin = organization({
    ac: OrganizationAccess.control,
    roles: OrganizationAccess.roles,
    invitationExpiresIn: 60 * 60 * 24 * 7,
    requireEmailVerificationOnInvitation: false,
    organizationLimit: async (user) => (await ownedOrganizations(input.database, user.id)) >= input.organizationLimit,
    organizationHooks: {
      afterCreateOrganization: async (data) => {
        await input.provisioning.applyDefaultModel(data.organization.id)
        await input.provisioning.enrollInBilling(data.organization.id, {
          name: data.organization.name,
          ownerEmail: data.user.email,
        })
      },
      afterAddMember: (data) => input.provisioning.createInitialMemberships(data.organization.id, data.user),
      afterAcceptInvitation: async (data) => {
        await input.provisioning.createInitialMemberships(data.organization.id, data.user)
        await input.provisioning.activatePendingMemberships(data.organization.id, data.user)
        await input.provisioning.recordMemberJoined(data.organization.id, data.user.id)
      },
      afterRemoveMember: async (data) => {
        await input.provisioning.archiveMemberships(data.organization.id, data.user.id)
        await input.provisioning.forgetInferenceMember(data.organization.id, data.member.id)
      },
    },
    sendInvitationEmail: async (data) => {
      const url = new URL("signup", appURL)
      url.searchParams.set("invitationId", data.invitation.id)
      input.sendEmail(AuthEmail.invitation(data.email, url))
    },
  })
  return betterAuth({
    appName: "Ren",
    secret: input.secret,
    baseURL: input.baseURL,
    basePath: "/auth",
    disabledPaths: [
      "/email-otp/check-verification-otp",
      "/email-otp/request-password-reset",
      "/email-otp/reset-password",
      "/forget-password/email-otp",
      "/email-otp/request-email-change",
      "/email-otp/change-email",
    ],
    trustedOrigins: (request) => [
      ...input.trustedOrigins,
      ...mobileOrigins,
      ...(input.apple && request?.method === "POST" && new URL(request.url).pathname === "/auth/callback/apple"
        ? [AppleSignIn.issuer]
        : []),
    ],
    database: (options) => {
      const adapter = drizzleAdapter(input.database, { provider: "pg", schema: Database.Schema })(options)
      const createOwner = async <T extends Record<string, unknown>, R = T>(
        args: Parameters<typeof adapter.create<T, R>>[0],
        member: typeof NewMember.Type,
      ) => {
        const created = await input.database.transaction(async (tx) => {
          await tx
            .select({ id: Database.Schema.user.id })
            .from(Database.Schema.user)
            .where(eq(Database.Schema.user.id, member.userId))
            .for("update")
          const founding =
            (await tx.$count(
              Database.Schema.member,
              eq(Database.Schema.member.organizationId, member.organizationId),
            )) === 0
          if (founding && (await ownedOrganizations(tx, member.userId)) >= input.organizationLimit) {
            await tx
              .delete(Database.Schema.organization)
              .where(eq(Database.Schema.organization.id, member.organizationId))
            return null
          }
          return drizzleAdapter(tx, { provider: "pg", schema: Database.Schema })(options).create<T, R>(args)
        })
        if (!created)
          throw APIError.from(
            "FORBIDDEN",
            organizationPlugin.$ERROR_CODES.YOU_HAVE_REACHED_THE_MAXIMUM_NUMBER_OF_ORGANIZATIONS,
          )
        return created
      }
      return {
        ...adapter,
        create: <T extends Record<string, unknown>, R = T>(args: Parameters<typeof adapter.create<T, R>>[0]) =>
          (args.model === "member" && Schema.is(NewMember)(args.data) && owns(args.data.role)
            ? createOwner<T, R>(args, args.data)
            : adapter.create<T, R>(args)
          ).catch((error: unknown) => {
            if (args.model === "organization" && Schema.is(SlugConflict)(error)) {
              throw APIError.from("BAD_REQUEST", organizationPlugin.$ERROR_CODES.ORGANIZATION_SLUG_ALREADY_TAKEN)
            }
            if (args.model === "account" && Schema.is(AccountOwnerConflict)(error)) {
              throw new APIError("BAD_REQUEST", { message: GitHubAccounts.conflicts.other })
            }
            throw error
          }),
      }
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: input.requireEmailVerification,
      sendResetPassword: async (data) => {
        const url = new URL("reset-password", appURL)
        url.searchParams.set("token", data.token)
        input.sendEmail(AuthEmail.resetPassword(data.user.email, url))
      },
    },
    session: { expiresIn: 60 * 60 * 24 * 90 },
    rateLimit: {
      customRules: {
        [signUpPath]: sharedNetworkSignUp,
        "/email-otp/verify-email": sharedNetwork,
        "/sign-in/social": sharedNetwork,
        "/sign-in/apple": sharedNetwork,
        "/sign-in/oauth2": sharedNetwork,
      },
    },
    emailVerification: { sendOnSignIn: true, autoSignInAfterVerification: true },
    hooks: { before: guardRequests(input), after: offboardLeaves(input) },
    socialProviders: {
      ...(input.apple && { apple: input.apple.provider }),
      google: {
        clientId: input.google.clientId,
        clientSecret: input.google.clientSecret,
        requireEmailVerification: true,
      },
      ...(input.github && {
        github: {
          clientId: input.github.clientId,
          clientSecret: input.github.clientSecret,
          requireEmailVerification: true,
        },
      }),
    },
    account: {
      accountLinking: { enabled: true, trustedProviders: ["google"], allowDifferentEmails: true },
    },
    databaseHooks: {
      user: {
        create: {
          before: guardAccountCreation(input),
          after: async (user) => (user.emailVerified ? input.announceSignup(user) : undefined),
        },
        update: {
          after: async (user, ctx) =>
            user.emailVerified && verifyingPaths.has(ctx?.path ?? "") ? input.announceSignup(user) : undefined,
        },
      },
      session: {
        create: {
          before: refuseArchived(input),
          after: async (session) => input.github?.sync(session.userId),
        },
      },
      account: {
        create: { after: async (account) => syncGitHub(input, account) },
        update: { after: async (account) => syncGitHub(input, account) },
        delete: {
          after: async (account) =>
            account.providerId === "github" ? input.github?.disconnect(account.userId) : undefined,
        },
      },
    },
    plugins: [
      bearer(),
      expo(),
      emailCodes(input),
      organizationPlugin,
      jwt({ disableSettingJwtHeader: true }),
      oauthPlugin(
        mcp({
          resource: input.mcpResource,
          loginPage: new URL("login", appURL).href,
          consentPage: new URL("consent", appURL).href,
          signup: { page: new URL("signup", appURL).href },
          scopes: ["openid", "profile", "email", "offline_access", mcpScope],
          accessTokenExpiresIn: 60 * 60,
          refreshTokenExpiresIn: 60 * 60 * 24 * 30,
          postLogin: {
            page: new URL("consent", appURL).href,
            shouldRedirect: () => false,
            consentReferenceId: (context) =>
              Schema.decodeUnknownOption(ActiveOrganization)(context.session).pipe(
                Option.map((session) => session.activeOrganizationId),
                Option.getOrUndefined,
              ),
          },
          customAccessTokenClaims: (info) => (info.referenceId ? { [organizationClaim]: info.referenceId } : {}),
        }),
      ),
      oauthPlugin(
        cimd({
          fetchClientMetadataResource: input.fetchClientMetadataResource,
          metadataProfile: "mcp-2026-07-28",
        }),
      ),
      consentOrganization(input),
      joinLink,
      genericOAuth({ config: input.slack ? [slackSignIn(input.slack)] : [] }),
      indexes,
      ...(input.apple ? ([input.apple.plugin] as const) : ([] as const)),
    ],
    advanced: {
      // oxlint-disable-next-line ren/no-comments -- Better Auth skips the origin check when NODE_ENV is "test"; keep it on so tests match production
      disableOriginCheck: false,
      ipAddress: { trustedProxies: [...input.trustedProxies] },
      database: { generateId },
    },
  })
}
