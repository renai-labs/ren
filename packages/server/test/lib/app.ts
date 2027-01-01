import { BunHttpServer, BunServices } from "@effect/platform-bun"
import { Machines } from "@ren/core/machines"
import { InferenceBackend } from "@ren/core/inference-backend"
import { ModelLists } from "@ren/core/model-lists"
import { ProviderSettings } from "@ren/core/provider-settings"
import { MachineEgress } from "@ren/core/machine-egress"
import { MachineNetwork } from "@ren/core/machine-network"
import { Bundles } from "@ren/core/bundles"
import { BrainClient } from "@ren/core/brain-client"
import { BrainHost } from "@ren/core/brain-host"
import { SpaceBrain } from "@ren/core/space-brain"
import { SpaceShutdown } from "@ren/core/space-shutdown"
import { Brains } from "@ren/core/brains"
import { ChannelNotice } from "@ren/core/channel-notice"
import { GitHubApp } from "@ren/core/github-app"
import { SlackTaskCard } from "@ren/core/slack-task-card"
import { TaskCard } from "@ren/core/task-card"
import { TaskFiles } from "@ren/core/task/files"
import { GitHubAccounts } from "@ren/core/github-accounts"
import { GitHubLinks } from "@ren/core/github-links"
import { PersonCredentials } from "@ren/core/person-credentials"
import { ChannelProvider } from "@ren/core/channel-provider"
import { ChannelSecrets } from "@ren/core/channel-secrets"
import { ChannelIdentity } from "@ren/core/channel-identity"
import { ChannelRoute } from "@ren/core/channel-route"
import { Drives } from "@ren/core/drives"
import { Intake } from "@ren/core/intake"
import { AccountDeletion } from "@ren/core/account-deletion"
import { Billing } from "@ren/core/billing"
import { BillingEnrollment } from "@ren/core/billing-enrollment"
import { DurableRunner } from "@ren/core/durable-runner"
import { Cloudflare } from "@ren/core/machine-provider/cloudflare"
import { Docker } from "@ren/core/machine-provider/docker"
import { Hands } from "@ren/core/hands"
import { ArtifactWorkerd } from "@ren/core/artifact-provider/workerd"
import { Mailer } from "@ren/core/mailer"
import { Models } from "@ren/core/models"
import { Onboarding } from "@ren/core/onboarding"
import { RenInference } from "@ren/core/ren-inference"
import { RenInferenceRemoval } from "@ren/core/ren-inference-removal"
import { ObjectStorage } from "@ren/core/object-storage"
import { SessionMoves } from "@ren/core/session-moves"
import { SpaceCompute } from "@ren/core/space-compute"
import { Settings } from "@ren/core/settings"
import { SignupGuard } from "@ren/core/signup-guard"
import { SignupNotice } from "@ren/core/signup-notice"
import { TranscriptCodec } from "@ren/core/transcript-codec"
import { Testing } from "@ren/db/testing"
import { OpenCodeTranscript } from "@ren/opencode-transcript/transcript"
import { BrainToken } from "@ren/brain-api/brain-token"
import type { Auth } from "@ren/schema/auth"
import type { Brain } from "@ren/schema/brain"
import { Signature } from "@ren/schema/signature"
import { Clock, type Config, ConfigProvider, Effect, Layer, Logger, Schema } from "effect"
import { ClusterWorkflowEngine, SingleRunner } from "effect/cluster"
import { Digest } from "effect/crypto"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { PersistedQueue } from "effect/persistence"
import { Routes } from "../../src/routes.js"
import { Signer } from "@ren/core/signer"
import { SlackApp } from "@ren/core/slack-app"
import { EgressControl } from "@ren/core/egress-control"
import { Access } from "@ren/core/access"
import { Credentials } from "@ren/core/credentials"
import { Envelope } from "@ren/core/envelope"
import { TestDrives } from "@ren/core/testing"
import { CredentialEnv } from "@ren/core/credential-env"
import { OAuth } from "@ren/core/oauth"
import { OAuthFetch } from "@ren/core/oauth-fetch"
import { AppProfiles } from "@ren/core/app/profiles"
import { ProviderConnect } from "@ren/core/mcp-provider/connect"

export const origin = "http://localhost:5173"

export const brainKey = await Effect.runPromise(Signature.generate("test"))

const brainKeys = JSON.stringify([
  { id: brainKey.privateKey.id, key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(brainKey.privateKey.key) },
])

export const sign = (claims: Parameters<typeof BrainToken.sign>[1], key = brainKey.privateKey) =>
  BrainToken.sign(key, claims)

export const brainToken = Effect.fnUntraced(function* (
  brainId: Brain.ID,
  organizationId: Auth.OrganizationID,
  fields: { readonly gen?: number; readonly exp?: number } = {},
) {
  const now = Math.floor((yield* Clock.currentTimeMillis) / 1000)
  return yield* sign({
    scope: "host",
    brain: brainId,
    gen: fields.gen ?? 1,
    org: organizationId,
    iat: now,
    exp: fields.exp ?? now + 600,
  })
})

const envelopeKeys = JSON.stringify([
  { id: "local:test", key: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url") },
])

export const config = {
  BETTER_AUTH_SECRET: "test-secret-at-least-32-characters-long",
  BETTER_AUTH_URL: "http://localhost:4000",
  TRUSTED_ORIGINS: origin,
  GOOGLE_CLIENT_ID: "google-client-id",
  GOOGLE_CLIENT_SECRET: "google-client-secret",
  APP_URL: `${origin}/app`,
  ORGANIZATION_LIMIT: "10",
}

export const environment = (baseURL = config.BETTER_AUTH_URL, overrides?: Readonly<Record<string, string>>) =>
  ConfigProvider.layerAdd(
    ConfigProvider.fromUnknown({
      ...config,
      BETTER_AUTH_URL: baseURL,
      SKIP_EMAIL_VERIFICATION: "true",
      SIGNUP_MX_CHECK: "false",
      CELL_URL: "http://127.0.0.1:9",
      BRAIN_KEYS: brainKeys,
      ENVIRONMENT_KEYS: brainKeys,
      ENVELOPE_KEYS: envelopeKeys,
      ...TestDrives.config,
      ...overrides,
    }),
    { asPrimary: true },
  )

export const servicesWith = (models: Layer.Layer<Models.Service>) =>
  Layer.mergeAll(
    DurableRunner.layerMemory,
    SpaceBrain.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Brains.layer,
          SpaceShutdown.layer,
          SessionMoves.layer.pipe(Layer.provide([SpaceCompute.layer, ObjectStorage.layer])),
        ),
      ),
      Layer.provideMerge(BrainHost.layerCloudflare.pipe(Layer.provide(MachineEgress.layerNone))),
      Layer.provideMerge(
        ClusterWorkflowEngine.layer.pipe(
          Layer.provideMerge(
            SingleRunner.layer({ shardingConfig: { shardsPerGroup: 1, entityTerminationTimeout: "100 millis" } }),
          ),
          Layer.provide(Digest.layerWebCrypto),
        ),
      ),
      Layer.provide(CredentialEnv.layerNone),
    ),
    ChannelRoute.layer.pipe(
      Layer.provide(ChannelIdentity.layer),
      Layer.provideMerge(ChannelProvider.layer(Effect.succeed([]))),
    ),
    Intake.receivers(Effect.succeed([])),
    Intake.workers(Effect.succeed([])),
    PersistedQueue.layer.pipe(Layer.provide(PersistedQueue.layerStoreSql())),
    ChannelNotice.layerLog,
    TaskCard.layerNone,
    TaskFiles.layerNone,
    SlackTaskCard.layerNone,
    AccountDeletion.layer.pipe(Layer.provideMerge(Mailer.layer)),
    SignupGuard.layer,
    SignupNotice.layer,
    TranscriptCodec.layer({ opencode: { messages: OpenCodeTranscript.messages } }),
    OAuth.layer,
    RenInferenceRemoval.layer.pipe(Layer.provide(DurableRunner.layerMemory)),
    BillingEnrollment.layer.pipe(Layer.provide(DurableRunner.layerMemory), Layer.provideMerge(Billing.layerNone)),
  ).pipe(
    Layer.provideMerge(ProviderConnect.layer),
    Layer.provideMerge(Onboarding.layer),
    Layer.provideMerge(Billing.layerNone),
    Layer.provideMerge(AppProfiles.layer),
    Layer.provideMerge([BrainClient.layer, Settings.layer]),
    Layer.provideMerge([
      models,
      ProviderSettings.layer.pipe(
        Layer.provideMerge(ModelLists.layer.pipe(Layer.provide(Billing.layerNone))),
        Layer.provideMerge(InferenceBackend.layer([])),
        Layer.provide(Access.layer),
      ),
      Hands.layer.pipe(
        Layer.provide([MachineEgress.layerNone, MachineNetwork.layerNone, Bundles.layer, DurableRunner.layerMemory]),
      ),
    ]),
    Layer.provideMerge(RenInference.layerConfig),
    Layer.provideMerge(SlackApp.layer),
    Layer.provideMerge(GitHubLinks.layer),
    Layer.provideMerge(GitHubAccounts.layer),
    Layer.provideMerge(
      Layer.mergeAll(Credentials.layer, PersonCredentials.layer, ChannelSecrets.layer, GitHubApp.layer),
    ),
    Layer.provideMerge(Drives.layer),
    Layer.provideMerge(Layer.mergeAll(Envelope.layerLocal, Access.layer, OAuthFetch.layerUnchecked)),
    Layer.provideMerge(EgressControl.layerNone),
    Layer.provideMerge(
      Machines.layer<Config.ConfigError, Effect.Services<typeof Cloudflare.provider | typeof Docker.provider>>([
        Cloudflare.provider,
        Docker.provider,
      ]).pipe(
        Layer.provide(
          BrainClient.layer.pipe(Layer.provideMerge(FetchHttpClient.layer), Layer.provide(Signer.layerLocal)),
        ),
      ),
    ),
    Layer.provideMerge(Signer.layerLocal),
    Layer.provideMerge(ArtifactWorkerd.layer.pipe(Layer.provide(FetchHttpClient.layer))),
    Layer.provide(BunServices.layer),
  )

export const services = servicesWith(Models.layerNone)

export const makeApp = (
  routes: Layer.Layer<
    Layer.Success<typeof Routes.layer>,
    Layer.Error<typeof Routes.layer>,
    Layer.Services<typeof Routes.layer> | Layer.Success<typeof services>
  > = Routes.layer,
  options?: {
    readonly baseURL?: string
    readonly config?: Readonly<Record<string, string>>
    readonly logs?: Array<string>
    readonly database?: typeof Testing.layer
    readonly observability?: Layer.Layer<never>
  },
) =>
  HttpRouter.toWebHandler(
    routes.pipe(
      Layer.provide(options?.observability ?? Layer.empty),
      Layer.provide(services),
      Layer.provide(options?.database ?? Testing.layer),
      Layer.provide([FetchHttpClient.layer, BunServices.layer]),
      Layer.provide(BunHttpServer.layerHttpServices),
      Layer.provideMerge(
        options?.logs
          ? Logger.layer([Logger.make((log) => options.logs?.push(Logger.formatJson.log(log)))])
          : Layer.empty,
      ),
      Layer.provide(environment(options?.baseURL, options?.config)),
    ),
    { disableLogger: !options?.logs },
  )

export const authRequest = (path: string, body: unknown, cookie = "", baseURL = "http://localhost:4000") =>
  new Request(`${baseURL}/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: baseURL, cookie },
    body: JSON.stringify(body),
  })

export const signUp = (
  app: { readonly handler: (request: Request) => Promise<Response> },
  email: string,
  name = "Ada",
  baseURL?: string,
) => app.handler(authRequest("/sign-up/email", { email, password: "correct horse battery staple", name }, "", baseURL))

export const call = (
  app: { readonly handler: (request: Request) => Promise<Response> },
  cookie: string,
  method: string,
  path: string,
  body?: unknown,
) =>
  app.handler(
    new Request(`http://localhost:4000${path}`, {
      method,
      headers: { cookie, "content-type": "application/json" },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
  )

export const sessionCookie = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ")
