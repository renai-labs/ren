export * as Routes from "./routes.js"

import { RenApi } from "@ren/brain-api/ren-api"
import { SyncApi } from "@ren/brain-api/sync-api"
import { Sync } from "@ren/schema/sync"
import { DeviceApi } from "@ren/hand-api/device-api"
import { Access } from "@ren/core/access"
import { Artifacts } from "@ren/core/artifacts"
import { Agent } from "@ren/core/agent"
import { App } from "@ren/core/app"
import { AppRegistry } from "@ren/core/app/registry"
import { McpInspect } from "@ren/core/mcp-inspect"
import { AgentMoves } from "@ren/core/agent-moves"
import { AgentMembership } from "@ren/core/agent/membership"
import { Billing } from "@ren/core/billing"
import { Limits } from "@ren/core/limits"
import { Brains } from "@ren/core/brains"
import { BrainRegistry } from "@ren/core/brain-registry"
import { Checkpoints } from "@ren/core/checkpoints"
import { ChannelInstalls } from "@ren/core/channel-installs"
import { ChannelMappings } from "@ren/core/channel-mappings"
import { SlackBot } from "@ren/core/slack-bot"
import { SlackTaskActions } from "@ren/core/slack-task-actions"
import { ChannelTurns } from "@ren/core/channel-turns"
import { ChannelEventRun } from "@ren/core/channel-event-run"
import { Intake } from "@ren/core/intake"
import { IntakeThreads } from "@ren/core/intake-threads"
import { MachineTemplates } from "@ren/core/machine-templates"
import { Device } from "@ren/core/device"
import { DeviceRelay } from "@ren/core/device-relay"
import { DeviceLine } from "@ren/core/device/line"
import { DeviceWaiting } from "@ren/core/device/waiting"
import { DeviceDrive } from "@ren/core/device/drive"
import { DevicePairing } from "@ren/core/device/pairing"
import { DeviceProgram } from "@ren/core/device/program"
import { Feedback } from "@ren/core/feedback"
import { Health } from "@ren/core/health"
import { InfraSpecs } from "@ren/core/infra-specs"
import { TemplateCatalog } from "@ren/core/template-catalog"
import { TemplateInstaller } from "@ren/core/template-installer"
import { TemplateCatalogHandler, TemplateInstallHandler } from "./handlers/api/templates.js"
import { Favicon } from "@ren/core/favicon"
import { Icons } from "@ren/core/icons"
import { Insights } from "@ren/core/insights"
import { Invitation } from "@ren/core/invitation"
import { Label } from "@ren/core/label"
import { FileSystem } from "@ren/core/file-system"
import { Memory } from "@ren/core/memory"
import { OrganizationSettings } from "@ren/core/organization-settings"
import { ScheduleTrigger } from "@ren/core/schedule-trigger"
import { Schedules } from "@ren/core/schedules"
import { Webhooks } from "@ren/core/webhooks"
import { Session } from "@ren/core/session"
import { SessionRunner } from "@ren/core/session/runner"
import { SessionSync } from "@ren/core/session-sync"
import { OrganizationInviteLink } from "@ren/core/organization-invite-link"
import { Space } from "@ren/core/space"
import { SpaceJoinRequest } from "@ren/core/space/join-request"
import { SpaceInviteLink } from "@ren/core/space/invite-link"
import { SpaceMember } from "@ren/core/space/member"
import { PullRequest } from "@ren/core/pull-request"
import { ReferenceCheck } from "@ren/core/reference-check"
import { RepositoryHosts } from "@ren/core/repository-hosts"
import { SpaceSettings } from "@ren/core/space/settings"
import { Task } from "@ren/core/task"
import { TaskTurns } from "@ren/core/task-turns"
import { TaskActivity } from "@ren/core/task/activity"
import { TaskComment } from "@ren/core/task/comment"
import { Usage } from "@ren/core/usage"
import { View } from "@ren/core/view"
import { OldApi } from "@ren/protocol/old-api"
import { UsageIngestApi } from "@ren/protocol/usage-ingest"
import { Effect, Layer } from "effect"
import { HttpEffect, HttpMiddleware, HttpPlatform, HttpRouter } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "./api.js"
import { Auth } from "./auth.js"
import { AgentHandler } from "./handlers/api/agent.js"
import { AppHandler, AppSkillsHandler } from "./handlers/api/app.js"
import { AppRegistryHandler, AppToolsHandler } from "./handlers/api/app-registry.js"
import { McpInspectHandler } from "./handlers/api/mcp-inspect.js"
import { AppProfileHandler, AppProfileReachHandler } from "./handlers/api/app-profile.js"
import { AgentMembershipHandler } from "./handlers/api/agent-membership.js"
import { BillingHandler } from "./handlers/api/billing.js"
import { ChatHandler } from "./handlers/api/chat.js"
import { CredentialHandler } from "./handlers/api/credential.js"
import { CredentialConnectHandler } from "./handlers/api/credential-connect.js"
import { OAuthAppHandler } from "./handlers/api/oauth-app.js"
import { ChannelConnectHandler, ChannelInstallHandler, ChannelMappingHandler } from "./handlers/api/channel-install.js"
import { RepositoryHandler } from "./handlers/api/repository.js"
import { SignInHandler } from "./handlers/api/sign-in.js"
import { OAuthSessionHandler } from "./handlers/api/oauth-session.js"
import { ArtifactLinkRoutes } from "./artifact-link-routes.js"
import { FaviconRoutes } from "./favicon-routes.js"
import { IconRoutes } from "./icon-routes.js"
import { OAuthRoutes } from "./oauth-routes.js"
import { ChannelRoutes } from "./channel-routes.js"
import { WebhookRoutes } from "./webhook-routes.js"
import { OAuthApps } from "@ren/core/oauth-apps"
import { CredentialRequirements } from "@ren/core/credential-requirements"
import { FeedbackHandler } from "./handlers/api/feedback.js"
import { HealthHandler } from "./handlers/api/health.js"
import { InfraHandler } from "./handlers/api/infra.js"
import { InsightsHandler } from "./handlers/api/insights.js"
import { InvitationHandler } from "./handlers/api/invitation.js"
import { LabelHandler } from "./handlers/api/label.js"
import { ViewHandler } from "./handlers/api/view.js"
import { GitHubAccountHandler, GitHubMemberHandler } from "./handlers/api/github-account.js"
import { MeHandler } from "./handlers/api/me.js"
import { MemoryHandler } from "./handlers/api/memory.js"
import { DeviceHandler, DevicePairingHandler, DevicePairingStartHandler } from "./handlers/api/device.js"
import { DriveHandler } from "./handlers/api/drive.js"
import { IconHandler } from "./handlers/api/icon.js"
import { FilesHandler } from "./handlers/api/files.js"
import {
  MachineTemplateHandler,
  MachineTemplatePreviewHandler,
  MachineProviderHandler,
  OldNamesHandler,
} from "./handlers/api/machine-template.js"
import { OnboardingHandler } from "./handlers/api/onboarding.js"
import { OrganizationSettingsHandler } from "./handlers/api/organization-settings.js"
import { ProviderHandler } from "./handlers/api/provider.js"
import { LimitsHandler } from "./handlers/api/limits.js"
import { RenInferenceHandler } from "./handlers/api/ren-inference.js"
import { ScheduleHandler, ScheduleRunHandler } from "./handlers/api/schedule.js"
import { WebhookHandler, WebhookRequestHandler } from "./handlers/api/webhook.js"
import { BrainHandsHandler } from "./handlers/ren-api/hand.js"
import { ArtifactHandler } from "./handlers/api/artifact.js"
import { BrainArtifactsHandler } from "./handlers/ren-api/artifacts.js"
import { BrainFilesHandler } from "./handlers/ren-api/files.js"
import { BrainCheckpointsHandler } from "./handlers/ren-api/checkpoints.js"
import { BrainModelsHandler } from "./handlers/ren-api/models.js"
import { BrainPullHandler } from "./handlers/ren-api/pull.js"
import { BrainTokenHandler } from "./handlers/ren-api/token.js"
import { SessionHandler } from "./handlers/api/session.js"
import { OrganizationInviteLinkHandler, OrganizationJoinLinkHandler } from "./handlers/api/organization-invite-link.js"
import { SpaceHandler } from "./handlers/api/space.js"
import { SpaceBrainHandler } from "./handlers/api/space-brain.js"
import { SpaceJoinRequestHandler } from "./handlers/api/space-join-request.js"
import { SpaceMemberHandler } from "./handlers/api/space-member.js"
import { JoinLinkHandler, SpaceInviteLinkHandler } from "./handlers/api/space-invite-link.js"
import { SpaceSettingsHandler } from "./handlers/api/space-settings.js"
import { TaskHandler } from "./handlers/api/task.js"
import { LinkHandler } from "./handlers/api/link.js"
import { TaskActivityHandler } from "./handlers/api/task-activity.js"
import { TaskCommentHandler } from "./handlers/api/task-comment.js"
import { DeviceRelayRoutes } from "./device-relay-routes.js"
import { DeviceKeysHandler, DeviceLinkHandler, DevicePresenceHandler } from "./handlers/device-api.js"
import { SyncHandler } from "./handlers/sync.js"
import { BillingChangedHandler, InferenceHandler, UsageAuthenticationLayer, UsageHandler } from "./handlers/usage.js"
import { ActiveOrganizationLayer } from "./middleware/active-organization.js"
import { AuthenticationLayer } from "./middleware/authentication.js"
import { DeviceAuthenticationLayer } from "./middleware/device-authentication.js"
import { bodyLimit } from "./middleware/body-limit.js"
import { RenMcp } from "./ren-mcp.js"
import { SlackMcp } from "./slack-mcp.js"

// oxlint-disable-next-line react-hooks/rules-of-hooks -- Effect's HttpRouter.use, not a React hook
const AuthRoute = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const auth = yield* Auth.Service
    yield* router.add("*", "/auth/*", HttpEffect.fromWebHandler(auth.handler))
    yield* router.add("GET", "/.well-known/*", HttpEffect.fromWebHandler(auth.handler))
  }),
)

const Cors = HttpRouter.middleware(
  Effect.gen(function* () {
    const auth = yield* Auth.Service
    return HttpMiddleware.cors({
      allowedOrigins: (origin) => auth.trustedOrigins.includes(origin),
      allowedHeaders: [
        "authorization",
        "content-type",
        Auth.consentOrganizationHeader,
        "x-posthog-session-id",
        "x-posthog-window-id",
        "x-posthog-distinct-id",
      ],
      credentials: true,
    })
  }),
  { global: true },
)

const settingsAndAgents = Layer.mergeAll(SpaceSettings.layer, OrganizationSettings.layer, Agent.layer).pipe(
  Layer.provide(ReferenceCheck.layer),
  Layer.provide(RepositoryHosts.layer),
)

const schedules = Schedules.layer.pipe(
  Layer.provide(ScheduleTrigger.layerPostgres),
  Layer.provide(SessionRunner.layer),
  Layer.provide(BrainRegistry.layer),
)

const intake = Layer.mergeAll(
  ChannelEventRun.layer,
  Intake.layerWorker.pipe(
    Layer.provide([IntakeThreads.layer, SessionRunner.layer]),
    Layer.provide(BrainRegistry.layer),
  ),
).pipe(Layer.provideMerge(Intake.layer))

const webhooks = Webhooks.layer.pipe(Layer.provide(intake))

// oxlint-disable-next-line ren/no-comments -- Api only (MCP may stream SSE); gzip only (Bun's brotli blocks the event loop).
const Compression = HttpRouter.middleware(
  Effect.gen(function* () {
    const platform = yield* HttpPlatform.HttpPlatform
    return (httpEffect) =>
      HttpMiddleware.compression({ algorithms: ["gzip"] })(httpEffect).pipe(
        Effect.provideService(HttpPlatform.HttpPlatform, platform),
      )
  }),
).layer

export const layer = Layer.mergeAll(
  Layer.mergeAll(
    HttpApiBuilder.layer(Api, { openapiPath: "/openapi.json" }).pipe(
      Layer.provide([
        HealthHandler,
        MeHandler,
        InvitationHandler,
        SpaceHandler,
        SpaceBrainHandler,
        SpaceMemberHandler,
        SpaceJoinRequestHandler,
        SpaceInviteLinkHandler,
        JoinLinkHandler,
        OrganizationInviteLinkHandler,
        OrganizationJoinLinkHandler,
        MachineTemplateHandler,
        MachineTemplatePreviewHandler,
        MachineProviderHandler,
        DeviceHandler,
        DevicePairingHandler,
        DevicePairingStartHandler,
        SpaceSettingsHandler,
        OrganizationSettingsHandler,
        MemoryHandler,
        DriveHandler,
        IconHandler,
        FilesHandler,
        AgentHandler,
        AppHandler,
        AppSkillsHandler,
        AppProfileHandler,
        AppProfileReachHandler,
        AppRegistryHandler,
        AppToolsHandler,
        McpInspectHandler,
        AgentMembershipHandler,
        SessionHandler,
        ChatHandler,
        TaskHandler,
        TaskActivityHandler,
        LinkHandler,
        TaskCommentHandler,
        LabelHandler,
        ViewHandler,
        ScheduleHandler,
        ScheduleRunHandler,
        WebhookHandler,
        WebhookRequestHandler,
        ArtifactHandler,
        CredentialHandler,
        CredentialConnectHandler,
        OAuthSessionHandler,
        OAuthAppHandler,
        RenInferenceHandler,
        ProviderHandler,
        LimitsHandler,
        BillingHandler,
        OnboardingHandler,
        ChannelInstallHandler,
        ChannelMappingHandler,
        ChannelConnectHandler,
        GitHubAccountHandler,
        GitHubMemberHandler,
        RepositoryHandler,
        SignInHandler,
        InfraHandler,
        TemplateCatalogHandler,
        TemplateInstallHandler,
        InsightsHandler,
        FeedbackHandler,
      ]),
      Layer.provide([ActiveOrganizationLayer, AuthenticationLayer, Compression]),
      Layer.provide([
        Health.layer,
        Invitation.layer,
        Space.layer,
        SpaceMember.layer,
        SpaceJoinRequest.layer,
        SpaceInviteLink.layer,
        OrganizationInviteLink.layer,
        MachineTemplates.layer,
        Device.layer,
        DevicePairing.layer,
        DeviceProgram.layer,
        Memory.layer,
        FileSystem.layer.pipe(Layer.provide(Memory.layer)),
        Icons.layer,
        Insights.layer,
        Limits.layer,
        Feedback.layer,
        settingsAndAgents,
        TemplateCatalog.layer,
        TemplateInstaller.layer.pipe(
          Layer.provide([
            TemplateCatalog.layer,
            Space.layer,
            settingsAndAgents,
            App.layer,
            ChannelMappings.layer,
            Memory.layer,
            schedules,
            webhooks,
            Task.layer.pipe(Layer.provide(SessionRunner.layer), Layer.provide(BrainRegistry.layer)),
          ]),
        ),
        InfraSpecs.layer.pipe(
          Layer.provide([
            Space.layer,
            MachineTemplates.layer,
            AgentMembership.layer,
            settingsAndAgents,
            App.layer,
            ChannelMappings.layer,
            Memory.layer,
            schedules,
            webhooks,
          ]),
        ),
        Layer.mergeAll(Task.layer, TaskActivity.layer, TaskComment.layer, Label.layer, View.layer).pipe(
          Layer.provide(SessionRunner.layer),
          Layer.provide(BrainRegistry.layer),
        ),
        schedules,
        webhooks,
        Artifacts.layer,
        App.layer,
        AppRegistry.layer,
        McpInspect.layer,
        AgentMembership.layer,
        Session.layer.pipe(
          Layer.provide(SessionRunner.layer),
          Layer.provide(BrainRegistry.layer),
          Layer.provide(Billing.layerConfig),
        ),
        OAuthApps.layer,
        ChannelInstalls.layer,
        RepositoryHosts.layer,
        ChannelMappings.layer,
        CredentialRequirements.layer,
      ]),
    ),
    HttpApiBuilder.layer(OldApi).pipe(
      Layer.provide(OldNamesHandler),
      Layer.provide([ActiveOrganizationLayer, AuthenticationLayer, Compression]),
      Layer.provide(MachineTemplates.layer),
    ),
    HttpApiBuilder.layer(RenApi).pipe(
      Layer.provide([
        BrainPullHandler,
        BrainModelsHandler,
        BrainHandsHandler,
        BrainArtifactsHandler,
        BrainFilesHandler,
        BrainCheckpointsHandler,
        BrainTokenHandler,
      ]),
      Layer.provide(Brains.brainAuthentication),
      Layer.provide([Checkpoints.layer, AgentMoves.layer]),
      Layer.provide(Artifacts.layer),
      Layer.provide(DeviceDrive.layer),
    ),
    HttpApiBuilder.layer(DeviceApi.Api).pipe(
      Layer.provide([DeviceLinkHandler, DevicePresenceHandler, DeviceKeysHandler]),
      Layer.provide(DeviceAuthenticationLayer),
      Layer.provide(Device.layer),
    ),
    HttpApiBuilder.layer(UsageIngestApi).pipe(
      Layer.provide(UsageHandler),
      Layer.provide(InferenceHandler),
      Layer.provide(BillingChangedHandler),
      Layer.provide(UsageAuthenticationLayer),
      Layer.provide(Usage.layer),
    ),
    AuthRoute,
    RenMcp.layer,
    SlackMcp.layer.pipe(Layer.provide(SlackBot.layer)),
    OAuthRoutes.layer,
    FaviconRoutes.layer.pipe(Layer.provide(Favicon.layer)),
    IconRoutes.layer.pipe(Layer.provide(Icons.layer)),
    ArtifactLinkRoutes.layer,
    ChannelRoutes.layer.pipe(
      Layer.provide(intake),
      Layer.provide(SlackTaskActions.layer),
      Layer.provide([Task.layer.pipe(Layer.provideMerge(SessionRunner.layer)), ChannelInstalls.layer]),
      Layer.provide(BrainRegistry.layer),
    ),
  ).pipe(Layer.provide(bodyLimit(1024 * 1024))),
  WebhookRoutes.layer.pipe(Layer.provide(intake)),
  HttpApiBuilder.layer(SyncApi).pipe(
    Layer.provide(SyncHandler),
    Layer.provide([
      Brains.brainAuthentication,
      // oxlint-disable-next-line ren/no-comments -- At most two of the largest uploads at once, so many brains that sync large messages together do not run the server out of memory.
      bodyLimit(Sync.maxBodyBytes, { inFlightBytes: 2 * Sync.maxBodyBytes }),
      SessionSync.layer,
      ChannelTurns.layer.pipe(Layer.provide(SessionRunner.layer), Layer.provide(BrainRegistry.layer)),
      TaskTurns.layer.pipe(
        Layer.provide(Task.layer),
        Layer.provide(SessionRunner.layer),
        Layer.provide(BrainRegistry.layer),
      ),
    ]),
  ),
  DeviceRelayRoutes.layer,
  DeviceLine.layerCatchUp,
  DeviceWaiting.layer.pipe(Layer.provide(DeviceDrive.layer)),
  Cors,
).pipe(
  Layer.provide(DeviceLine.layer),
  Layer.provide(DeviceRelay.layer),
  Layer.provide(Auth.layer),
  Layer.provide(Access.layer),
  Layer.provide(PullRequest.layer),
)
