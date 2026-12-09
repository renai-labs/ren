export * as Auth from "./auth.js"

import { fetchClientMetadataResource } from "@better-auth/cimd/node"
import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider"
import { AccountDeletion } from "@ren/core/account-deletion"
import { BillingEnrollment } from "@ren/core/billing-enrollment"
import { GitHubAccounts } from "@ren/core/github-accounts"
import { Mailer } from "@ren/core/mailer"
import { Onboarding } from "@ren/core/onboarding"
import type { OrganizationInvitation } from "@ren/core/organization-invitation"
import { Primitive } from "@ren/core/primitive"
import { ProviderSettings } from "@ren/core/provider-settings"
import { RenInferenceRemoval } from "@ren/core/ren-inference-removal"
import { SignupGuard } from "@ren/core/signup-guard"
import { SignupNotice } from "@ren/core/signup-notice"
import { SlackApp } from "@ren/core/slack-app"
import { SpaceProvisioning } from "@ren/core/space/provisioning"
import { AuthDatabase } from "@ren/db/auth-database"
import { type AuthenticatedSession } from "@ren/protocol/middleware/authentication"
import { Auth } from "@ren/schema/auth"
import { Hand } from "@ren/util/environment"
import { dispatchAuthEndpoint, isAPIError } from "better-auth/api"
import { verifyJwsAccessToken } from "better-auth/oauth2"
import { Cause, Clock, Config, Context, Effect, FiberSet, Layer, Option, Redacted, Schema } from "effect"
import { BetterAuth } from "./better-auth.js"

interface Interface {
  readonly handler: (request: Request) => Promise<Response>
  readonly trustedOrigins: ReadonlyArray<string>
  readonly getSession: (headers: Headers) => Effect.Effect<Option.Option<AuthenticatedSession>>
  readonly getAccessToken: (headers: Headers) => Effect.Effect<Option.Option<AuthenticatedSession>>
  readonly actAs: (caller: Caller) => Effect.Effect<Option.Option<AuthenticatedSession>>
  readonly addMember: (input: {
    readonly userId: Auth.UserID
    readonly organizationId: Auth.OrganizationID
  }) => Effect.Effect<void>
  readonly createInvitation: OrganizationInvitation.Invite
  readonly cancelInvitation: OrganizationInvitation.Cancel
  readonly mcpChallenge: string
  readonly getActiveMembership: (
    session: AuthenticatedSession,
    headers: Headers,
  ) => Effect.Effect<Option.Option<Membership>>
}

interface Caller {
  readonly userId: string
  readonly organizationId: string
}

interface Membership {
  readonly organization: Auth.Organization
  readonly roles: ReadonlyArray<string>
}

export class Service extends Context.Service<Service, Interface>()("@ren/server/Auth") {}

export const ClientMetadataFetch = Context.Reference<ClientMetadataResourceFetch>(
  "@ren/server/Auth/ClientMetadataFetch",
  {
    defaultValue: () => (input, init) =>
      new Request(input).url === Auth.cliClient.client_id
        ? Response.json(Auth.cliClient, { headers: { "cache-control": "max-age=86400" } })
        : fetchClientMetadataResource(input, init),
  },
)

export const mcpPath = "/mcp"

export const consentOrganizationHeader = Auth.consentOrganizationHeader

const CreatedInvitation = Schema.Struct({ id: Auth.InvitationID })

const AccessToken = Schema.Struct({
  sub: Auth.UserID,
  [BetterAuth.organizationClaim]: Auth.OrganizationID,
  scope: Schema.String,
})

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* AuthDatabase.Service
    const mailer = yield* Mailer.Service
    const signupGuard = yield* SignupGuard.Service
    const signupNotice = yield* SignupNotice.Service
    const accountDeletion = yield* AccountDeletion.Service
    const provisioning = yield* SpaceProvisioning.Service
    const inferenceRemoval = yield* RenInferenceRemoval.Service
    const billingEnrollment = yield* BillingEnrollment.Service
    const onboarding = yield* Onboarding.Service
    const providerSettings = yield* ProviderSettings.Service
    const accounts = yield* GitHubAccounts.Service
    const slack = yield* SlackApp.Service
    const toProvisioningUser = (user: BetterAuth.ProvisioningUser) => ({ ...user, id: Auth.UserID.make(user.id) })
    const clientMetadataFetch = yield* ClientMetadataFetch
    const run = yield* FiberSet.makeRuntime()
    const runPromise = yield* FiberSet.makeRuntimePromise()
    const config = yield* Config.all({
      secret: Config.Redacted("BETTER_AUTH_SECRET"),
      baseURL: Config.String("BETTER_AUTH_URL"),
      trustedOrigins: Config.Array(Schema.String, "TRUSTED_ORIGINS").pipe(Config.withDefault([])),
      trustedProxies: Config.Array(Schema.String, "TRUSTED_PROXIES").pipe(Config.withDefault([])),
      googleClientId: Config.String("GOOGLE_CLIENT_ID"),
      googleClientSecret: Config.Redacted("GOOGLE_CLIENT_SECRET"),
      appURL: Config.String("APP_URL"),
      skipEmailVerification: Config.Boolean("SKIP_EMAIL_VERIFICATION").pipe(Config.withDefault(false)),
      local: Hand.local,
    })
    if (config.skipEmailVerification && !config.local) {
      return yield* Effect.die(new Error("SKIP_EMAIL_VERIFICATION requires NODE_ENV=development or test"))
    }
    const mcpResource = new URL(mcpPath, config.baseURL).href
    const auth = BetterAuth.make({
      database: database.db,
      secret: Redacted.value(config.secret),
      baseURL: config.baseURL,
      trustedOrigins: config.trustedOrigins,
      trustedProxies: config.trustedProxies,
      google: { clientId: config.googleClientId, clientSecret: Redacted.value(config.googleClientSecret) },
      ...Option.match(accounts.signIn, {
        onNone: () => ({}),
        onSome: (app) => ({
          github: {
            clientId: app.clientId,
            clientSecret: Redacted.value(app.clientSecret),
            sync: (userId: string) => runPromise(accounts.sync(Auth.UserID.make(userId))),
            disconnect: (userId: string) => runPromise(accounts.disconnect(Auth.UserID.make(userId))),
          },
        }),
      }),
      ...Option.match(slack.client, {
        onNone: () => ({}),
        onSome: (client) => ({
          slack: {
            clientId: client.settings.clientId,
            clientSecret: Redacted.value(client.settings.clientSecret),
            api: client.settings.api,
            web: client.settings.web,
          },
        }),
      }),
      appURL: config.appURL,
      mcpResource,
      fetchClientMetadataResource: clientMetadataFetch,
      requireEmailVerification: !config.skipEmailVerification,
      sendEmail: (email) => {
        run(mailer.send(email).pipe(Effect.ignoreCause({ log: "Error", message: "Failed to send email" })))
      },
      announceSignup: (user) => {
        run(signupNotice.announce({ ...user, id: Auth.UserID.make(user.id) }))
      },
      logFailure: (message, error, userId) =>
        runPromise(Effect.logError(message, Cause.die(error)).pipe(Effect.annotateLogs({ "user.id": userId }))),
      signupGuard: {
        checkEmailSignUp: (email) => runPromise(signupGuard.checkEmailSignUp(email)),
        checkAccountCreation: (email) => runPromise(signupGuard.checkAccountCreation(email)),
        hasVerifiedAlias: (email) => runPromise(signupGuard.hasVerifiedAlias(email)),
      },
      accountDeletion: { isArchived: (userId) => runPromise(accountDeletion.isArchived(Auth.UserID.make(userId))) },
      provisioning: {
        createInitialMemberships: (organizationId, user) =>
          runPromise(
            provisioning.createInitialMemberships(Auth.OrganizationID.make(organizationId), toProvisioningUser(user)),
          ),
        activatePendingMemberships: (organizationId, user) =>
          runPromise(
            provisioning.activatePendingMemberships(Auth.OrganizationID.make(organizationId), toProvisioningUser(user)),
          ),
        archiveMemberships: (organizationId, userId) =>
          runPromise(
            provisioning.archiveMemberships(Auth.OrganizationID.make(organizationId), Auth.UserID.make(userId)),
          ),
        forgetInferenceMember: (organizationId, memberId) =>
          runPromise(
            inferenceRemoval.forgetMember({
              organizationId: Auth.OrganizationID.make(organizationId),
              memberId: Auth.MemberID.make(memberId),
            }),
          ),
        enrollInBilling: (organizationId, customer) =>
          runPromise(
            billingEnrollment.enroll({ organizationId: Auth.OrganizationID.make(organizationId), ...customer }),
          ),
        recordMemberJoined: (organizationId, userId) =>
          runPromise(
            onboarding.record(Auth.OrganizationID.make(organizationId), Onboarding.steps.organization.memberJoined, {
              occurrence: userId,
            }),
          ),
        applyDefaultModel: (organizationId) =>
          runPromise(providerSettings.applyDefaultModel(Auth.OrganizationID.make(organizationId))),
      },
    })
    const context = yield* Effect.promise(() => auth.$context)
    const jwksCache = {}
    const actAs = Effect.fn("Auth.actAs")(function* (caller: Caller) {
      const member = yield* Effect.promise(() =>
        database.db.query.member.findFirst({
          columns: {},
          with: {
            user: { columns: { id: true, name: true, email: true, emailVerified: true, image: true, timeZone: true } },
          },
          where: { userId: caller.userId, organizationId: caller.organizationId },
        }),
      )
      if (!member?.user) return Option.none<AuthenticatedSession>()
      if (yield* accountDeletion.isArchived(Auth.UserID.make(caller.userId))) return Option.none<AuthenticatedSession>()
      const user: typeof Auth.User.Encoded = member.user
      return Option.some<AuthenticatedSession>({
        user: yield* Schema.decodeEffect(Auth.User)(user).pipe(Effect.orDie),
        session: { activeOrganizationId: caller.organizationId, fixedOrganization: true },
      })
    })
    const asMember = Effect.fnUntraced(function* (
      endpoint: Parameters<typeof dispatchAuthEndpoint>[0],
      caller: Caller,
      body: Readonly<Record<string, unknown>>,
    ) {
      const user = yield* Effect.promise(() => context.internalAdapter.findUserById(caller.userId))
      if (!user) return yield* new Primitive.Forbidden({ message: "You are not a member of this organization." })
      const now = new Date(yield* Clock.currentTimeMillis)
      const session = {
        user,
        session: {
          id: "",
          token: "",
          userId: user.id,
          createdAt: now,
          updatedAt: now,
          expiresAt: now,
          activeOrganizationId: caller.organizationId,
        },
      }
      return yield* Effect.tryPromise({
        try: () => dispatchAuthEndpoint(endpoint, { body, headers: new Headers(), context: { ...context, session } }),
        catch: (error) => error,
      }).pipe(
        Effect.catch((error) =>
          isAPIError(error)
            ? Effect.fail(
                error.statusCode === 403
                  ? new Primitive.Forbidden({ message: error.message })
                  : new Primitive.Conflict({ message: error.message }),
              )
            : Effect.die(error),
        ),
      )
    })
    return Service.of({
      handler: auth.handler,
      trustedOrigins: config.trustedOrigins,
      getSession: Effect.fn("Auth.getSession")(function* (headers: Headers) {
        const session = yield* Effect.promise(() => auth.api.getSession({ headers }))
        if (!session) return Option.none()
        if (yield* accountDeletion.isArchived(Auth.UserID.make(session.user.id))) return Option.none()
        const user: typeof Auth.User.Encoded = session.user
        return Option.some({
          user: yield* Schema.decodeEffect(Auth.User)(user).pipe(Effect.orDie),
          session: { activeOrganizationId: session.session.activeOrganizationId ?? null },
        })
      }),
      getAccessToken: Effect.fn("Auth.getAccessToken")(function* (headers: Headers) {
        const token = /^Bearer\s+(\S+)$/iu.exec(headers.get("authorization") ?? "")?.at(1)
        if (!token) return Option.none()
        const payload = yield* Effect.tryPromise(() =>
          verifyJwsAccessToken(token, {
            jwksFetch: () => auth.api.getJwks(),
            jwksCacheKey: jwksCache,
            verifyOptions: { issuer: context.baseURL, audience: mcpResource },
          }),
        ).pipe(Effect.option)
        if (Option.isNone(payload) || "cnf" in payload.value) return Option.none()
        const claims = Schema.decodeUnknownOption(AccessToken)(payload.value)
        if (Option.isNone(claims) || !claims.value.scope.split(" ").includes(BetterAuth.mcpScope)) return Option.none()
        return yield* actAs({ userId: claims.value.sub, organizationId: claims.value[BetterAuth.organizationClaim] })
      }),
      actAs,
      addMember: Effect.fn("Auth.addMember")(function* (input: {
        readonly userId: Auth.UserID
        readonly organizationId: Auth.OrganizationID
      }) {
        yield* Effect.promise(() => auth.api.addMember({ body: { ...input, role: "member" } }))
      }),
      createInvitation: Effect.fn("Auth.createInvitation")(function* (
        input: Parameters<OrganizationInvitation.Invite>[0],
      ) {
        const created = yield* asMember(auth.invitations.create, input, {
          email: input.email,
          role: input.role,
          organizationId: input.organizationId,
          resend: false,
        })
        return (yield* Schema.decodeUnknownEffect(CreatedInvitation)(created).pipe(Effect.orDie)).id
      }),
      cancelInvitation: Effect.fn("Auth.cancelInvitation")(function* (
        input: Parameters<OrganizationInvitation.Cancel>[0],
      ) {
        yield* asMember(auth.invitations.cancel, input, { invitationId: input.invitationId })
      }),
      mcpChallenge: `Bearer resource_metadata="${new URL(`/.well-known/oauth-protected-resource${mcpPath}`, config.baseURL).href}", scope="${BetterAuth.mcpScope}"`,
      getActiveMembership: Effect.fn("Auth.getActiveMembership")(function* (
        session: AuthenticatedSession,
        headers: Headers,
      ) {
        const membership = yield* Effect.promise(() =>
          database.db.query.member.findFirst({
            columns: { role: true },
            with: { organization: { columns: { id: true, name: true, slug: true, logo: true } } },
            where: session.session.fixedOrganization
              ? { userId: session.user.id, organizationId: session.session.activeOrganizationId ?? "" }
              : { userId: session.user.id },
            orderBy: (member, { asc, desc, sql }) => [
              desc(sql`${member.organizationId} is not distinct from ${session.session.activeOrganizationId}`),
              asc(member.createdAt),
              asc(member.id),
            ],
          }),
        )
        const active = membership?.organization
        if (!membership || !active) return Option.none()
        if (active.id !== session.session.activeOrganizationId) {
          yield* Effect.promise(() => auth.api.setActiveOrganization({ headers, body: { organizationId: active.id } }))
        }
        const organization: typeof Auth.Organization.Encoded = active
        return Option.some({
          organization: yield* Schema.decodeEffect(Auth.Organization)(organization).pipe(Effect.orDie),
          roles: Auth.roles(membership.role),
        })
      }),
    })
  }),
).pipe(Layer.provide(SpaceProvisioning.layer))
