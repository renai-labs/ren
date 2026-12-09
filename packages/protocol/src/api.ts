import { Schema } from "effect"
import { HttpApi, OpenApi } from "effect/http-api"
import { AgentGroup } from "./groups/agent.js"
import { AppGroup, AppSkillsGroup } from "./groups/app.js"
import { AppRegistryGroup, AppToolsGroup } from "./groups/app-registry.js"
import { ArtifactGroup } from "./groups/artifact.js"
import { AppProfileGroup, AppProfileReachGroup } from "./groups/app-profile.js"
import { AgentMembershipGroup } from "./groups/agent-membership.js"
import { BillingGroup } from "./groups/billing.js"
import { ChannelConnectGroup, ChannelInstallGroup, ChannelMappingGroup } from "./groups/channel-install.js"
import { GitHubAccountGroup, GitHubMemberGroup } from "./groups/github-account.js"
import { RepositoryGroup } from "./groups/repository.js"
import { SignInGroup } from "./groups/sign-in.js"
import { ChatGroup } from "./groups/chat.js"
import { CredentialGroup } from "./groups/credential.js"
import { CredentialConnectGroup } from "./groups/credential-connect.js"
import { OAuthAppGroup } from "./groups/oauth-app.js"
import { OAuthSessionGroup } from "./groups/oauth-session.js"
import { DriveGroup } from "./groups/drive.js"
import { FeedbackGroup } from "./groups/feedback.js"
import { FilesGroup } from "./groups/files.js"
import { MachineTemplateGroup } from "./groups/machine-template.js"
import { MachineProviderGroup } from "./groups/machine-provider.js"
import { McpInspectGroup } from "./groups/mcp-inspect.js"
import { HealthGroup } from "./groups/health.js"
import { IconGroup } from "./groups/icon.js"
import { InfraGroup } from "./groups/infra.js"
import { InsightsGroup } from "./groups/insights.js"
import { InvitationGroup } from "./groups/invitation.js"
import { LabelGroup } from "./groups/label.js"
import { LimitsGroup } from "./groups/limits.js"
import { LinkGroup } from "./groups/link.js"
import { MeGroup } from "./groups/me.js"
import { MemoryGroup } from "./groups/memory.js"
import { OnboardingGroup } from "./groups/onboarding.js"
import { OrganizationSettingsGroup } from "./groups/organization-settings.js"
import { ProviderGroup } from "./groups/provider.js"
import { RenInferenceGroup } from "./groups/ren-inference.js"
import { ScheduleGroup, ScheduleRunGroup } from "./groups/schedule.js"
import { WebhookGroup, WebhookRequestGroup } from "./groups/webhook.js"
import { OrganizationInviteLinkGroup, OrganizationJoinLinkGroup } from "./groups/organization-invite-link.js"
import { SessionGroup } from "./groups/session.js"
import { SpaceGroup } from "./groups/space.js"
import { SpaceJoinRequestGroup } from "./groups/space-join-request.js"
import { JoinLinkGroup, SpaceInviteLinkGroup } from "./groups/space-invite-link.js"
import { SpaceMemberGroup } from "./groups/space-member.js"
import { SpaceSettingsGroup } from "./groups/space-settings.js"
import { TaskGroup } from "./groups/task.js"
import { TaskActivityGroup } from "./groups/task-activity.js"
import { TaskCommentGroup } from "./groups/task-comment.js"
import { TemplateCatalogGroup, TemplateInstallGroup } from "./groups/templates.js"
import { ViewGroup } from "./groups/view.js"
import { ApiVersion } from "./api-version.js"

const Operation = Schema.Struct({
  parameters: Schema.Array(Schema.Unknown),
  security: Schema.Array(Schema.Record(Schema.String, Schema.Array(Schema.String))),
})

const Document = Schema.Struct({
  components: Schema.Struct({ securitySchemes: Schema.Record(Schema.String, Schema.Unknown) }),
  paths: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Unknown)),
})

const versioned = (spec: Record<string, unknown>) => {
  if (!Schema.is(Document)(spec)) throw new Error("OpenAPI document has no components or paths")
  return {
    ...spec,
    components: {
      ...spec.components,
      parameters: {
        [ApiVersion.header]: {
          name: ApiVersion.header,
          in: "header",
          required: false,
          description: `The API version the request is written for. Ren serves version ${ApiVersion.current} and answers any other value with 400 and the code \`unsupported_api_version\`. Every response carries this header with the version that served it.`,
          schema: { type: "string", enum: [ApiVersion.current] },
        },
      },
      securitySchemes: {
        ...spec.components.securitySchemes,
        oauth2: {
          type: "oauth2",
          description:
            "OAuth 2.1 with PKCE. Discover the authorization server from /.well-known/oauth-protected-resource, and request the token for the resource /mcp.",
          flows: {
            authorizationCode: {
              authorizationUrl: "/auth/oauth2/authorize",
              tokenUrl: "/auth/oauth2/token",
              refreshUrl: "/auth/oauth2/token",
              scopes: {
                ren: "Call the Ren API as the person who signed in, in the organization they picked, with the access their role gives.",
                offline_access: "Get a refresh token, which lasts 30 days.",
                openid: "Get an ID token for the person who signed in.",
                profile: "Read the person's name and picture.",
                email: "Read the person's email address.",
              },
            },
          },
        },
      },
    },
    paths: Object.fromEntries(
      Object.entries(spec.paths).map(([path, item]) => [
        path,
        Object.fromEntries(
          Object.entries(item).map(([method, operation]) => [
            method,
            Schema.is(Operation)(operation)
              ? {
                  ...operation,
                  parameters: [...operation.parameters, { $ref: `#/components/parameters/${ApiVersion.header}` }],
                  security: operation.security.flatMap((requirement) =>
                    "bearer" in requirement ? [requirement, { oauth2: ["ren"] }] : [requirement],
                  ),
                }
              : operation,
          ]),
        ),
      ]),
    ),
  }
}

export const Api = HttpApi.make("server")
  .add(HealthGroup)
  .add(MeGroup)
  .add(InvitationGroup)
  .add(SpaceGroup)
  .add(SpaceMemberGroup)
  .add(SpaceJoinRequestGroup)
  .add(SpaceInviteLinkGroup)
  .add(JoinLinkGroup)
  .add(OrganizationInviteLinkGroup)
  .add(OrganizationJoinLinkGroup)
  .add(MachineTemplateGroup)
  .add(MachineProviderGroup)
  .add(SpaceSettingsGroup)
  .add(OrganizationSettingsGroup)
  .add(MemoryGroup)
  .add(DriveGroup)
  .add(IconGroup)
  .add(FilesGroup)
  .add(AgentGroup)
  .add(AppGroup)
  .add(AppSkillsGroup)
  .add(AppProfileGroup)
  .add(AppProfileReachGroup)
  .add(AppRegistryGroup)
  .add(AppToolsGroup)
  .add(McpInspectGroup)
  .add(AgentMembershipGroup)
  .add(SessionGroup)
  .add(ChatGroup)
  .add(TaskGroup)
  .add(TaskCommentGroup)
  .add(TemplateCatalogGroup)
  .add(TemplateInstallGroup)
  .add(TaskActivityGroup)
  .add(LinkGroup)
  .add(LabelGroup)
  .add(ViewGroup)
  .add(ScheduleGroup)
  .add(ScheduleRunGroup)
  .add(WebhookGroup)
  .add(WebhookRequestGroup)
  .add(ArtifactGroup)
  .add(CredentialGroup)
  .add(CredentialConnectGroup)
  .add(OAuthSessionGroup)
  .add(OAuthAppGroup)
  .add(RenInferenceGroup)
  .add(ProviderGroup)
  .add(LimitsGroup)
  .add(BillingGroup)
  .add(OnboardingGroup)
  .add(ChannelInstallGroup)
  .add(ChannelMappingGroup)
  .add(ChannelConnectGroup)
  .add(GitHubAccountGroup)
  .add(GitHubMemberGroup)
  .add(RepositoryGroup)
  .add(SignInGroup)
  .add(InfraGroup)
  .add(InsightsGroup)
  .add(FeedbackGroup)
  .annotateMerge(
    OpenApi.annotations({
      title: "Ren API",
      version: ApiVersion.current,
      description: `Ren HTTP API, version ${ApiVersion.current}. Changes within a version only add operations, fields and values. Before Ren removes or changes an operation, its responses carry a \`Deprecation\` header and a \`Sunset\` header with the date it stops working, at least 90 days ahead. Rate limit: each address gets the number of requests in the \`RateLimit-Policy\` response header per 300 seconds; past it, Ren answers 429 with \`Retry-After\`. Docs: https://useren.ai/docs/developers/api/`,
      transform: versioned,
    }),
  )
