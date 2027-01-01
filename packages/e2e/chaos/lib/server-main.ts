import { BunHttpServer, BunRuntime, BunServices } from "@effect/platform-bun"
import { Cloudflare } from "@ren/core/machine-provider/cloudflare"
import { Machines } from "@ren/core/machines"
import { MachineEgress } from "@ren/core/machine-egress"
import { MachineNetwork } from "@ren/core/machine-network"
import { Bundles } from "@ren/core/bundles"
import { BrainClient } from "@ren/core/brain-client"
import { BrainHost } from "@ren/core/brain-host"
import { Brains } from "@ren/core/brains"
import { BrainPush } from "@ren/core/brain-push"
import { SpaceBrain } from "@ren/core/space-brain"
import { SpaceShutdown } from "@ren/core/space-shutdown"
import { ChannelNotice } from "@ren/core/channel-notice"
import { ChannelProvider } from "@ren/core/channel-provider"
import { Intake } from "@ren/core/intake"
import { ChannelSecrets } from "@ren/core/channel-secrets"
import { ChannelIdentity } from "@ren/core/channel-identity"
import { ChannelRoute } from "@ren/core/channel-route"
import { Drives } from "@ren/core/drives"
import { Integrations } from "@ren/core/integrations"
import { Billing } from "@ren/core/billing"
import { AccountDeletion } from "@ren/core/account-deletion"
import { BillingEnrollment } from "@ren/core/billing-enrollment"
import { DurableRunner } from "@ren/core/durable-runner"
import { Hands } from "@ren/core/hands"
import { ArtifactWorkerd } from "@ren/core/artifact-provider/workerd"
import { Mailer } from "@ren/core/mailer"
import { InferenceBackend } from "@ren/core/inference-backend"
import { ModelLists } from "@ren/core/model-lists"
import { ProviderSettings } from "@ren/core/provider-settings"
import { RenInference } from "@ren/core/ren-inference"
import { RenInferenceRemoval } from "@ren/core/ren-inference-removal"
import { ObjectStorage } from "@ren/core/object-storage"
import { SessionMoves } from "@ren/core/session-moves"
import { SpaceCompute } from "@ren/core/space-compute"
import { Settings } from "@ren/core/settings"
import { SignupGuard } from "@ren/core/signup-guard"
import { SignupNotice } from "@ren/core/signup-notice"
import { TranscriptCodec } from "@ren/core/transcript-codec"
import { AuthDatabase } from "@ren/db/auth-database"
import { Database } from "@ren/db/database"
import { Postgres } from "@ren/db/postgres"
import { OpenCodeTranscript } from "@ren/opencode-transcript/transcript"
import { Routes } from "@ren/server/routes"
import { Config, Effect, Layer } from "effect"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { PersistedQueue } from "effect/persistence"
import { ChaosHands } from "./provider/hands.js"
import { ChaosModels } from "./provider/models.js"
import { Signer } from "@ren/core/signer"
import { EgressControl } from "@ren/core/egress-control"
import { GitHubAccounts } from "@ren/core/github-accounts"
import { GitHubLinks } from "@ren/core/github-links"
import { GitHubApp } from "@ren/core/github-app"
import { SlackTaskCard } from "@ren/core/slack-task-card"
import { TaskCard } from "@ren/core/task-card"
import { TaskFiles } from "@ren/core/task/files"
import { SlackApp } from "@ren/core/slack-app"
import { PersonCredentials } from "@ren/core/person-credentials"
import { CredentialEnv } from "@ren/core/credential-env"
import { Access } from "@ren/core/access"
import { CredentialCallers } from "@ren/core/credential-callers"
import { CredentialSource } from "@ren/core/credential-source"
import { Credentials } from "@ren/core/credentials"
import { Egress } from "@ren/core/egress"
import { Envelope } from "@ren/core/envelope"
import { CredentialRefresh } from "@ren/core/credential-refresh"
import { AppProfiles } from "@ren/core/app/profiles"
import { ProviderConnect } from "@ren/core/mcp-provider/connect"
import { OAuth } from "@ren/core/oauth"
import { OAuthFetch } from "@ren/core/oauth-fetch"
import { Onboarding } from "@ren/core/onboarding"

const credentials = Layer.mergeAll(Egress.layer, OAuth.layer).pipe(
  Layer.provideMerge(ProviderConnect.layer),
  Layer.provideMerge(CredentialRefresh.layer.pipe(Layer.provide(OAuth.layerRefresher))),
  Layer.provideMerge(CredentialSource.layer),
  Layer.provideMerge(
    Layer.mergeAll(CredentialSource.layerStatic, CredentialSource.layerMinted, CredentialSource.layerProvider),
  ),
  Layer.provideMerge(Drives.layer),
  Layer.provideMerge(AppProfiles.layer),
  Layer.provideMerge(
    Layer.mergeAll(Credentials.layer, CredentialCallers.layer, PersonCredentials.layer, ChannelSecrets.layer),
  ),
  Layer.provideMerge(GitHubLinks.layer),
  Layer.provideMerge(GitHubAccounts.layerNone),
  Layer.provideMerge(Layer.mergeAll(Envelope.layerLocal, Access.layer, OAuthFetch.layerPublic)),
)

const routed = HttpRouter.serve(Routes.layer).pipe(
  Layer.provide([
    SpaceBrain.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Brains.layer,
          BrainPush.layer,
          SpaceShutdown.layer,
          SessionMoves.layer.pipe(Layer.provide([SpaceCompute.layer, ObjectStorage.layer])),
        ),
      ),
      Layer.provideMerge(BrainHost.layerCloudflare.pipe(Layer.provide(MachineEgress.layerNone))),
      Layer.provide(DurableRunner.layerEffect),
      Layer.provide(CredentialEnv.layerNone),
      Layer.provide(Billing.layerNone),
    ),
    RenInferenceRemoval.layer,
    BillingEnrollment.layer.pipe(Layer.provideMerge(Billing.layerNone)),
    ChannelRoute.layer.pipe(
      Layer.provide(ChannelIdentity.layer),
      Layer.provideMerge(ChannelProvider.layer(Effect.succeed([]))),
    ),
    Intake.receivers(Effect.succeed([])),
    Intake.workers(Effect.succeed([])),
    ChannelNotice.layerLog,
    TaskCard.layerNone,
    TaskFiles.layer,
    SlackTaskCard.layerNone,
    AccountDeletion.layer.pipe(Layer.provideMerge(Mailer.layer)),
    SignupGuard.layer,
    SignupNotice.layer,
    TranscriptCodec.layer({ opencode: { messages: OpenCodeTranscript.messages } }),
  ]),
  Layer.provideMerge(credentials),
  Layer.provideMerge(Onboarding.layer),
  Layer.provideMerge(DurableRunner.layerEffect),
  Layer.provideMerge(PersistedQueue.layer.pipe(Layer.provide(PersistedQueue.layerStoreSql()))),
  Layer.provide([BrainClient.layer, Settings.layer]),
)

const server = routed.pipe(
  Layer.provide([
    ChaosModels.layer,
    ProviderSettings.layer.pipe(
      Layer.provideMerge(ModelLists.layer.pipe(Layer.provide(Billing.layerNone))),
      Layer.provideMerge(InferenceBackend.layer([])),
      Layer.provideMerge(RenInference.layerConfig.pipe(Layer.provide(Signer.layerLocal))),
      Layer.provide(Access.layer),
    ),
    Hands.layer.pipe(
      Layer.provide([MachineEgress.layerNone, MachineNetwork.layerNone, Bundles.layer, DurableRunner.layerMemory]),
      Layer.provide([Signer.layerLocal, FetchHttpClient.layer]),
    ),
    Integrations.layer.pipe(Layer.provide(Signer.layerLocal)),
  ]),
  Layer.provide(Layer.mergeAll(EgressControl.layerNone, Signer.layerLocal, GitHubApp.layerNone, SlackApp.layerNone)),
  Layer.provide([
    Machines.layer([...ChaosHands.providers, Cloudflare.provider]).pipe(
      Layer.provide(BrainClient.layer.pipe(Layer.provide(Signer.layerLocal))),
    ),
    ArtifactWorkerd.layer,
  ]),
  Layer.provide([AuthDatabase.layer, Database.layer]),
  Layer.provide([FetchHttpClient.layer, BunServices.layer, Postgres.layer]),
  Layer.provide(
    BunHttpServer.layerConfig({
      port: Config.Port("PORT").pipe(Config.withDefault(4000)),
      idleTimeout: Config.succeed(10),
    }),
  ),
)

Layer.launch(server).pipe(BunRuntime.runMain)
