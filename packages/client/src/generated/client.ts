import type {
  HealthGetOutput,
  MeGetOutput,
  MeRequestDeletionOutput,
  InvitationPreviewInput,
  InvitationPreviewOutput,
  SpaceListInput,
  SpaceListOutput,
  SpaceGetInput,
  SpaceGetOutput,
  SpaceCreateInput,
  SpaceCreateOutput,
  SpaceUpdateInput,
  SpaceUpdateOutput,
  SpaceArchiveInput,
  SpaceArchiveOutput,
  SpaceShutdownInput,
  SpaceShutdownOutput,
  SpaceBrainPreviewInput,
  SpaceBrainPreviewOutput,
  SpaceBrainChangeInput,
  SpaceBrainChangeOutput,
  SpaceMemberListInput,
  SpaceMemberListOutput,
  SpaceMemberCreateInput,
  SpaceMemberCreateOutput,
  SpaceMemberArchiveInput,
  SpaceMemberArchiveOutput,
  SpaceJoinRequestListInput,
  SpaceJoinRequestListOutput,
  SpaceJoinRequestCreateInput,
  SpaceJoinRequestCreateOutput,
  SpaceJoinRequestApproveInput,
  SpaceJoinRequestApproveOutput,
  SpaceJoinRequestDeclineInput,
  SpaceJoinRequestDeclineOutput,
  SpaceJoinRequestCancelInput,
  SpaceJoinRequestCancelOutput,
  SpaceInviteLinkGetInput,
  SpaceInviteLinkGetOutput,
  SpaceInviteLinkResetInput,
  SpaceInviteLinkResetOutput,
  JoinLinkPreviewInput,
  JoinLinkPreviewOutput,
  JoinLinkAcceptInput,
  JoinLinkAcceptOutput,
  OrganizationInviteLinkCreateInput,
  OrganizationInviteLinkCreateOutput,
  OrganizationInviteLinkListOutput,
  OrganizationInviteLinkRevokeInput,
  OrganizationInviteLinkRevokeOutput,
  OrganizationJoinLinkPreviewInput,
  OrganizationJoinLinkPreviewOutput,
  OrganizationJoinLinkAcceptInput,
  OrganizationJoinLinkAcceptOutput,
  MachineTemplateListInput,
  MachineTemplateListOutput,
  MachineTemplateGetInput,
  MachineTemplateGetOutput,
  MachineTemplateCreateInput,
  MachineTemplateCreateOutput,
  MachineTemplateUpdateInput,
  MachineTemplateUpdateOutput,
  MachineTemplateArchiveInput,
  MachineTemplateArchiveOutput,
  MachineTemplateRetryBuildInput,
  MachineTemplateRetryBuildOutput,
  MachineTemplateAffectedSpacesInput,
  MachineTemplateAffectedSpacesOutput,
  MachineTemplatePreviewUpdateInput,
  MachineTemplatePreviewUpdateOutput,
  MachineProviderListOutput,
  MachineProviderBrainsOutput,
  DeviceListInput,
  DeviceListOutput,
  DeviceGetInput,
  DeviceGetOutput,
  DeviceUpdateInput,
  DeviceUpdateOutput,
  DeviceArchiveInput,
  DeviceArchiveOutput,
  DevicePairingFindInput,
  DevicePairingFindOutput,
  DevicePairingApproveInput,
  DevicePairingApproveOutput,
  DevicePairingDenyInput,
  DevicePairingDenyOutput,
  DevicePairingStartStartInput,
  DevicePairingStartStartOutput,
  DevicePairingStartClaimInput,
  DevicePairingStartClaimOutput,
  DevicePairingStartProgramInput,
  DevicePairingStartProgramOutput,
  SpaceSettingsGetInput,
  SpaceSettingsGetOutput,
  SpaceSettingsUpdateInput,
  SpaceSettingsUpdateOutput,
  OrganizationSettingsGetInput,
  OrganizationSettingsGetOutput,
  OrganizationSettingsUpdateInput,
  OrganizationSettingsUpdateOutput,
  MemoryListInput,
  MemoryListOutput,
  MemoryReadInput,
  MemoryReadOutput,
  MemoryWriteInput,
  MemoryWriteOutput,
  MemoryEditInput,
  MemoryEditOutput,
  MemoryDeleteInput,
  MemoryDeleteOutput,
  DriveStartUploadInput,
  DriveStartUploadOutput,
  DriveDownloadInput,
  DriveDownloadOutput,
  IconUploadInput,
  IconUploadOutput,
  FilesListInput,
  FilesListOutput,
  FilesReadInput,
  FilesReadOutput,
  FilesDeleteInput,
  FilesDeleteOutput,
  AgentListInput,
  AgentListOutput,
  AgentGetInput,
  AgentGetOutput,
  AgentCreateInput,
  AgentCreateOutput,
  AgentUpdateInput,
  AgentUpdateOutput,
  AgentArchiveInput,
  AgentArchiveOutput,
  AgentTransferOwnershipInput,
  AgentTransferOwnershipOutput,
  AppListInput,
  AppListOutput,
  AppGetInput,
  AppGetOutput,
  AppCreateInput,
  AppCreateOutput,
  AppUpdateInput,
  AppUpdateOutput,
  AppArchiveInput,
  AppArchiveOutput,
  AppTransferOwnershipInput,
  AppTransferOwnershipOutput,
  AppSkillsGetInput,
  AppSkillsGetOutput,
  AppProfileListInput,
  AppProfileListOutput,
  AppProfileGetInput,
  AppProfileGetOutput,
  AppProfileCreateInput,
  AppProfileCreateOutput,
  AppProfileUpdateInput,
  AppProfileUpdateOutput,
  AppProfileAccessInput,
  AppProfileAccessOutput,
  AppProfileLinkInput,
  AppProfileLinkOutput,
  AppProfilePromoteInput,
  AppProfilePromoteOutput,
  AppProfileReachAppProfileDeleteInput,
  AppProfileReachAppProfileDeleteOutput,
  AppProfileReachSessionProfilesInput,
  AppProfileReachSessionProfilesOutput,
  AppProfileReachSpaceProfilesInput,
  AppProfileReachSpaceProfilesOutput,
  AppProfileReachAppRequestConnectInput,
  AppProfileReachAppRequestConnectOutput,
  AppRegistryListInput,
  AppRegistryListOutput,
  AppRegistryGetInput,
  AppRegistryGetOutput,
  AppToolsGetInput,
  AppToolsGetOutput,
  McpInspectMcpInspectInput,
  McpInspectMcpInspectOutput,
  AgentMembershipListInput,
  AgentMembershipListOutput,
  AgentMembershipCreateInput,
  AgentMembershipCreateOutput,
  AgentMembershipArchiveInput,
  AgentMembershipArchiveOutput,
  SessionListInput,
  SessionListOutput,
  SessionGetInput,
  SessionGetOutput,
  SessionCreateInput,
  SessionCreateOutput,
  SessionArchiveInput,
  SessionArchiveOutput,
  ChatAccessInput,
  ChatAccessOutput,
  ChatMessagesInput,
  ChatMessagesOutput,
  ChatRetryInput,
  ChatRetryOutput,
  ChatStateInput,
  ChatStateOutput,
  ChatRetryHandInput,
  ChatRetryHandOutput,
  ChatPrepareInput,
  ChatPrepareOutput,
  ChatModelsInput,
  ChatModelsOutput,
  ChatHandsInput,
  ChatHandsOutput,
  ChatSetHandInput,
  ChatSetHandOutput,
  ChatPreviewHandInput,
  ChatPreviewHandOutput,
  ChatCancelMoveInput,
  ChatCancelMoveOutput,
  TaskListInput,
  TaskListOutput,
  TaskGetInput,
  TaskGetOutput,
  TaskCreateInput,
  TaskCreateOutput,
  TaskUpdateInput,
  TaskUpdateOutput,
  TaskArchiveInput,
  TaskArchiveOutput,
  TaskAssignInput,
  TaskAssignOutput,
  TaskStartInput,
  TaskStartOutput,
  TaskReviewInput,
  TaskReviewOutput,
  TaskFinishInput,
  TaskFinishOutput,
  TaskCommentCreateInput,
  TaskCommentCreateOutput,
  TaskCommentUpdateInput,
  TaskCommentUpdateOutput,
  TaskCommentArchiveInput,
  TaskCommentArchiveOutput,
  TemplateCatalogListOutput,
  TemplateCatalogGetInput,
  TemplateCatalogGetOutput,
  TemplateInstallPreviewInput,
  TemplateInstallPreviewOutput,
  TemplateInstallApplyInput,
  TemplateInstallApplyOutput,
  TaskActivityListInput,
  TaskActivityListOutput,
  LinkSessionLinksInput,
  LinkSessionLinksOutput,
  LinkSessionUsageInput,
  LinkSessionUsageOutput,
  LinkSessionPullRequestsInput,
  LinkSessionPullRequestsOutput,
  LinkTaskPullRequestsInput,
  LinkTaskPullRequestsOutput,
  LabelListInput,
  LabelListOutput,
  LabelCreateInput,
  LabelCreateOutput,
  LabelUpdateInput,
  LabelUpdateOutput,
  LabelArchiveInput,
  LabelArchiveOutput,
  ViewListInput,
  ViewListOutput,
  ViewCreateInput,
  ViewCreateOutput,
  ViewUpdateInput,
  ViewUpdateOutput,
  ViewArchiveInput,
  ViewArchiveOutput,
  ScheduleListInput,
  ScheduleListOutput,
  ScheduleGetInput,
  ScheduleGetOutput,
  ScheduleCreateInput,
  ScheduleCreateOutput,
  ScheduleUpdateInput,
  ScheduleUpdateOutput,
  ScheduleArchiveInput,
  ScheduleArchiveOutput,
  SchedulePauseInput,
  SchedulePauseOutput,
  ScheduleResumeInput,
  ScheduleResumeOutput,
  ScheduleRunInput,
  ScheduleRunOutput,
  ScheduleRunListInput,
  ScheduleRunListOutput,
  WebhookListInput,
  WebhookListOutput,
  WebhookGetInput,
  WebhookGetOutput,
  WebhookCreateInput,
  WebhookCreateOutput,
  WebhookUpdateInput,
  WebhookUpdateOutput,
  WebhookArchiveInput,
  WebhookArchiveOutput,
  WebhookRotateUrlInput,
  WebhookRotateUrlOutput,
  WebhookSetSigningSecretInput,
  WebhookSetSigningSecretOutput,
  WebhookRevealSigningSecretInput,
  WebhookRevealSigningSecretOutput,
  WebhookTestInput,
  WebhookTestOutput,
  WebhookReplayInput,
  WebhookReplayOutput,
  WebhookRequestSetupInput,
  WebhookRequestSetupOutput,
  WebhookRequestListInput,
  WebhookRequestListOutput,
  WebhookRequestGetInput,
  WebhookRequestGetOutput,
  ArtifactListInput,
  ArtifactListOutput,
  ArtifactGetInput,
  ArtifactGetOutput,
  ArtifactUpdateInput,
  ArtifactUpdateOutput,
  ArtifactArchiveInput,
  ArtifactArchiveOutput,
  CredentialListInput,
  CredentialListOutput,
  CredentialGetInput,
  CredentialGetOutput,
  CredentialCreateInput,
  CredentialCreateOutput,
  CredentialUpdateInput,
  CredentialUpdateOutput,
  CredentialRotateInput,
  CredentialRotateOutput,
  CredentialMoveInput,
  CredentialMoveOutput,
  CredentialCopyInput,
  CredentialCopyOutput,
  CredentialRemoveInput,
  CredentialRemoveOutput,
  CredentialConnectCredentialConnectInput,
  CredentialConnectCredentialConnectOutput,
  OauthSessionGetInput,
  OauthSessionGetOutput,
  OauthAppListInput,
  OauthAppListOutput,
  OauthAppGetInput,
  OauthAppGetOutput,
  OauthAppCreateInput,
  OauthAppCreateOutput,
  OauthAppUpdateInput,
  OauthAppUpdateOutput,
  OauthAppArchiveInput,
  OauthAppArchiveOutput,
  RenInferenceSignInStartInput,
  RenInferenceSignInStartOutput,
  RenInferenceSignInCompleteInput,
  RenInferenceSignInCompleteOutput,
  RenInferenceConnectionListOutput,
  RenInferenceConnectionRenameInput,
  RenInferenceConnectionRenameOutput,
  RenInferenceConnectionRemoveInput,
  RenInferenceConnectionRemoveOutput,
  RenInferenceKeyListOutput,
  RenInferenceKeyUsageInput,
  RenInferenceKeyUsageOutput,
  RenInferenceKeyCreateInput,
  RenInferenceKeyCreateOutput,
  RenInferenceKeyRevokeInput,
  RenInferenceKeyRevokeOutput,
  RenInferenceKeySecretInput,
  RenInferenceKeySecretOutput,
  RenInferenceHarnessPlanInput,
  RenInferenceHarnessPlanOutput,
  ProviderListOutput,
  ProviderUpdateInput,
  ProviderUpdateOutput,
  ProviderKeySaveInput,
  ProviderKeySaveOutput,
  ProviderKeyRemoveInput,
  ProviderKeyRemoveOutput,
  ProviderModelsListInput,
  ProviderModelsListOutput,
  ProviderChoicesInput,
  ProviderChoicesOutput,
  ProviderDefaultsListOutput,
  ProviderDefaultsSetInput,
  ProviderDefaultsSetOutput,
  ProviderModelsUpdateInput,
  ProviderModelsUpdateOutput,
  LimitsGetInput,
  LimitsGetOutput,
  BillingGetOutput,
  BillingPlanListOutput,
  BillingInvoiceListInput,
  BillingInvoiceListOutput,
  BillingInvoiceUrlInput,
  BillingInvoiceUrlOutput,
  BillingSubscribeInput,
  BillingSubscribeOutput,
  BillingChangePlanInput,
  BillingChangePlanOutput,
  BillingCancelOutput,
  BillingPortalOutput,
  OnboardingGetOutput,
  OnboardingCompleteInput,
  OnboardingCompleteOutput,
  OnboardingDismissInput,
  OnboardingDismissOutput,
  ChannelInstallListInput,
  ChannelInstallListOutput,
  ChannelInstallUpdateInput,
  ChannelInstallUpdateOutput,
  ChannelInstallRemoveInput,
  ChannelInstallRemoveOutput,
  ChannelMappingListInput,
  ChannelMappingListOutput,
  ChannelMappingCreateInput,
  ChannelMappingCreateOutput,
  ChannelMappingRemoveInput,
  ChannelMappingRemoveOutput,
  ChannelConnectChannelProviderListOutput,
  ChannelConnectChannelInstallStartInput,
  ChannelConnectChannelInstallStartOutput,
  ChannelConnectChannelInstallRequestConnectInput,
  ChannelConnectChannelInstallRequestConnectOutput,
  ChannelConnectChannelPlaceListInput,
  ChannelConnectChannelPlaceListOutput,
  GithubAccountGetOutput,
  GithubAccountUnlinkOutput,
  GithubMemberListInput,
  GithubMemberListOutput,
  RepositoryListOutput,
  SignInSignInProviderListOutput,
  InfraPullInput,
  InfraPullOutput,
  InfraPlanInput,
  InfraPlanOutput,
  InfraApplyInput,
  InfraApplyOutput,
  InsightsQueryInput,
  InsightsQueryOutput,
  FeedbackReportInput,
  FeedbackReportOutput,
} from "./types.js"
import { ClientError } from "./client-error.js"

export interface ClientOptions {
  readonly baseUrl: string
  readonly fetch?: typeof globalThis.fetch | undefined
  readonly headers?: RequestInit["headers"]
}

export interface RequestOptions {
  readonly signal?: AbortSignal
  readonly headers?: RequestInit["headers"]
  /** Reports every chunk a streaming response receives, including keepalive comments that yield no event. */
  readonly onActivity?: () => void
}

interface RequestDescriptor {
  readonly method: string
  readonly path: string
  readonly query?: Record<string, unknown>
  readonly headers?: Record<string, unknown>
  readonly body?: unknown
  readonly binaryBody?: true
  readonly successStatus: number
  readonly declaredStatuses: ReadonlyArray<number>
  readonly empty: boolean
}

export function make(options: ClientOptions) {
  const fetch = options.fetch ?? globalThis.fetch

  const prepare = (descriptor: RequestDescriptor, requestOptions?: RequestOptions) => {
    // A leading slash would replace any path prefix on baseUrl, so join relative to it.
    const baseUrl = new URL(options.baseUrl)
    if (!baseUrl.pathname.endsWith("/")) baseUrl.pathname += "/"
    const url = new URL(descriptor.path.slice(1), baseUrl)
    for (const [key, value] of Object.entries(descriptor.query ?? {})) appendQuery(url.searchParams, key, value)
    const headers = new Headers(options.headers)
    for (const [key, value] of Object.entries(descriptor.headers ?? {})) {
      if (value !== undefined && value !== null) headers.set(key, String(value))
    }
    for (const [key, value] of new Headers(requestOptions?.headers)) headers.set(key, value)
    if (descriptor.body !== undefined && !headers.has("content-type"))
      headers.set("content-type", descriptor.binaryBody ? "application/octet-stream" : "application/json")
    return {
      url,
      init: {
        method: descriptor.method,
        headers,
        ...(requestOptions?.signal !== undefined && { signal: requestOptions.signal }),
        ...(descriptor.body !== undefined && {
          body: descriptor.binaryBody ? (descriptor.body as BodyInit) : JSON.stringify(descriptor.body),
        }),
      } satisfies RequestInit,
    }
  }

  const execute = async (descriptor: RequestDescriptor, requestOptions?: RequestOptions) => {
    try {
      const prepared = prepare(descriptor, requestOptions)
      return await fetch(prepared.url, prepared.init)
    } catch (cause) {
      throw new ClientError("Transport", { cause })
    }
  }

  const responseError = async (response: Response, descriptor: RequestDescriptor): Promise<never> => {
    if (descriptor.declaredStatuses.includes(response.status))
      throw declared((await json(response)) as DeclaredErrorBody)
    try {
      await response.body?.cancel()
    } catch {}
    throw new ClientError("UnexpectedStatus", { cause: { status: response.status }, detail: String(response.status) })
  }

  const request = async <A>(descriptor: RequestDescriptor, requestOptions?: RequestOptions): Promise<A> => {
    const response = await execute(descriptor, requestOptions)
    if (response.status !== descriptor.successStatus) return responseError(response, descriptor)
    if (descriptor.empty) {
      try {
        await response.body?.cancel()
      } catch {}
      return undefined as A
    }
    return (await json(response)) as A
  }

  return {
    health: {
      get: (requestOptions?: RequestOptions) =>
        request<HealthGetOutput>(
          { method: "GET", path: `/health`, successStatus: 200, declaredStatuses: [], empty: false },
          requestOptions,
        ),
    },
    me: {
      get: (requestOptions?: RequestOptions) =>
        request<MeGetOutput>(
          { method: "GET", path: `/me`, successStatus: 200, declaredStatuses: [401], empty: false },
          requestOptions,
        ),
      requestDeletion: (requestOptions?: RequestOptions) =>
        request<MeRequestDeletionOutput>(
          { method: "POST", path: `/me/deletion`, successStatus: 204, declaredStatuses: [401, 409], empty: true },
          requestOptions,
        ),
    },
    invitation: {
      preview: (input: InvitationPreviewInput, requestOptions?: RequestOptions) =>
        request<InvitationPreviewOutput>(
          {
            method: "GET",
            path: `/invitations/${encodeURIComponent(input.id)}/preview`,
            successStatus: 200,
            declaredStatuses: [],
            empty: false,
          },
          requestOptions,
        ),
    },
    space: {
      list: (input: SpaceListInput, requestOptions?: RequestOptions) =>
        request<SpaceListOutput>(
          {
            method: "GET",
            path: `/spaces`,
            query: { joined: input["joined"], kind: input["kind"], page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: SpaceGetInput, requestOptions?: RequestOptions) =>
        request<SpaceGetOutput>(
          {
            method: "GET",
            path: `/spaces/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: SpaceCreateInput, requestOptions?: RequestOptions) =>
        request<SpaceCreateOutput>(
          {
            method: "POST",
            path: `/spaces`,
            body: { name: input["name"], slug: input["slug"], description: input["description"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: SpaceUpdateInput, requestOptions?: RequestOptions) =>
        request<SpaceUpdateOutput>(
          {
            method: "PATCH",
            path: `/spaces/${encodeURIComponent(input.id)}`,
            body: {
              factory: input["factory"],
              name: input["name"],
              description: input["description"],
              icon: input["icon"],
              brainScope: input["brainScope"],
              brain: input["brain"],
              hand: input["hand"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: SpaceArchiveInput, requestOptions?: RequestOptions) =>
        request<SpaceArchiveOutput>(
          {
            method: "DELETE",
            path: `/spaces/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      shutdown: (input: SpaceShutdownInput, requestOptions?: RequestOptions) =>
        request<SpaceShutdownOutput>(
          {
            method: "POST",
            path: `/spaces/${encodeURIComponent(input.id)}/shutdown`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "space-brain": {
      preview: (input: SpaceBrainPreviewInput, requestOptions?: RequestOptions) =>
        request<SpaceBrainPreviewOutput>(
          {
            method: "GET",
            path: `/spaces/${encodeURIComponent(input.id)}/brain/preview`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      change: (input: SpaceBrainChangeInput, requestOptions?: RequestOptions) =>
        request<SpaceBrainChangeOutput>(
          {
            method: "POST",
            path: `/spaces/${encodeURIComponent(input.id)}/brain`,
            body: {
              brain: input["brain"],
              ownHandTo: input["ownHandTo"],
              hand: input["hand"],
              brainScope: input["brainScope"],
              leaveFilesOf: input["leaveFilesOf"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "space-member": {
      list: (input: SpaceMemberListInput, requestOptions?: RequestOptions) =>
        request<SpaceMemberListOutput>(
          {
            method: "GET",
            path: `/space-members`,
            query: {
              spaceId: input["spaceId"],
              userId: input["userId"],
              status: input["status"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: SpaceMemberCreateInput, requestOptions?: RequestOptions) =>
        request<SpaceMemberCreateOutput>(
          {
            method: "POST",
            path: `/space-members`,
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: SpaceMemberArchiveInput, requestOptions?: RequestOptions) =>
        request<SpaceMemberArchiveOutput>(
          {
            method: "DELETE",
            path: `/space-members/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "space-join-request": {
      list: (input: SpaceJoinRequestListInput, requestOptions?: RequestOptions) =>
        request<SpaceJoinRequestListOutput>(
          {
            method: "GET",
            path: `/space-join-requests`,
            query: {
              spaceId: input["spaceId"],
              status: input["status"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: SpaceJoinRequestCreateInput, requestOptions?: RequestOptions) =>
        request<SpaceJoinRequestCreateOutput>(
          {
            method: "POST",
            path: `/space-join-requests`,
            body: { spaceId: input["spaceId"], note: input["note"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      approve: (input: SpaceJoinRequestApproveInput, requestOptions?: RequestOptions) =>
        request<SpaceJoinRequestApproveOutput>(
          {
            method: "POST",
            path: `/space-join-requests/${encodeURIComponent(input.id)}/approve`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      decline: (input: SpaceJoinRequestDeclineInput, requestOptions?: RequestOptions) =>
        request<SpaceJoinRequestDeclineOutput>(
          {
            method: "POST",
            path: `/space-join-requests/${encodeURIComponent(input.id)}/decline`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      cancel: (input: SpaceJoinRequestCancelInput, requestOptions?: RequestOptions) =>
        request<SpaceJoinRequestCancelOutput>(
          {
            method: "POST",
            path: `/space-join-requests/${encodeURIComponent(input.id)}/cancel`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "space-invite-link": {
      get: (input: SpaceInviteLinkGetInput, requestOptions?: RequestOptions) =>
        request<SpaceInviteLinkGetOutput>(
          {
            method: "GET",
            path: `/spaces/${encodeURIComponent(input.id)}/invite-link`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      reset: (input: SpaceInviteLinkResetInput, requestOptions?: RequestOptions) =>
        request<SpaceInviteLinkResetOutput>(
          {
            method: "POST",
            path: `/spaces/${encodeURIComponent(input.id)}/invite-link/reset`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "join-link": {
      preview: (input: JoinLinkPreviewInput, requestOptions?: RequestOptions) =>
        request<JoinLinkPreviewOutput>(
          {
            method: "GET",
            path: `/join-links/${encodeURIComponent(input.token)}/preview`,
            successStatus: 200,
            declaredStatuses: [401],
            empty: false,
          },
          requestOptions,
        ),
      accept: (input: JoinLinkAcceptInput, requestOptions?: RequestOptions) =>
        request<JoinLinkAcceptOutput>(
          {
            method: "POST",
            path: `/join-links/${encodeURIComponent(input.token)}/accept`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "organization-invite-link": {
      create: (input: OrganizationInviteLinkCreateInput, requestOptions?: RequestOptions) =>
        request<OrganizationInviteLinkCreateOutput>(
          {
            method: "POST",
            path: `/organization-invite-links`,
            body: { spaceIds: input["spaceIds"], expiresIn: input["expiresIn"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403],
            empty: false,
          },
          requestOptions,
        ),
      list: (requestOptions?: RequestOptions) =>
        request<OrganizationInviteLinkListOutput>(
          {
            method: "GET",
            path: `/organization-invite-links`,
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      revoke: (input: OrganizationInviteLinkRevokeInput, requestOptions?: RequestOptions) =>
        request<OrganizationInviteLinkRevokeOutput>(
          {
            method: "DELETE",
            path: `/organization-invite-links/${encodeURIComponent(input.id)}`,
            successStatus: 204,
            declaredStatuses: [401, 403, 404],
            empty: true,
          },
          requestOptions,
        ),
    },
    "organization-join-link": {
      preview: (input: OrganizationJoinLinkPreviewInput, requestOptions?: RequestOptions) =>
        request<OrganizationJoinLinkPreviewOutput>(
          {
            method: "GET",
            path: `/organization-join-links/${encodeURIComponent(input.token)}/preview`,
            successStatus: 200,
            declaredStatuses: [],
            empty: false,
          },
          requestOptions,
        ),
      accept: (input: OrganizationJoinLinkAcceptInput, requestOptions?: RequestOptions) =>
        request<OrganizationJoinLinkAcceptOutput>(
          {
            method: "POST",
            path: `/organization-join-links/${encodeURIComponent(input.token)}/accept`,
            successStatus: 200,
            declaredStatuses: [401, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "machine-template": {
      list: (input: MachineTemplateListInput, requestOptions?: RequestOptions) =>
        request<MachineTemplateListOutput>(
          {
            method: "GET",
            path: `/machine-templates`,
            query: { page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: MachineTemplateGetInput, requestOptions?: RequestOptions) =>
        request<MachineTemplateGetOutput>(
          {
            method: "GET",
            path: `/machine-templates/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: MachineTemplateCreateInput, requestOptions?: RequestOptions) =>
        request<MachineTemplateCreateOutput>(
          {
            method: "POST",
            path: `/machine-templates`,
            body: {
              name: input["name"],
              description: input["description"],
              provider: input["provider"],
              config: input["config"],
              sessionsPerMachine: input["sessionsPerMachine"],
              sessionsPerEnvironment: input["sessionsPerEnvironment"],
              networking: input["networking"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: MachineTemplateUpdateInput, requestOptions?: RequestOptions) =>
        request<MachineTemplateUpdateOutput>(
          {
            method: "PATCH",
            path: `/machine-templates/${encodeURIComponent(input.id)}`,
            body: {
              name: input["name"],
              description: input["description"],
              config: input["config"],
              sessionsPerMachine: input["sessionsPerMachine"],
              sessionsPerEnvironment: input["sessionsPerEnvironment"],
              networking: input["networking"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: MachineTemplateArchiveInput, requestOptions?: RequestOptions) =>
        request<MachineTemplateArchiveOutput>(
          {
            method: "DELETE",
            path: `/machine-templates/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      retryBuild: (input: MachineTemplateRetryBuildInput, requestOptions?: RequestOptions) =>
        request<MachineTemplateRetryBuildOutput>(
          {
            method: "POST",
            path: `/machine-templates/${encodeURIComponent(input.id)}/retryBuild`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      affectedSpaces: (input: MachineTemplateAffectedSpacesInput, requestOptions?: RequestOptions) =>
        request<MachineTemplateAffectedSpacesOutput>(
          {
            method: "POST",
            path: `/machine-templates/${encodeURIComponent(input.id)}/affectedSpaces`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    machineTemplatePreview: {
      update: (input: MachineTemplatePreviewUpdateInput, requestOptions?: RequestOptions) =>
        request<MachineTemplatePreviewUpdateOutput>(
          {
            method: "POST",
            path: `/machine-templates/${encodeURIComponent(input.id)}/preview-update`,
            body: {
              name: input["name"],
              description: input["description"],
              config: input["config"],
              sessionsPerMachine: input["sessionsPerMachine"],
              sessionsPerEnvironment: input["sessionsPerEnvironment"],
              networking: input["networking"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    machineProvider: {
      list: (requestOptions?: RequestOptions) =>
        request<MachineProviderListOutput>(
          { method: "GET", path: `/machine-providers`, successStatus: 200, declaredStatuses: [401, 403], empty: false },
          requestOptions,
        ),
      brains: (requestOptions?: RequestOptions) =>
        request<MachineProviderBrainsOutput>(
          { method: "GET", path: `/brain-providers`, successStatus: 200, declaredStatuses: [401, 403], empty: false },
          requestOptions,
        ),
    },
    device: {
      list: (input: DeviceListInput, requestOptions?: RequestOptions) =>
        request<DeviceListOutput>(
          {
            method: "GET",
            path: `/devices`,
            query: { owned: input["owned"], page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: DeviceGetInput, requestOptions?: RequestOptions) =>
        request<DeviceGetOutput>(
          {
            method: "GET",
            path: `/devices/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: DeviceUpdateInput, requestOptions?: RequestOptions) =>
        request<DeviceUpdateOutput>(
          {
            method: "PATCH",
            path: `/devices/${encodeURIComponent(input.id)}`,
            body: {
              name: input["name"],
              spaceIds: input["spaceIds"],
              keepsCheckpoints: input["keepsCheckpoints"],
              letsAgentsMove: input["letsAgentsMove"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: DeviceArchiveInput, requestOptions?: RequestOptions) =>
        request<DeviceArchiveOutput>(
          {
            method: "DELETE",
            path: `/devices/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    devicePairing: {
      find: (input: DevicePairingFindInput, requestOptions?: RequestOptions) =>
        request<DevicePairingFindOutput>(
          {
            method: "POST",
            path: `/device-pairings/find`,
            body: { code: input["code"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 429],
            empty: false,
          },
          requestOptions,
        ),
      approve: (input: DevicePairingApproveInput, requestOptions?: RequestOptions) =>
        request<DevicePairingApproveOutput>(
          {
            method: "POST",
            path: `/device-pairings/${encodeURIComponent(input.id)}/approve`,
            body: {
              isOwnComputer: input["isOwnComputer"],
              organizationId: input["organizationId"],
              keepsCheckpoints: input["keepsCheckpoints"],
              letsAgentsMove: input["letsAgentsMove"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      deny: (input: DevicePairingDenyInput, requestOptions?: RequestOptions) =>
        request<DevicePairingDenyOutput>(
          {
            method: "POST",
            path: `/device-pairings/${encodeURIComponent(input.id)}/deny`,
            successStatus: 204,
            declaredStatuses: [401, 403, 404],
            empty: true,
          },
          requestOptions,
        ),
    },
    devicePairingStart: {
      start: (input: DevicePairingStartStartInput, requestOptions?: RequestOptions) =>
        request<DevicePairingStartStartOutput>(
          {
            method: "POST",
            path: `/device-pairings`,
            body: { name: input["name"], os: input["os"], arch: input["arch"] },
            successStatus: 200,
            declaredStatuses: [404, 429],
            empty: false,
          },
          requestOptions,
        ),
      claim: (input: DevicePairingStartClaimInput, requestOptions?: RequestOptions) =>
        request<DevicePairingStartClaimOutput>(
          {
            method: "POST",
            path: `/device-pairings/${encodeURIComponent(input.id)}/claim`,
            body: { secret: input["secret"] },
            successStatus: 200,
            declaredStatuses: [404, 429],
            empty: false,
          },
          requestOptions,
        ),
      program: (input: DevicePairingStartProgramInput, requestOptions?: RequestOptions) =>
        request<DevicePairingStartProgramOutput>(
          {
            method: "GET",
            path: `/device-program`,
            query: { os: input["os"], arch: input["arch"] },
            successStatus: 200,
            declaredStatuses: [404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "space-settings": {
      get: (input: SpaceSettingsGetInput, requestOptions?: RequestOptions) =>
        request<SpaceSettingsGetOutput>(
          {
            method: "GET",
            path: `/space-settings/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: SpaceSettingsUpdateInput, requestOptions?: RequestOptions) =>
        request<SpaceSettingsUpdateOutput>(
          {
            method: "PATCH",
            path: `/space-settings/${encodeURIComponent(input.id)}`,
            body: { settings: input["settings"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "organization-settings": {
      get: (input: OrganizationSettingsGetInput, requestOptions?: RequestOptions) =>
        request<OrganizationSettingsGetOutput>(
          {
            method: "GET",
            path: `/organization-settings/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: OrganizationSettingsUpdateInput, requestOptions?: RequestOptions) =>
        request<OrganizationSettingsUpdateOutput>(
          {
            method: "PATCH",
            path: `/organization-settings/${encodeURIComponent(input.id)}`,
            body: { settings: input["settings"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    memory: {
      list: (input?: MemoryListInput, requestOptions?: RequestOptions) =>
        request<MemoryListOutput>(
          {
            method: "GET",
            path: `/memory`,
            query: { spaceId: input?.["spaceId"], prefix: input?.["prefix"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      read: (input: MemoryReadInput, requestOptions?: RequestOptions) =>
        request<MemoryReadOutput>(
          {
            method: "GET",
            path: `/memory/file`,
            query: { spaceId: input["spaceId"], path: input["path"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      write: (input: MemoryWriteInput, requestOptions?: RequestOptions) =>
        request<MemoryWriteOutput>(
          {
            method: "PUT",
            path: `/memory/file`,
            body: { spaceId: input["spaceId"], path: input["path"], content: input["content"], mode: input["mode"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
      edit: (input: MemoryEditInput, requestOptions?: RequestOptions) =>
        request<MemoryEditOutput>(
          {
            method: "PATCH",
            path: `/memory/file`,
            body: {
              spaceId: input["spaceId"],
              path: input["path"],
              oldString: input["oldString"],
              newString: input["newString"],
              replaceAll: input["replaceAll"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      delete: (input: MemoryDeleteInput, requestOptions?: RequestOptions) =>
        request<MemoryDeleteOutput>(
          {
            method: "DELETE",
            path: `/memory/file`,
            query: { spaceId: input["spaceId"], path: input["path"] },
            successStatus: 204,
            declaredStatuses: [401, 403, 404],
            empty: true,
          },
          requestOptions,
        ),
    },
    drive: {
      startUpload: (input: DriveStartUploadInput, requestOptions?: RequestOptions) =>
        request<DriveStartUploadOutput>(
          {
            method: "POST",
            path: `/drive/uploads`,
            body: { spaceId: input["spaceId"], path: input["path"], size: input["size"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 503],
            empty: false,
          },
          requestOptions,
        ),
      download: (input: DriveDownloadInput, requestOptions?: RequestOptions) =>
        request<DriveDownloadOutput>(
          {
            method: "GET",
            path: `/drive/file`,
            query: { spaceId: input["spaceId"], path: input["path"], disposition: input["disposition"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 503],
            empty: false,
          },
          requestOptions,
        ),
    },
    icon: {
      upload: (input: IconUploadInput, requestOptions?: RequestOptions) =>
        request<IconUploadOutput>(
          {
            method: "POST",
            path: `/icons`,
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 503],
            empty: false,
            binaryBody: true,
          },
          requestOptions,
        ),
    },
    files: {
      list: (input: FilesListInput, requestOptions?: RequestOptions) =>
        request<FilesListOutput>(
          {
            method: "GET",
            path: `/files`,
            query: {
              source: input["source"],
              spaceId: input["spaceId"],
              folder: input["folder"],
              cursor: input["cursor"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 503],
            empty: false,
          },
          requestOptions,
        ),
      read: (input: FilesReadInput, requestOptions?: RequestOptions) =>
        request<FilesReadOutput>(
          {
            method: "GET",
            path: `/files/content`,
            query: { source: input["source"], spaceId: input["spaceId"], path: input["path"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 503],
            empty: false,
          },
          requestOptions,
        ),
      delete: (input: FilesDeleteInput, requestOptions?: RequestOptions) =>
        request<FilesDeleteOutput>(
          {
            method: "DELETE",
            path: `/files`,
            query: { source: input["source"], spaceId: input["spaceId"], path: input["path"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 403, 404, 503],
            empty: true,
          },
          requestOptions,
        ),
    },
    agent: {
      list: (input: AgentListInput, requestOptions?: RequestOptions) =>
        request<AgentListOutput>(
          {
            method: "GET",
            path: `/agents`,
            query: {
              spaceId: input["spaceId"],
              isSubagent: input["isSubagent"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: AgentGetInput, requestOptions?: RequestOptions) =>
        request<AgentGetOutput>(
          {
            method: "GET",
            path: `/agents/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: AgentCreateInput, requestOptions?: RequestOptions) =>
        request<AgentCreateOutput>(
          {
            method: "POST",
            path: `/agents`,
            body: {
              ownerSpaceId: input["ownerSpaceId"],
              name: input["name"],
              description: input["description"],
              isSubagent: input["isSubagent"],
              settings: input["settings"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: AgentUpdateInput, requestOptions?: RequestOptions) =>
        request<AgentUpdateOutput>(
          {
            method: "PATCH",
            path: `/agents/${encodeURIComponent(input.id)}`,
            body: {
              name: input["name"],
              description: input["description"],
              icon: input["icon"],
              isSubagent: input["isSubagent"],
              settings: input["settings"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: AgentArchiveInput, requestOptions?: RequestOptions) =>
        request<AgentArchiveOutput>(
          {
            method: "DELETE",
            path: `/agents/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      transferOwnership: (input: AgentTransferOwnershipInput, requestOptions?: RequestOptions) =>
        request<AgentTransferOwnershipOutput>(
          {
            method: "POST",
            path: `/agents/${encodeURIComponent(input.id)}/transferOwnership`,
            body: { spaceId: input["spaceId"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    app: {
      list: (input: AppListInput, requestOptions?: RequestOptions) =>
        request<AppListOutput>(
          {
            method: "GET",
            path: `/apps`,
            query: {
              spaceId: input["spaceId"],
              connected: input["connected"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: AppGetInput, requestOptions?: RequestOptions) =>
        request<AppGetOutput>(
          {
            method: "GET",
            path: `/apps/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: AppCreateInput, requestOptions?: RequestOptions) =>
        request<AppCreateOutput>(
          {
            method: "POST",
            path: `/apps`,
            body: {
              name: input["name"],
              description: input["description"],
              icon: input["icon"],
              requiredCredentials: input["requiredCredentials"],
              environment: input["environment"],
              skills: input["skills"],
              mcps: input["mcps"],
              dependsOn: input["dependsOn"],
              webhooks: input["webhooks"],
              slug: input["slug"],
              ownerSpaceId: input["ownerSpaceId"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: AppUpdateInput, requestOptions?: RequestOptions) =>
        request<AppUpdateOutput>(
          {
            method: "PATCH",
            path: `/apps/${encodeURIComponent(input.id)}`,
            body: {
              requiredCredentials: input["requiredCredentials"],
              environment: input["environment"],
              skills: input["skills"],
              mcps: input["mcps"],
              dependsOn: input["dependsOn"],
              webhooks: input["webhooks"],
              name: input["name"],
              description: input["description"],
              icon: input["icon"],
              expectedRevision: input["expectedRevision"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: AppArchiveInput, requestOptions?: RequestOptions) =>
        request<AppArchiveOutput>(
          {
            method: "DELETE",
            path: `/apps/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      transferOwnership: (input: AppTransferOwnershipInput, requestOptions?: RequestOptions) =>
        request<AppTransferOwnershipOutput>(
          {
            method: "POST",
            path: `/apps/${encodeURIComponent(input.id)}/transferOwnership`,
            body: { spaceId: input["spaceId"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "app-skills": {
      get: (input: AppSkillsGetInput, requestOptions?: RequestOptions) =>
        request<AppSkillsGetOutput>(
          {
            method: "GET",
            path: `/apps/${encodeURIComponent(input.idOrSlug)}/skills`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "app-profile": {
      list: (input: AppProfileListInput, requestOptions?: RequestOptions) =>
        request<AppProfileListOutput>(
          {
            method: "GET",
            path: `/app-profiles`,
            query: {
              appId: input["appId"],
              spaceId: input["spaceId"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: AppProfileGetInput, requestOptions?: RequestOptions) =>
        request<AppProfileGetOutput>(
          {
            method: "GET",
            path: `/app-profiles/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: AppProfileCreateInput, requestOptions?: RequestOptions) =>
        request<AppProfileCreateOutput>(
          {
            method: "POST",
            path: `/app-profiles`,
            body: {
              appId: input["appId"],
              name: input["name"],
              slug: input["slug"],
              kind: input["kind"],
              allSpaces: input["allSpaces"],
              spaceIds: input["spaceIds"],
              links: input["links"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: AppProfileUpdateInput, requestOptions?: RequestOptions) =>
        request<AppProfileUpdateOutput>(
          {
            method: "PATCH",
            path: `/app-profiles/${encodeURIComponent(input.id)}`,
            body: { name: input["name"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      access: (input: AppProfileAccessInput, requestOptions?: RequestOptions) =>
        request<AppProfileAccessOutput>(
          {
            method: "POST",
            path: `/app-profiles/${encodeURIComponent(input.id)}/access`,
            body: { add: input["add"], remove: input["remove"], allSpaces: input["allSpaces"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      link: (input: AppProfileLinkInput, requestOptions?: RequestOptions) =>
        request<AppProfileLinkOutput>(
          {
            method: "POST",
            path: `/app-profiles/${encodeURIComponent(input.id)}/link`,
            body: { appId: input["appId"], profileId: input["profileId"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      promote: (input: AppProfilePromoteInput, requestOptions?: RequestOptions) =>
        request<AppProfilePromoteOutput>(
          {
            method: "POST",
            path: `/app-profiles/${encodeURIComponent(input.id)}/promote`,
            body: { spaceId: input["spaceId"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "app-profile-reach": {
      "app-profile": {
        delete: (input: AppProfileReachAppProfileDeleteInput, requestOptions?: RequestOptions) =>
          request<AppProfileReachAppProfileDeleteOutput>(
            {
              method: "DELETE",
              path: `/app-profiles/${encodeURIComponent(input.id)}`,
              successStatus: 200,
              declaredStatuses: [401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
      session: {
        profiles: (input: AppProfileReachSessionProfilesInput, requestOptions?: RequestOptions) =>
          request<AppProfileReachSessionProfilesOutput>(
            {
              method: "GET",
              path: `/sessions/${encodeURIComponent(input.id)}/profiles`,
              successStatus: 200,
              declaredStatuses: [401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
      space: {
        profiles: (input: AppProfileReachSpaceProfilesInput, requestOptions?: RequestOptions) =>
          request<AppProfileReachSpaceProfilesOutput>(
            {
              method: "GET",
              path: `/spaces/${encodeURIComponent(input.id)}/profiles`,
              successStatus: 200,
              declaredStatuses: [401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
      app: {
        "request-connect": (input: AppProfileReachAppRequestConnectInput, requestOptions?: RequestOptions) =>
          request<AppProfileReachAppRequestConnectOutput>(
            {
              method: "GET",
              path: `/apps/${encodeURIComponent(input.app)}/request-connect`,
              successStatus: 200,
              declaredStatuses: [401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    "app-registry": {
      list: (input: AppRegistryListInput, requestOptions?: RequestOptions) =>
        request<AppRegistryListOutput>(
          {
            method: "GET",
            path: `/app-registry`,
            query: {
              search: input["search"],
              category: input["category"],
              slugs: input["slugs"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: AppRegistryGetInput, requestOptions?: RequestOptions) =>
        request<AppRegistryGetOutput>(
          {
            method: "GET",
            path: `/app-registry/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "app-tools": {
      get: (input: AppToolsGetInput, requestOptions?: RequestOptions) =>
        request<AppToolsGetOutput>(
          {
            method: "GET",
            path: `/app-registry/${encodeURIComponent(input.idOrSlug)}/tools`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "mcp-inspect": {
      mcp: {
        inspect: (input: McpInspectMcpInspectInput, requestOptions?: RequestOptions) =>
          request<McpInspectMcpInspectOutput>(
            {
              method: "POST",
              path: `/mcp/inspect`,
              body: { url: input["url"] },
              successStatus: 200,
              declaredStatuses: [401, 403],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    "agent-membership": {
      list: (input: AgentMembershipListInput, requestOptions?: RequestOptions) =>
        request<AgentMembershipListOutput>(
          {
            method: "GET",
            path: `/agent-memberships`,
            query: {
              spaceId: input["spaceId"],
              agentId: input["agentId"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: AgentMembershipCreateInput, requestOptions?: RequestOptions) =>
        request<AgentMembershipCreateOutput>(
          {
            method: "POST",
            path: `/agent-memberships`,
            body: { spaceId: input["spaceId"], agentId: input["agentId"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: AgentMembershipArchiveInput, requestOptions?: RequestOptions) =>
        request<AgentMembershipArchiveOutput>(
          {
            method: "DELETE",
            path: `/agent-memberships/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    session: {
      list: (input: SessionListInput, requestOptions?: RequestOptions) =>
        request<SessionListOutput>(
          {
            method: "GET",
            path: `/sessions`,
            query: {
              spaceId: input["spaceId"],
              createdBy: input["createdBy"],
              agentId: input["agentId"],
              origin: input["origin"],
              status: input["status"],
              search: input["search"],
              archived: input["archived"],
              orderBy: input["orderBy"],
              from: input["from"],
              to: input["to"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: SessionGetInput, requestOptions?: RequestOptions) =>
        request<SessionGetOutput>(
          {
            method: "GET",
            path: `/sessions/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: SessionCreateInput, requestOptions?: RequestOptions) =>
        request<SessionCreateOutput>(
          {
            method: "POST",
            path: `/sessions`,
            body: {
              id: input["id"],
              spaceId: input["spaceId"],
              message: input["message"],
              agentId: input["agentId"],
              defaultModels: input["defaultModels"],
              model: input["model"],
              hand: input["hand"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: SessionArchiveInput, requestOptions?: RequestOptions) =>
        request<SessionArchiveOutput>(
          {
            method: "DELETE",
            path: `/sessions/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    chat: {
      access: (input: ChatAccessInput, requestOptions?: RequestOptions) =>
        request<ChatAccessOutput>(
          {
            method: "POST",
            path: `/sessions/${encodeURIComponent(input.id)}/chat`,
            query: { unreachable: input["unreachable"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      messages: (input: ChatMessagesInput, requestOptions?: RequestOptions) =>
        request<ChatMessagesOutput>(
          {
            method: "GET",
            path: `/sessions/${encodeURIComponent(input.id)}/messages`,
            query: { limit: input["limit"], cursor: input["cursor"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 413, 503],
            empty: false,
          },
          requestOptions,
        ),
      retry: (input: ChatRetryInput, requestOptions?: RequestOptions) =>
        request<ChatRetryOutput>(
          {
            method: "POST",
            path: `/sessions/${encodeURIComponent(input.id)}/chat/retry`,
            body: { message: input["message"] },
            successStatus: 204,
            declaredStatuses: [401, 403, 404],
            empty: true,
          },
          requestOptions,
        ),
      state: (input: ChatStateInput, requestOptions?: RequestOptions) =>
        request<ChatStateOutput>(
          {
            method: "GET",
            path: `/sessions/${encodeURIComponent(input.id)}/state`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      retryHand: (input: ChatRetryHandInput, requestOptions?: RequestOptions) =>
        request<ChatRetryHandOutput>(
          {
            method: "POST",
            path: `/sessions/${encodeURIComponent(input.id)}/hand/retry`,
            successStatus: 204,
            declaredStatuses: [401, 403, 404],
            empty: true,
          },
          requestOptions,
        ),
      prepare: (input: ChatPrepareInput, requestOptions?: RequestOptions) =>
        request<ChatPrepareOutput>(
          {
            method: "POST",
            path: `/spaces/${encodeURIComponent(input.id)}/chat/prepare`,
            successStatus: 204,
            declaredStatuses: [401, 403, 404],
            empty: true,
          },
          requestOptions,
        ),
      models: (input: ChatModelsInput, requestOptions?: RequestOptions) =>
        request<ChatModelsOutput>(
          {
            method: "GET",
            path: `/sessions/${encodeURIComponent(input.id)}/models`,
            query: { spaceId: input["spaceId"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      hands: (input: ChatHandsInput, requestOptions?: RequestOptions) =>
        request<ChatHandsOutput>(
          {
            method: "GET",
            path: `/spaces/${encodeURIComponent(input.id)}/hands`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      setHand: (input: ChatSetHandInput, requestOptions?: RequestOptions) =>
        request<ChatSetHandOutput>(
          {
            method: "POST",
            path: `/sessions/${encodeURIComponent(input.id)}/hand`,
            body: { hand: input["hand"], files: input["files"], whenDeviceIsBack: input["whenDeviceIsBack"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      previewHand: (input: ChatPreviewHandInput, requestOptions?: RequestOptions) =>
        request<ChatPreviewHandOutput>(
          {
            method: "POST",
            path: `/sessions/${encodeURIComponent(input.id)}/hand/preview`,
            body: { hand: input["hand"], files: input["files"], whenDeviceIsBack: input["whenDeviceIsBack"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      cancelMove: (input: ChatCancelMoveInput, requestOptions?: RequestOptions) =>
        request<ChatCancelMoveOutput>(
          {
            method: "POST",
            path: `/sessions/${encodeURIComponent(input.id)}/hand/cancel`,
            body: { moveId: input["moveId"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    task: {
      list: (input: TaskListInput, requestOptions?: RequestOptions) =>
        request<TaskListOutput>(
          {
            method: "GET",
            path: `/tasks`,
            query: {
              spaceId: input["spaceId"],
              status: input["status"],
              includeDone: input["includeDone"],
              priority: input["priority"],
              agentId: input["agentId"],
              ownerId: input["ownerId"],
              search: input["search"],
              label: input["label"],
              humanReview: input["humanReview"],
              linkedTo: input["linkedTo"],
              parentId: input["parentId"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: TaskGetInput, requestOptions?: RequestOptions) =>
        request<TaskGetOutput>(
          {
            method: "GET",
            path: `/tasks/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: TaskCreateInput, requestOptions?: RequestOptions) =>
        request<TaskCreateOutput>(
          {
            method: "POST",
            path: `/tasks`,
            body: {
              spaceId: input["spaceId"],
              title: input["title"],
              description: input["description"],
              status: input["status"],
              priority: input["priority"],
              labels: input["labels"],
              links: input["links"],
              dueAt: input["dueAt"],
              agentId: input["agentId"],
              ownerId: input["ownerId"],
              parentId: input["parentId"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: TaskUpdateInput, requestOptions?: RequestOptions) =>
        request<TaskUpdateOutput>(
          {
            method: "PATCH",
            path: `/tasks/${encodeURIComponent(input.id)}`,
            body: {
              title: input["title"],
              description: input["description"],
              status: input["status"],
              priority: input["priority"],
              labels: input["labels"],
              dueAt: input["dueAt"],
              addLinks: input["addLinks"],
              removeLinks: input["removeLinks"],
              parentId: input["parentId"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: TaskArchiveInput, requestOptions?: RequestOptions) =>
        request<TaskArchiveOutput>(
          {
            method: "DELETE",
            path: `/tasks/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      assign: (input: TaskAssignInput, requestOptions?: RequestOptions) =>
        request<TaskAssignOutput>(
          {
            method: "POST",
            path: `/tasks/${encodeURIComponent(input.id)}/assign`,
            body: {
              agentId: input["agentId"],
              ownerId: input["ownerId"],
              spaceId: input["spaceId"],
              note: input["note"],
              start: input["start"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      start: (input: TaskStartInput, requestOptions?: RequestOptions) =>
        request<TaskStartOutput>(
          {
            method: "POST",
            path: `/tasks/${encodeURIComponent(input.id)}/start`,
            body: { mode: input["mode"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      review: (input: TaskReviewInput, requestOptions?: RequestOptions) =>
        request<TaskReviewOutput>(
          {
            method: "POST",
            path: `/tasks/${encodeURIComponent(input.id)}/review`,
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      finish: (input: TaskFinishInput, requestOptions?: RequestOptions) =>
        request<TaskFinishOutput>(
          {
            method: "POST",
            path: `/tasks/${encodeURIComponent(input.id)}/finish`,
            body: { note: input["note"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "task-comment": {
      create: (input: TaskCommentCreateInput, requestOptions?: RequestOptions) =>
        request<TaskCommentCreateOutput>(
          {
            method: "POST",
            path: `/task-comments`,
            body: { taskId: input["taskId"], body: input["body"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: TaskCommentUpdateInput, requestOptions?: RequestOptions) =>
        request<TaskCommentUpdateOutput>(
          {
            method: "PATCH",
            path: `/task-comments/${encodeURIComponent(input.id)}`,
            body: { body: input["body"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: TaskCommentArchiveInput, requestOptions?: RequestOptions) =>
        request<TaskCommentArchiveOutput>(
          {
            method: "DELETE",
            path: `/task-comments/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "template-catalog": {
      list: (requestOptions?: RequestOptions) =>
        request<TemplateCatalogListOutput>(
          { method: "GET", path: `/template-catalog`, successStatus: 200, declaredStatuses: [409], empty: false },
          requestOptions,
        ),
      get: (input: TemplateCatalogGetInput, requestOptions?: RequestOptions) =>
        request<TemplateCatalogGetOutput>(
          {
            method: "GET",
            path: `/template-catalog/${encodeURIComponent(input.slug)}`,
            successStatus: 200,
            declaredStatuses: [404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "template-install": {
      preview: (input: TemplateInstallPreviewInput, requestOptions?: RequestOptions) =>
        request<TemplateInstallPreviewOutput>(
          {
            method: "POST",
            path: `/template-install/preview`,
            body: {
              slug: input["slug"],
              destination: input["destination"],
              agents: input["agents"],
              names: input["names"],
              bindings: input["bindings"],
              chatOnly: input["chatOnly"],
              start: input["start"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      apply: (input: TemplateInstallApplyInput, requestOptions?: RequestOptions) =>
        request<TemplateInstallApplyOutput>(
          {
            method: "POST",
            path: `/template-install/apply`,
            body: {
              slug: input["slug"],
              destination: input["destination"],
              agents: input["agents"],
              names: input["names"],
              bindings: input["bindings"],
              chatOnly: input["chatOnly"],
              start: input["start"],
              digest: input["digest"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "task-activity": {
      list: (input: TaskActivityListInput, requestOptions?: RequestOptions) =>
        request<TaskActivityListOutput>(
          {
            method: "GET",
            path: `/task-activities`,
            query: { taskId: input["taskId"], page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
    },
    link: {
      session: {
        links: (input: LinkSessionLinksInput, requestOptions?: RequestOptions) =>
          request<LinkSessionLinksOutput>(
            {
              method: "GET",
              path: `/sessions/${encodeURIComponent(input.id)}/links`,
              successStatus: 200,
              declaredStatuses: [401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
        usage: (input: LinkSessionUsageInput, requestOptions?: RequestOptions) =>
          request<LinkSessionUsageOutput>(
            {
              method: "GET",
              path: `/sessions/${encodeURIComponent(input.id)}/usage`,
              successStatus: 200,
              declaredStatuses: [401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
        pullRequests: (input: LinkSessionPullRequestsInput, requestOptions?: RequestOptions) =>
          request<LinkSessionPullRequestsOutput>(
            {
              method: "GET",
              path: `/sessions/${encodeURIComponent(input.id)}/pull-requests`,
              successStatus: 200,
              declaredStatuses: [401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
      task: {
        pullRequests: (input: LinkTaskPullRequestsInput, requestOptions?: RequestOptions) =>
          request<LinkTaskPullRequestsOutput>(
            {
              method: "GET",
              path: `/tasks/${encodeURIComponent(input.id)}/pull-requests`,
              successStatus: 200,
              declaredStatuses: [401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    label: {
      list: (input: LabelListInput, requestOptions?: RequestOptions) =>
        request<LabelListOutput>(
          {
            method: "GET",
            path: `/labels`,
            query: { spaceId: input["spaceId"], page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: LabelCreateInput, requestOptions?: RequestOptions) =>
        request<LabelCreateOutput>(
          {
            method: "POST",
            path: `/labels`,
            body: { spaceId: input["spaceId"], name: input["name"], color: input["color"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: LabelUpdateInput, requestOptions?: RequestOptions) =>
        request<LabelUpdateOutput>(
          {
            method: "PATCH",
            path: `/labels/${encodeURIComponent(input.id)}`,
            body: { name: input["name"], color: input["color"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: LabelArchiveInput, requestOptions?: RequestOptions) =>
        request<LabelArchiveOutput>(
          {
            method: "DELETE",
            path: `/labels/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    view: {
      list: (input: ViewListInput, requestOptions?: RequestOptions) =>
        request<ViewListOutput>(
          {
            method: "GET",
            path: `/views`,
            query: { type: input["type"], spaceId: input["spaceId"], page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: ViewCreateInput, requestOptions?: RequestOptions) =>
        request<ViewCreateOutput>(
          {
            method: "POST",
            path: `/views`,
            body: {
              type: input["type"],
              spaceId: input["spaceId"],
              name: input["name"],
              shared: input["shared"],
              filters: input["filters"],
              display: input["display"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: ViewUpdateInput, requestOptions?: RequestOptions) =>
        request<ViewUpdateOutput>(
          {
            method: "PATCH",
            path: `/views/${encodeURIComponent(input.id)}`,
            body: {
              name: input["name"],
              shared: input["shared"],
              filters: input["filters"],
              display: input["display"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: ViewArchiveInput, requestOptions?: RequestOptions) =>
        request<ViewArchiveOutput>(
          {
            method: "DELETE",
            path: `/views/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    schedule: {
      list: (input: ScheduleListInput, requestOptions?: RequestOptions) =>
        request<ScheduleListOutput>(
          {
            method: "GET",
            path: `/schedules`,
            query: {
              spaceId: input["spaceId"],
              status: input["status"],
              search: input["search"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: ScheduleGetInput, requestOptions?: RequestOptions) =>
        request<ScheduleGetOutput>(
          {
            method: "GET",
            path: `/schedules/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: ScheduleCreateInput, requestOptions?: RequestOptions) =>
        request<ScheduleCreateOutput>(
          {
            method: "POST",
            path: `/schedules`,
            body: {
              spaceId: input["spaceId"],
              name: input["name"],
              slug: input["slug"],
              message: input["message"],
              when: input["when"],
              target: input["target"],
              agentId: input["agentId"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: ScheduleUpdateInput, requestOptions?: RequestOptions) =>
        request<ScheduleUpdateOutput>(
          {
            method: "PATCH",
            path: `/schedules/${encodeURIComponent(input.id)}`,
            body: {
              name: input["name"],
              message: input["message"],
              when: input["when"],
              target: input["target"],
              agentId: input["agentId"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: ScheduleArchiveInput, requestOptions?: RequestOptions) =>
        request<ScheduleArchiveOutput>(
          {
            method: "DELETE",
            path: `/schedules/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      pause: (input: SchedulePauseInput, requestOptions?: RequestOptions) =>
        request<SchedulePauseOutput>(
          {
            method: "POST",
            path: `/schedules/${encodeURIComponent(input.id)}/pause`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      resume: (input: ScheduleResumeInput, requestOptions?: RequestOptions) =>
        request<ScheduleResumeOutput>(
          {
            method: "POST",
            path: `/schedules/${encodeURIComponent(input.id)}/resume`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      run: (input: ScheduleRunInput, requestOptions?: RequestOptions) =>
        request<ScheduleRunOutput>(
          {
            method: "POST",
            path: `/schedules/${encodeURIComponent(input.id)}/run`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "schedule-run": {
      list: (input: ScheduleRunListInput, requestOptions?: RequestOptions) =>
        request<ScheduleRunListOutput>(
          {
            method: "GET",
            path: `/schedule-runs`,
            query: {
              scheduleId: input["scheduleId"],
              status: input["status"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
    },
    webhook: {
      list: (input: WebhookListInput, requestOptions?: RequestOptions) =>
        request<WebhookListOutput>(
          {
            method: "GET",
            path: `/webhooks`,
            query: { spaceId: input["spaceId"], page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: WebhookGetInput, requestOptions?: RequestOptions) =>
        request<WebhookGetOutput>(
          {
            method: "GET",
            path: `/webhooks/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: WebhookCreateInput, requestOptions?: RequestOptions) =>
        request<WebhookCreateOutput>(
          {
            method: "POST",
            path: `/webhooks`,
            body: {
              spaceId: input["spaceId"],
              source: input["source"],
              slug: input["slug"],
              agentId: input["agentId"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: WebhookUpdateInput, requestOptions?: RequestOptions) =>
        request<WebhookUpdateOutput>(
          {
            method: "PATCH",
            path: `/webhooks/${encodeURIComponent(input.id)}`,
            body: {
              name: input["name"],
              message: input["message"],
              parser: input["parser"],
              agentId: input["agentId"],
              fallbackUserId: input["fallbackUserId"],
              mode: input["mode"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: WebhookArchiveInput, requestOptions?: RequestOptions) =>
        request<WebhookArchiveOutput>(
          {
            method: "DELETE",
            path: `/webhooks/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      rotateUrl: (input: WebhookRotateUrlInput, requestOptions?: RequestOptions) =>
        request<WebhookRotateUrlOutput>(
          {
            method: "POST",
            path: `/webhooks/${encodeURIComponent(input.id)}/rotateUrl`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      setSigningSecret: (input: WebhookSetSigningSecretInput, requestOptions?: RequestOptions) =>
        request<WebhookSetSigningSecretOutput>(
          {
            method: "POST",
            path: `/webhooks/${encodeURIComponent(input.id)}/setSigningSecret`,
            body: { secret: input["secret"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      revealSigningSecret: (input: WebhookRevealSigningSecretInput, requestOptions?: RequestOptions) =>
        request<WebhookRevealSigningSecretOutput>(
          {
            method: "POST",
            path: `/webhooks/${encodeURIComponent(input.id)}/revealSigningSecret`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      test: (input: WebhookTestInput, requestOptions?: RequestOptions) =>
        request<WebhookTestOutput>(
          {
            method: "POST",
            path: `/webhooks/${encodeURIComponent(input.id)}/test`,
            body: { parser: input["parser"], requestIds: input["requestIds"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      replay: (input: WebhookReplayInput, requestOptions?: RequestOptions) =>
        request<WebhookReplayOutput>(
          {
            method: "POST",
            path: `/webhooks/${encodeURIComponent(input.id)}/replay`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      requestSetup: (input: WebhookRequestSetupInput, requestOptions?: RequestOptions) =>
        request<WebhookRequestSetupOutput>(
          {
            method: "POST",
            path: `/webhooks/${encodeURIComponent(input.id)}/requestSetup`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "webhook-request": {
      list: (input: WebhookRequestListInput, requestOptions?: RequestOptions) =>
        request<WebhookRequestListOutput>(
          {
            method: "GET",
            path: `/webhook-requests`,
            query: {
              webhookId: input["webhookId"],
              outcome: input["outcome"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: WebhookRequestGetInput, requestOptions?: RequestOptions) =>
        request<WebhookRequestGetOutput>(
          {
            method: "POST",
            path: `/webhook-requests/${encodeURIComponent(input.id)}/get`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    artifact: {
      list: (input: ArtifactListInput, requestOptions?: RequestOptions) =>
        request<ArtifactListOutput>(
          {
            method: "GET",
            path: `/artifacts`,
            query: { spaceId: input["spaceId"], page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: ArtifactGetInput, requestOptions?: RequestOptions) =>
        request<ArtifactGetOutput>(
          {
            method: "GET",
            path: `/artifacts/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: ArtifactUpdateInput, requestOptions?: RequestOptions) =>
        request<ArtifactUpdateOutput>(
          {
            method: "PATCH",
            path: `/artifacts/${encodeURIComponent(input.id)}`,
            body: { title: input["title"], name: input["name"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: ArtifactArchiveInput, requestOptions?: RequestOptions) =>
        request<ArtifactArchiveOutput>(
          {
            method: "DELETE",
            path: `/artifacts/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    credential: {
      list: (input: CredentialListInput, requestOptions?: RequestOptions) =>
        request<CredentialListOutput>(
          {
            method: "GET",
            path: `/credentials`,
            query: {
              owner: input["owner"],
              spaceId: input["spaceId"],
              type: input["type"],
              search: input["search"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: CredentialGetInput, requestOptions?: RequestOptions) =>
        request<CredentialGetOutput>(
          {
            method: "GET",
            path: `/credentials/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: CredentialCreateInput, requestOptions?: RequestOptions) =>
        request<CredentialCreateOutput>(
          {
            method: "POST",
            path: `/credentials`,
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: CredentialUpdateInput, requestOptions?: RequestOptions) =>
        request<CredentialUpdateOutput>(
          {
            method: "PATCH",
            path: `/credentials/${encodeURIComponent(input.id)}`,
            body: { name: input["name"], hosts: input["hosts"], delivery: input["delivery"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      rotate: (input: CredentialRotateInput, requestOptions?: RequestOptions) =>
        request<CredentialRotateOutput>(
          {
            method: "POST",
            path: `/credentials/${encodeURIComponent(input.id)}/rotate`,
            body: { value: input["value"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      move: (input: CredentialMoveInput, requestOptions?: RequestOptions) =>
        request<CredentialMoveOutput>(
          {
            method: "POST",
            path: `/credentials/${encodeURIComponent(input.id)}/move`,
            body: { owner: input["owner"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      copy: (input: CredentialCopyInput, requestOptions?: RequestOptions) =>
        request<CredentialCopyOutput>(
          {
            method: "POST",
            path: `/credentials/${encodeURIComponent(input.id)}/copy`,
            body: { owner: input["owner"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      remove: (input: CredentialRemoveInput, requestOptions?: RequestOptions) =>
        request<CredentialRemoveOutput>(
          {
            method: "POST",
            path: `/credentials/${encodeURIComponent(input.id)}/remove`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "credential-connect": {
      credential: {
        connect: (input: CredentialConnectCredentialConnectInput, requestOptions?: RequestOptions) =>
          request<CredentialConnectCredentialConnectOutput>(
            {
              method: "POST",
              path: `/credentials/connect`,
              body: {
                profileId: input["profileId"],
                item: input["item"],
                reconnect: input["reconnect"],
                returnTo: input["returnTo"],
              },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    "oauth-session": {
      get: (input: OauthSessionGetInput, requestOptions?: RequestOptions) =>
        request<OauthSessionGetOutput>(
          {
            method: "GET",
            path: `/oauth-sessions/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "oauth-app": {
      list: (input: OauthAppListInput, requestOptions?: RequestOptions) =>
        request<OauthAppListOutput>(
          {
            method: "GET",
            path: `/oauth-apps`,
            query: { page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: OauthAppGetInput, requestOptions?: RequestOptions) =>
        request<OauthAppGetOutput>(
          {
            method: "GET",
            path: `/oauth-apps/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: OauthAppCreateInput, requestOptions?: RequestOptions) =>
        request<OauthAppCreateOutput>(
          {
            method: "POST",
            path: `/oauth-apps`,
            body: {
              name: input["name"],
              clientId: input["clientId"],
              clientSecret: input["clientSecret"],
              scopes: input["scopes"],
              discovery: input["discovery"],
              authorizationEndpoint: input["authorizationEndpoint"],
              tokenEndpoint: input["tokenEndpoint"],
              tokenEndpointAuth: input["tokenEndpointAuth"],
              resource: input["resource"],
              authorizeParams: input["authorizeParams"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: OauthAppUpdateInput, requestOptions?: RequestOptions) =>
        request<OauthAppUpdateOutput>(
          {
            method: "PATCH",
            path: `/oauth-apps/${encodeURIComponent(input.id)}`,
            body: {
              name: input["name"],
              clientId: input["clientId"],
              clientSecret: input["clientSecret"],
              scopes: input["scopes"],
              discovery: input["discovery"],
              authorizationEndpoint: input["authorizationEndpoint"],
              tokenEndpoint: input["tokenEndpoint"],
              tokenEndpointAuth: input["tokenEndpointAuth"],
              resource: input["resource"],
              authorizeParams: input["authorizeParams"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: OauthAppArchiveInput, requestOptions?: RequestOptions) =>
        request<OauthAppArchiveOutput>(
          {
            method: "DELETE",
            path: `/oauth-apps/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "ren-inference": {
      signIn: {
        start: (input: RenInferenceSignInStartInput, requestOptions?: RequestOptions) =>
          request<RenInferenceSignInStartOutput>(
            {
              method: "POST",
              path: `/ren-inference/sign-in`,
              body: { provider: input["provider"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        complete: (input: RenInferenceSignInCompleteInput, requestOptions?: RequestOptions) =>
          request<RenInferenceSignInCompleteOutput>(
            {
              method: "POST",
              path: `/ren-inference/sign-in/${encodeURIComponent(input.id)}`,
              body: { provider: input["provider"], code: input["code"] },
              successStatus: 204,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: true,
            },
            requestOptions,
          ),
      },
      connection: {
        list: (requestOptions?: RequestOptions) =>
          request<RenInferenceConnectionListOutput>(
            {
              method: "GET",
              path: `/ren-inference/connections`,
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        rename: (input: RenInferenceConnectionRenameInput, requestOptions?: RequestOptions) =>
          request<RenInferenceConnectionRenameOutput>(
            {
              method: "PATCH",
              path: `/ren-inference/connections/${encodeURIComponent(input.id)}`,
              body: { label: input["label"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        remove: (input: RenInferenceConnectionRemoveInput, requestOptions?: RequestOptions) =>
          request<RenInferenceConnectionRemoveOutput>(
            {
              method: "DELETE",
              path: `/ren-inference/connections/${encodeURIComponent(input.id)}`,
              successStatus: 204,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: true,
            },
            requestOptions,
          ),
      },
      key: {
        list: (requestOptions?: RequestOptions) =>
          request<RenInferenceKeyListOutput>(
            {
              method: "GET",
              path: `/ren-inference/keys`,
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        usage: (input: RenInferenceKeyUsageInput, requestOptions?: RequestOptions) =>
          request<RenInferenceKeyUsageOutput>(
            {
              method: "GET",
              path: `/ren-inference/keys/usage`,
              query: { period: input["period"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        create: (input: RenInferenceKeyCreateInput, requestOptions?: RequestOptions) =>
          request<RenInferenceKeyCreateOutput>(
            {
              method: "POST",
              path: `/ren-inference/keys`,
              body: { name: input["name"], expiresIn: input["expiresIn"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        revoke: (input: RenInferenceKeyRevokeInput, requestOptions?: RequestOptions) =>
          request<RenInferenceKeyRevokeOutput>(
            {
              method: "DELETE",
              path: `/ren-inference/keys/${encodeURIComponent(input.id)}`,
              successStatus: 204,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: true,
            },
            requestOptions,
          ),
        secret: (input: RenInferenceKeySecretInput, requestOptions?: RequestOptions) =>
          request<RenInferenceKeySecretOutput>(
            {
              method: "GET",
              path: `/ren-inference/keys/${encodeURIComponent(input.id)}/secret`,
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
      },
      "harness-plan": (input: RenInferenceHarnessPlanInput, requestOptions?: RequestOptions) =>
        request<RenInferenceHarnessPlanOutput>(
          {
            method: "POST",
            path: `/ren-inference/harness-plans`,
            body: {
              harnessId: input["harnessId"],
              keyEnvVar: input["keyEnvVar"],
              withOptional: input["withOptional"],
              schemaVersions: input["schemaVersions"],
              supportedMutationKinds: input["supportedMutationKinds"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
    },
    provider: {
      list: (requestOptions?: RequestOptions) =>
        request<ProviderListOutput>(
          {
            method: "GET",
            path: `/providers`,
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: ProviderUpdateInput, requestOptions?: RequestOptions) =>
        request<ProviderUpdateOutput>(
          {
            method: "PATCH",
            path: `/providers/${encodeURIComponent(input.id)}`,
            body: { enabled: input["enabled"], method: input["method"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: true,
          },
          requestOptions,
        ),
      key: {
        save: (input: ProviderKeySaveInput, requestOptions?: RequestOptions) =>
          request<ProviderKeySaveOutput>(
            {
              method: "PUT",
              path: `/providers/${encodeURIComponent(input.id)}/key`,
              body: { fields: input["fields"] },
              successStatus: 204,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: true,
            },
            requestOptions,
          ),
        remove: (input: ProviderKeyRemoveInput, requestOptions?: RequestOptions) =>
          request<ProviderKeyRemoveOutput>(
            {
              method: "DELETE",
              path: `/providers/${encodeURIComponent(input.id)}/key`,
              successStatus: 204,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: true,
            },
            requestOptions,
          ),
      },
      models: {
        list: (input: ProviderModelsListInput, requestOptions?: RequestOptions) =>
          request<ProviderModelsListOutput>(
            {
              method: "GET",
              path: `/providers/${encodeURIComponent(input.id)}/models`,
              query: { method: input["method"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        update: (input: ProviderModelsUpdateInput, requestOptions?: RequestOptions) =>
          request<ProviderModelsUpdateOutput>(
            {
              method: "PATCH",
              path: `/providers/${encodeURIComponent(input.id)}/models`,
              body: { models: input["models"] },
              successStatus: 204,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: true,
            },
            requestOptions,
          ),
      },
      choices: (input: ProviderChoicesInput, requestOptions?: RequestOptions) =>
        request<ProviderChoicesOutput>(
          {
            method: "GET",
            path: `/model-choices`,
            query: { operation: input["operation"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      defaults: {
        list: (requestOptions?: RequestOptions) =>
          request<ProviderDefaultsListOutput>(
            {
              method: "GET",
              path: `/model-defaults`,
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        set: (input: ProviderDefaultsSetInput, requestOptions?: RequestOptions) =>
          request<ProviderDefaultsSetOutput>(
            {
              method: "PUT",
              path: `/model-defaults/${encodeURIComponent(input.operation)}`,
              body: { model: input["model"] },
              successStatus: 204,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: true,
            },
            requestOptions,
          ),
      },
    },
    limits: {
      get: (input: LimitsGetInput, requestOptions?: RequestOptions) =>
        request<LimitsGetOutput>(
          {
            method: "GET",
            path: `/sessions/${encodeURIComponent(input.id)}/limits`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    billing: {
      get: (requestOptions?: RequestOptions) =>
        request<BillingGetOutput>(
          {
            method: "GET",
            path: `/billing`,
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      plan: {
        list: (requestOptions?: RequestOptions) =>
          request<BillingPlanListOutput>(
            {
              method: "GET",
              path: `/billing/plans`,
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
      },
      invoice: {
        list: (input: BillingInvoiceListInput, requestOptions?: RequestOptions) =>
          request<BillingInvoiceListOutput>(
            {
              method: "GET",
              path: `/billing/invoices`,
              query: { page: input["page"], perPage: input["perPage"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        url: (input: BillingInvoiceUrlInput, requestOptions?: RequestOptions) =>
          request<BillingInvoiceUrlOutput>(
            {
              method: "GET",
              path: `/billing/invoices/${encodeURIComponent(input.id)}/url`,
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
      },
      subscribe: (input: BillingSubscribeInput, requestOptions?: RequestOptions) =>
        request<BillingSubscribeOutput>(
          {
            method: "POST",
            path: `/billing/subscribe`,
            body: { plan: input["plan"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      "change-plan": (input: BillingChangePlanInput, requestOptions?: RequestOptions) =>
        request<BillingChangePlanOutput>(
          {
            method: "POST",
            path: `/billing/change-plan`,
            body: { plan: input["plan"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: true,
          },
          requestOptions,
        ),
      cancel: (requestOptions?: RequestOptions) =>
        request<BillingCancelOutput>(
          {
            method: "POST",
            path: `/billing/cancel`,
            successStatus: 204,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: true,
          },
          requestOptions,
        ),
      portal: (requestOptions?: RequestOptions) =>
        request<BillingPortalOutput>(
          {
            method: "POST",
            path: `/billing/portal`,
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
    },
    onboarding: {
      get: (requestOptions?: RequestOptions) =>
        request<OnboardingGetOutput>(
          { method: "GET", path: `/onboarding`, successStatus: 200, declaredStatuses: [401, 403], empty: false },
          requestOptions,
        ),
      complete: (input: OnboardingCompleteInput, requestOptions?: RequestOptions) =>
        request<OnboardingCompleteOutput>(
          {
            method: "POST",
            path: `/onboarding/complete`,
            body: { step: input["step"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      dismiss: (input: OnboardingDismissInput, requestOptions?: RequestOptions) =>
        request<OnboardingDismissOutput>(
          {
            method: "POST",
            path: `/onboarding/dismiss`,
            body: { checklist: input["checklist"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
    },
    "channel-install": {
      list: (input: ChannelInstallListInput, requestOptions?: RequestOptions) =>
        request<ChannelInstallListOutput>(
          {
            method: "GET",
            path: `/channel-installs`,
            query: { page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: ChannelInstallUpdateInput, requestOptions?: RequestOptions) =>
        request<ChannelInstallUpdateOutput>(
          {
            method: "PATCH",
            path: `/channel-installs/${encodeURIComponent(input.id)}`,
            body: { defaultSpaceId: input["defaultSpaceId"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      remove: (input: ChannelInstallRemoveInput, requestOptions?: RequestOptions) =>
        request<ChannelInstallRemoveOutput>(
          {
            method: "POST",
            path: `/channel-installs/${encodeURIComponent(input.id)}/remove`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "channel-mapping": {
      list: (input: ChannelMappingListInput, requestOptions?: RequestOptions) =>
        request<ChannelMappingListOutput>(
          {
            method: "GET",
            path: `/channel-mappings`,
            query: {
              installId: input["installId"],
              spaceId: input["spaceId"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: ChannelMappingCreateInput, requestOptions?: RequestOptions) =>
        request<ChannelMappingCreateOutput>(
          {
            method: "POST",
            path: `/channel-mappings`,
            body: {
              installId: input["installId"],
              place: input["place"],
              spaceId: input["spaceId"],
              agentId: input["agentId"],
              fallback: input["fallback"],
              fallbackUserId: input["fallbackUserId"],
              triggers: input["triggers"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      remove: (input: ChannelMappingRemoveInput, requestOptions?: RequestOptions) =>
        request<ChannelMappingRemoveOutput>(
          {
            method: "POST",
            path: `/channel-mappings/${encodeURIComponent(input.id)}/remove`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "channel-connect": {
      "channel-provider": {
        list: (requestOptions?: RequestOptions) =>
          request<ChannelConnectChannelProviderListOutput>(
            {
              method: "GET",
              path: `/channel-providers`,
              successStatus: 200,
              declaredStatuses: [401, 403],
              empty: false,
            },
            requestOptions,
          ),
      },
      "channel-install": {
        start: (input: ChannelConnectChannelInstallStartInput, requestOptions?: RequestOptions) =>
          request<ChannelConnectChannelInstallStartOutput>(
            {
              method: "POST",
              path: `/channel-installs/start`,
              body: { provider: input["provider"], existing: input["existing"], workspace: input["workspace"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409],
              empty: false,
            },
            requestOptions,
          ),
        "request-connect": (input: ChannelConnectChannelInstallRequestConnectInput, requestOptions?: RequestOptions) =>
          request<ChannelConnectChannelInstallRequestConnectOutput>(
            {
              method: "POST",
              path: `/channel-installs/request-connect`,
              body: { provider: input["provider"], agentId: input["agentId"], triggers: input["triggers"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
      "channel-place": {
        list: (input: ChannelConnectChannelPlaceListInput, requestOptions?: RequestOptions) =>
          request<ChannelConnectChannelPlaceListOutput>(
            {
              method: "GET",
              path: `/channel-places`,
              query: { installId: input["installId"], page: input["page"], pageSize: input["pageSize"] },
              successStatus: 200,
              declaredStatuses: [401, 403, 404, 503],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    "github-account": {
      get: (requestOptions?: RequestOptions) =>
        request<GithubAccountGetOutput>(
          { method: "GET", path: `/me/github`, successStatus: 200, declaredStatuses: [401], empty: false },
          requestOptions,
        ),
      unlink: (requestOptions?: RequestOptions) =>
        request<GithubAccountUnlinkOutput>(
          { method: "DELETE", path: `/me/github`, successStatus: 204, declaredStatuses: [401, 403, 409], empty: true },
          requestOptions,
        ),
    },
    "github-member": {
      list: (input: GithubMemberListInput, requestOptions?: RequestOptions) =>
        request<GithubMemberListOutput>(
          {
            method: "GET",
            path: `/github/members`,
            query: { page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
    },
    repository: {
      list: (requestOptions?: RequestOptions) =>
        request<RepositoryListOutput>(
          { method: "GET", path: `/repositories`, successStatus: 200, declaredStatuses: [401, 403, 503], empty: false },
          requestOptions,
        ),
    },
    "sign-in": {
      "sign-in-provider": {
        list: (requestOptions?: RequestOptions) =>
          request<SignInSignInProviderListOutput>(
            { method: "GET", path: `/sign-in-providers`, successStatus: 200, declaredStatuses: [], empty: false },
            requestOptions,
          ),
      },
    },
    infra: {
      pull: (input?: InfraPullInput, requestOptions?: RequestOptions) =>
        request<InfraPullOutput>(
          {
            method: "POST",
            path: `/infra/pull`,
            body: { spec: input?.["spec"], bindings: input?.["bindings"], lock: input?.["lock"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403],
            empty: false,
          },
          requestOptions,
        ),
      plan: (input: InfraPlanInput, requestOptions?: RequestOptions) =>
        request<InfraPlanOutput>(
          {
            method: "POST",
            path: `/infra/plan`,
            body: { spec: input["spec"], bindings: input["bindings"], lock: input["lock"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      apply: (input: InfraApplyInput, requestOptions?: RequestOptions) =>
        request<InfraApplyOutput>(
          {
            method: "POST",
            path: `/infra/apply`,
            body: {
              spec: input["spec"],
              bindings: input["bindings"],
              lock: input["lock"],
              digest: input["digest"],
              force: input["force"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    insights: {
      query: (input: InsightsQueryInput, requestOptions?: RequestOptions) =>
        request<InsightsQueryOutput>(
          {
            method: "GET",
            path: `/insights`,
            query: {
              spaceId: input["spaceId"],
              from: input["from"],
              to: input["to"],
              timezone: input["timezone"],
              groupBy: input["groupBy"],
              userId: input["userId"],
              agent: input["agent"],
              model: input["model"],
              payer: input["payer"],
              kind: input["kind"],
              type: input["type"],
              orderBy: input["orderBy"],
              limit: input["limit"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    feedback: {
      report: (input: FeedbackReportInput, requestOptions?: RequestOptions) =>
        request<FeedbackReportOutput>(
          {
            method: "POST",
            path: `/feedback`,
            body: { message: input["message"] },
            successStatus: 204,
            declaredStatuses: [401, 403, 503],
            empty: true,
          },
          requestOptions,
        ),
    },
  }
}

function appendQuery(params: URLSearchParams, key: string, value: unknown): void {
  if (value === undefined) return
  if (value === null) {
    params.append(key, "null")
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) appendQuery(params, key, item)
    return
  }
  if (typeof value === "object") {
    for (const [child, item] of Object.entries(value)) appendQuery(params, `${key}[${child}]`, item)
    return
  }
  params.append(key, String(value))
}

async function json(response: Response): Promise<unknown> {
  if (!isContentType(response, "application/json") && !response.headers.get("content-type")?.includes("+json")) {
    try {
      await response.body?.cancel()
    } catch {}
    throw new ClientError("UnsupportedContentType", { detail: response.headers.get("content-type") })
  }
  let text: string
  try {
    text = await response.text()
  } catch (cause) {
    throw new ClientError("Transport", { cause })
  }
  if (text === "") throw new ClientError("MalformedResponse")
  try {
    return JSON.parse(text)
  } catch (cause) {
    throw new ClientError("MalformedResponse", { cause })
  }
}

type DeclaredErrorBody = {
  readonly _tag?: string
  readonly message?: string
  readonly data?: { readonly message?: string }
}

/** Throw declared error bodies as Errors. The body's fields stay on the error, so narrowing on `_tag` or `name` still works. */
function declared(body: DeclaredErrorBody) {
  const error = Object.assign(new Error(body.message ?? body.data?.message), body)
  if (body._tag) error.name = body._tag
  return error
}

function isContentType(response: Response, expected: string) {
  return response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() === expected
}
