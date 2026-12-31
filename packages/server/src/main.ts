import { BunHttpServer, BunRuntime, BunServices } from "@effect/platform-bun"
import { Machines } from "@ren/core/machines"
import { Access } from "@ren/core/access"
import { ArtifactWorkerd } from "@ren/core/artifact-provider/workerd"
import { ArtifactCloudflare } from "@ren/core/artifact-provider/cloudflare"
import { CredentialCallers } from "@ren/core/credential-callers"
import { CredentialRefresh } from "@ren/core/credential-refresh"
import { CredentialSource } from "@ren/core/credential-source"
import { CredentialEnv } from "@ren/core/credential-env"
import { Credentials } from "@ren/core/credentials"
import { Egress } from "@ren/core/egress"
import { OAuth } from "@ren/core/oauth"
import { OAuthFetch } from "@ren/core/oauth-fetch"
import { McpProvider } from "@ren/core/mcp-provider"
import { ProviderConnect } from "@ren/core/mcp-provider/connect"
import { AppProfiles } from "@ren/core/app/profiles"
import { Envelope } from "@ren/core/envelope"
import { BrainClient } from "@ren/core/brain-client"
import { BrainHost } from "@ren/core/brain-host"
import { BrainPush } from "@ren/core/brain-push"
import { BrainLifecycle } from "@ren/core/brain-lifecycle"
import { Bundles } from "@ren/core/bundles"
import { ProviderCheck } from "@ren/core/provider-check"
import { Brains } from "@ren/core/brains"
import { SpaceBrain } from "@ren/core/space-brain"
import { SpaceShutdown } from "@ren/core/space-shutdown"
import { StandardHand } from "@ren/core/standard-hand"
import { ChannelNotice } from "@ren/core/channel-notice"
import { ChannelSecrets } from "@ren/core/channel-secrets"
import { ChannelProvider } from "@ren/core/channel-provider"
import { GitHub } from "@ren/core/channel-provider/github"
import { Slack } from "@ren/core/channel-provider/slack"
import { GitHubAccounts } from "@ren/core/github-accounts"
import { GitHubLinks } from "@ren/core/github-links"
import { GitHubApp } from "@ren/core/github-app"
import { GitHubTaskCard } from "@ren/core/github-task-card"
import { PersonCredentials } from "@ren/core/person-credentials"
import { ChannelIdentity } from "@ren/core/channel-identity"
import { ChannelRoute } from "@ren/core/channel-route"
import { Drives } from "@ren/core/drives"
import { Integrations } from "@ren/core/integrations"
import { Deployment } from "@ren/core/deployment"
import { AccountDeletion } from "@ren/core/account-deletion"
import { Billing } from "@ren/core/billing"
import { BillingEnrollment } from "@ren/core/billing-enrollment"
import { DeviceWaits } from "@ren/core/device-waits"
import { DurableRunner } from "@ren/core/durable-runner"
import { Cloudflare } from "@ren/core/machine-provider/cloudflare"
import { Docker } from "@ren/core/machine-provider/docker"
import { SelfHostDocker } from "@ren/core/machine-provider/self-host-docker"
import { Hands } from "@ren/core/hands"
import { Mailer } from "@ren/core/mailer"
import { ModelLists } from "@ren/core/model-lists"
import { InferenceBackend } from "@ren/core/inference-backend"
import { RenInferenceBackend } from "@ren/core/inference-backend/ren"
import { SelfHostLiteLLM } from "@ren/core/inference-backend/self-host-litellm"
import { Models } from "@ren/core/models"
import { Onboarding } from "@ren/core/onboarding"
import { OnboardingRewards } from "@ren/core/onboarding-rewards"
import { ProviderSettings } from "@ren/core/provider-settings"
import { RenInference } from "@ren/core/ren-inference"
import { RenInferenceRemoval } from "@ren/core/ren-inference-removal"
import { Retention } from "@ren/core/retention"
import { MachineEgress } from "@ren/core/machine-egress"
import { Boat } from "@ren/core/machine-provider/boat"
import { E2BSandbox } from "@ren/core/machine-provider/e2b"
import { MachineUsage } from "@ren/core/machine-usage"
import { WorkMoves } from "@ren/core/work-moves"
import { Usage } from "@ren/core/usage"
import { Local } from "@ren/core/machine-provider/local"
import { SessionMoves } from "@ren/core/session-moves"
import { ObjectStorage } from "@ren/core/object-storage"
import { SpaceCompute } from "@ren/core/space-compute"
import { Settings } from "@ren/core/settings"
import { SignupGuard } from "@ren/core/signup-guard"
import { SignupNotice } from "@ren/core/signup-notice"
import { TranscriptCodec } from "@ren/core/transcript-codec"
import { AuthDatabase } from "@ren/db/auth-database"
import { Database } from "@ren/db/database"
import { Postgres } from "@ren/db/postgres"
import { OpenCodeTranscript } from "@ren/opencode-transcript/transcript"
import { RelayServer } from "@ren/relay/server"
import { Observability } from "@ren/schema/observability"
import { PostHog } from "@ren/telemetry/posthog"
import { Telemetry } from "@ren/telemetry/telemetry"
import { Config, Effect, Layer, Option, References, type Scope } from "effect"
import { FetchHttpClient, type HttpClient, HttpRouter } from "effect/http"
import type { ChildProcessSpawner } from "effect/process"
import { PersistedQueue } from "effect/persistence"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { DeviceRelayRoutes } from "./device-relay-routes.js"
import { EgressRoutes } from "./egress.js"
import { IntakeOrigins } from "./intake-origins.js"
import { MachineProviders } from "./machine-providers.js"
import { Routes } from "./routes.js"
import { Signer } from "@ren/core/signer"
import { SlackApp } from "@ren/core/slack-app"
import { SlackTaskCard } from "@ren/core/slack-task-card"
import { TaskCard } from "@ren/core/task-card"
import { TaskFiles } from "@ren/core/task/files"
import { EgressControl } from "@ren/core/egress-control"
import { MachineNetwork } from "@ren/core/machine-network"
import { AppResolve } from "@ren/core/app/resolve"

// oxlint-disable-next-line ren/no-comments -- Every stored credential is sealed with ENVELOPE_KEYS; without a key the server would start and then refuse each credential save, so it does not start.
const envelope = Layer.unwrap(Effect.as(Config.Redacted("ENVELOPE_KEYS"), Envelope.layerLocal))

// oxlint-disable-next-line ren/no-comments -- One proxy login per machine for brains and remote hands. An E2B brain without the egress would fetch the real model key, and in e2b-space the agent's code runs in the same sandbox, so the server does not start without EGRESS_PROXY_ADDRESS.
const machineEgress = Layer.unwrap(
  Effect.map(MachineProviders.selected, (providers) =>
    providers.includes("e2b") ? MachineEgress.layer : MachineEgress.layerConfig,
  ),
).pipe(Layer.provide(CredentialCallers.layer), Layer.provide(envelope))

const machineNetwork = MachineNetwork.layer.pipe(Layer.provide([AppResolve.layer, Bundles.layer]))

// oxlint-disable-next-line ren/no-comments -- Remote hands need what brains need: the egress, Ren's code and the host list of their template.
const hands = Hands.layer.pipe(Layer.provide([machineEgress, Bundles.layer, machineNetwork]))

// oxlint-disable-next-line ren/no-comments -- Every machine provider of the deployment. The first one that can run a brain is the default for new brains.
const machineProviders = Layer.unwrap<
  Machines.Registry,
  Config.ConfigError,
  HttpClient.HttpClient | ChildProcessSpawner.ChildProcessSpawner | Database.Service,
  Config.ConfigError,
  never
>(
  Effect.gen(function* () {
    yield* MachineProviders.warnOfOld
    const root = yield* Config.String("LOCAL_BRAIN_ROOT").pipe(Config.withDefault(join(tmpdir(), "ren-brains")))
    const entry = yield* Config.String("LOCAL_BRAIN_ENTRY").pipe(
      Config.withDefault(join(import.meta.dir, "../../brain/src/process/main.ts")),
    )
    const executor = yield* Config.String("LOCAL_EXECUTOR_ENTRY").pipe(
      Config.withDefault(join(import.meta.dir, "../../executor/src/main.ts")),
    )
    const known = {
      cloudflare: Cloudflare.provider.pipe(Effect.provide(BrainClient.layer.pipe(Layer.provide(Signer.layerLocal)))),
      local: Effect.flatMap(Config.option(Config.Int("LOCAL_BRAIN_OWNER")), (owner) =>
        Local.provider({
          entry,
          executor,
          root,
          ...Option.match(owner, { onNone: () => ({}), onSome: (pid) => ({ owner: pid }) }),
        }),
      ),
      docker: Docker.provider,
      e2b: E2BSandbox.provider,
      boat: Boat.provider,
      "self-host-docker": SelfHostDocker.provider,
    }
    return Machines.layer<
      Config.ConfigError,
      HttpClient.HttpClient | ChildProcessSpawner.ChildProcessSpawner | Database.Service | Scope.Scope
    >((yield* MachineProviders.selected).map((id) => known[id]))
  }),
)

const lifecycle = BrainLifecycle.layer.pipe(
  Layer.provide(machineEgress),
  Layer.provide(Bundles.layer),
  Layer.provide(machineNetwork),
)

const sessionMoves = SessionMoves.layer.pipe(Layer.provide([SpaceCompute.layer, ObjectStorage.layer]))

const host = Layer.unwrap(
  Effect.map(Effect.andThen(ProviderCheck.run.pipe(Effect.orDie), MachineProviders.selected), (providers) => {
    if (!providers.includes("cloudflare")) return BrainHost.layerManaged.pipe(Layer.provide(lifecycle))
    return MachineProviders.makesBrains(providers)
      ? BrainHost.layerEach.pipe(Layer.provide([lifecycle, machineEgress]))
      : BrainHost.layerCloudflare.pipe(Layer.provide(machineEgress))
  }),
).pipe(Layer.merge(MachineUsage.layer.pipe(Layer.provide(Usage.layer))))

const artifactProvider = Layer.unwrap(
  Effect.map(
    Config.Literals(["workerd", "cloudflare"], "ARTIFACT_PROVIDER").pipe(Config.withDefault("workerd")),
    (provider) => (provider === "cloudflare" ? ArtifactCloudflare.layer : ArtifactWorkerd.layer),
  ),
)

const models = Layer.unwrap(
  Effect.map(Effect.all({ ren: RenInferenceBackend.configured, selfHost: SelfHostLiteLLM.configured }), (configured) =>
    Models.layer.pipe(
      Layer.provideMerge(ProviderSettings.layer),
      Layer.provideMerge(ModelLists.layer),
      Layer.provideMerge(
        InferenceBackend.layer<Config.ConfigError, RenInference.Service | HttpClient.HttpClient>([
          ...(configured.ren ? [RenInferenceBackend.backend] : []),
          ...(configured.selfHost ? [SelfHostLiteLLM.backend] : []),
        ]),
      ),
    ),
  ),
).pipe(
  Layer.provide(Billing.layerConfig),
  Layer.provide(FetchHttpClient.layer),
  Layer.provideMerge(RenInference.layerConfig),
  Layer.provide(Access.layer),
)

const credentials = Layer.mergeAll(Egress.layer, OAuth.layer).pipe(
  Layer.provideMerge(ProviderConnect.layer),
  Layer.provideMerge(
    CredentialRefresh.layer.pipe(Layer.provide(ProviderConnect.layerRefresher), Layer.provide(OAuth.layerRefresher)),
  ),
  Layer.provideMerge(AppProfiles.layer),
  Layer.provideMerge(CredentialSource.layer),
  Layer.provideMerge(
    Layer.mergeAll(CredentialSource.layerStatic, CredentialSource.layerMinted, CredentialSource.layerProvider),
  ),
  Layer.provideMerge(Drives.layer),
  Layer.provideMerge(GitHubLinks.layer),
  Layer.provideMerge(GitHubAccounts.layer),
  Layer.provideMerge(Layer.mergeAll(Credentials.layer, CredentialCallers.layer, PersonCredentials.layer)),
  Layer.provideMerge(SlackApp.layer.pipe(Layer.provideMerge(ChannelSecrets.layer))),
  Layer.provideMerge(McpProvider.layerCleanup),
  Layer.provideMerge(McpProvider.layer([McpProvider.composio])),
  Layer.provideMerge(Layer.mergeAll(envelope, Access.layer, OAuthFetch.layerPublic)),
)

const observability = Layer.mergeAll(
  Layer.unwrap(Effect.map(Deployment.telemetry, Telemetry.layer)).pipe(Layer.provide(FetchHttpClient.layer)),
  Layer.effect(Deployment.MachineTelemetry, PostHog.variables),
  Layer.unwrap(
    Effect.map(Config.LogLevel("LOG_LEVEL").pipe(Config.withDefault("Info")), (level) =>
      Layer.succeed(References.MinimumLogLevel, level),
    ),
  ),
  Layer.unwrap(Effect.map(Config.LogLevel("TRACE_LEVEL").pipe(Config.withDefault("Info")), Observability.layer)),
)

const queue = Layer.merge(
  PersistedQueue.layer,
  PersistedQueue.layerCleanup({ timeToLive: "1 day", failedTimeToLive: "30 days" }),
).pipe(Layer.provide(PersistedQueue.layerStoreSql()))

const servers = DeviceRelayRoutes.reconnectBeforeStop.pipe(
  Layer.provideMerge(Layer.mergeAll(HttpRouter.serve(Routes.layer), EgressRoutes.serve)),
  Layer.provide(RelayServer.withoutHttpSpans),
)

servers.pipe(
  Layer.provide(IntakeOrigins.layer),
  Layer.provide([
    Layer.mergeAll(
      SpaceBrain.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Brains.layer,
            BrainPush.layer,
            SpaceShutdown.layer,
            StandardHand.layer,
            DeviceWaits.layer,
            sessionMoves,
            WorkMoves.layer,
          ),
        ),
        Layer.provideMerge(host),
        Layer.provideMerge(hands),
        Layer.provide(CredentialEnv.layer),
      ),
      Retention.layer,
      RenInferenceRemoval.layer,
      BillingEnrollment.layer,
    ),
    Layer.mergeAll(
      Layer.mergeAll(ChannelNotice.layer, TaskCard.layer, TaskFiles.layer).pipe(
        Layer.provideMerge(Layer.mergeAll(GitHubTaskCard.layer, SlackTaskCard.layer)),
      ),
      ChannelRoute.layer.pipe(Layer.provide(ChannelIdentity.layer)),
    ).pipe(Layer.provideMerge(ChannelProvider.layer(Effect.all([GitHub.provider, Slack.provider])))),
    AccountDeletion.layer.pipe(Layer.provideMerge(Mailer.layer)),
    SignupGuard.layer,
    SignupNotice.layer,
    TranscriptCodec.layer({ opencode: { messages: OpenCodeTranscript.messages } }),
  ]),
  Layer.provideMerge(credentials),
  Layer.provideMerge(Onboarding.layer.pipe(Layer.provide(OnboardingRewards.layer))),
  Layer.provideMerge(Billing.layerConfig),
  Layer.provideMerge(DurableRunner.layerEffect),
  Layer.provideMerge(queue),
  Layer.provide([BrainClient.layer, Settings.layer]),
  Layer.provide([models, GitHubApp.layer, Integrations.layer]),
  Layer.provide(Layer.mergeAll(EgressControl.layerConfig, Signer.layerLocal)),
  Layer.provideMerge(machineProviders),
  Layer.provide(artifactProvider),
  Layer.provide([AuthDatabase.layer, Database.layer]),
  Layer.provide(PostHog.layer),
  Layer.provide([FetchHttpClient.layer, BunServices.layer, Postgres.layer]),
  Layer.provide(
    BunHttpServer.layerConfig({
      port: Config.Port("PORT").pipe(Config.withDefault(4000)),
      idleTimeout: Config.succeed(10),
      websocket: Config.succeed(RelayServer.websocket),
    }),
  ),
  Layer.provide(observability),
  Layer.launch,
  BunRuntime.runMain,
)
