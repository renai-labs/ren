import { queryOptions, mutationOptions } from "@tanstack/react-query"
import type {
  Ren,
  InvitationPreviewInput,
  SpaceListInput,
  SpaceGetInput,
  SpaceCreateInput,
  SpaceUpdateInput,
  SpaceArchiveInput,
  SpaceShutdownInput,
  SpaceBrainPreviewInput,
  SpaceBrainChangeInput,
  SpaceMemberListInput,
  SpaceMemberCreateInput,
  SpaceMemberArchiveInput,
  SpaceJoinRequestListInput,
  SpaceJoinRequestCreateInput,
  SpaceJoinRequestApproveInput,
  SpaceJoinRequestDeclineInput,
  SpaceJoinRequestCancelInput,
  SpaceInviteLinkGetInput,
  SpaceInviteLinkResetInput,
  JoinLinkPreviewInput,
  JoinLinkAcceptInput,
  OrganizationInviteLinkCreateInput,
  OrganizationInviteLinkRevokeInput,
  OrganizationJoinLinkPreviewInput,
  OrganizationJoinLinkAcceptInput,
  MachineTemplateListInput,
  MachineTemplateGetInput,
  MachineTemplateCreateInput,
  MachineTemplateUpdateInput,
  MachineTemplateArchiveInput,
  MachineTemplateRetryBuildInput,
  MachineTemplateAffectedSpacesInput,
  MachineTemplatePreviewUpdateInput,
  DeviceListInput,
  DeviceGetInput,
  DeviceUpdateInput,
  DeviceArchiveInput,
  DevicePairingFindInput,
  DevicePairingApproveInput,
  DevicePairingDenyInput,
  DevicePairingStartStartInput,
  DevicePairingStartClaimInput,
  DevicePairingStartProgramInput,
  SpaceSettingsGetInput,
  SpaceSettingsUpdateInput,
  OrganizationSettingsGetInput,
  OrganizationSettingsUpdateInput,
  MemoryListInput,
  MemoryReadInput,
  MemoryWriteInput,
  MemoryEditInput,
  MemoryDeleteInput,
  DriveStartUploadInput,
  DriveDownloadInput,
  IconUploadInput,
  FilesListInput,
  FilesReadInput,
  FilesDeleteInput,
  AgentListInput,
  AgentGetInput,
  AgentCreateInput,
  AgentUpdateInput,
  AgentArchiveInput,
  AgentTransferOwnershipInput,
  AppListInput,
  AppGetInput,
  AppCreateInput,
  AppUpdateInput,
  AppArchiveInput,
  AppTransferOwnershipInput,
  AppSkillsGetInput,
  AppProfileListInput,
  AppProfileGetInput,
  AppProfileCreateInput,
  AppProfileUpdateInput,
  AppProfileAccessInput,
  AppProfileLinkInput,
  AppProfilePromoteInput,
  AppProfileReachAppProfileDeleteInput,
  AppProfileReachSessionProfilesInput,
  AppProfileReachSpaceProfilesInput,
  AppProfileReachAppRequestConnectInput,
  AppRegistryListInput,
  AppRegistryGetInput,
  AppToolsGetInput,
  McpInspectMcpInspectInput,
  AgentMembershipListInput,
  AgentMembershipCreateInput,
  AgentMembershipArchiveInput,
  SessionListInput,
  SessionGetInput,
  SessionCreateInput,
  SessionArchiveInput,
  ChatAccessInput,
  ChatMessagesInput,
  ChatRetryInput,
  ChatStateInput,
  ChatRetryHandInput,
  ChatPrepareInput,
  ChatModelsInput,
  ChatHandsInput,
  ChatSetHandInput,
  ChatPreviewHandInput,
  ChatCancelMoveInput,
  TaskListInput,
  TaskGetInput,
  TaskCreateInput,
  TaskUpdateInput,
  TaskArchiveInput,
  TaskAssignInput,
  TaskStartInput,
  TaskReviewInput,
  TaskFinishInput,
  TaskCommentCreateInput,
  TaskCommentUpdateInput,
  TaskCommentArchiveInput,
  TemplateCatalogGetInput,
  TemplateInstallPreviewInput,
  TemplateInstallApplyInput,
  TaskActivityListInput,
  LinkSessionLinksInput,
  LinkSessionUsageInput,
  LinkSessionPullRequestsInput,
  LinkTaskPullRequestsInput,
  LabelListInput,
  LabelCreateInput,
  LabelUpdateInput,
  LabelArchiveInput,
  ViewListInput,
  ViewCreateInput,
  ViewUpdateInput,
  ViewArchiveInput,
  ScheduleListInput,
  ScheduleGetInput,
  ScheduleCreateInput,
  ScheduleUpdateInput,
  ScheduleArchiveInput,
  SchedulePauseInput,
  ScheduleResumeInput,
  ScheduleRunInput,
  ScheduleRunListInput,
  WebhookListInput,
  WebhookGetInput,
  WebhookCreateInput,
  WebhookUpdateInput,
  WebhookArchiveInput,
  WebhookRotateUrlInput,
  WebhookSetSigningSecretInput,
  WebhookRevealSigningSecretInput,
  WebhookTestInput,
  WebhookReplayInput,
  WebhookRequestSetupInput,
  WebhookRequestListInput,
  WebhookRequestGetInput,
  ArtifactListInput,
  ArtifactGetInput,
  ArtifactUpdateInput,
  ArtifactArchiveInput,
  CredentialListInput,
  CredentialGetInput,
  CredentialCreateInput,
  CredentialUpdateInput,
  CredentialRotateInput,
  CredentialMoveInput,
  CredentialCopyInput,
  CredentialRemoveInput,
  CredentialConnectCredentialConnectInput,
  OauthSessionGetInput,
  OauthAppListInput,
  OauthAppGetInput,
  OauthAppCreateInput,
  OauthAppUpdateInput,
  OauthAppArchiveInput,
  RenInferenceSignInStartInput,
  RenInferenceSignInCompleteInput,
  RenInferenceConnectionRenameInput,
  RenInferenceConnectionRemoveInput,
  RenInferenceKeyUsageInput,
  RenInferenceKeyCreateInput,
  RenInferenceKeyRevokeInput,
  RenInferenceKeySecretInput,
  RenInferenceHarnessPlanInput,
  ProviderUpdateInput,
  ProviderKeySaveInput,
  ProviderKeyRemoveInput,
  ProviderModelsListInput,
  ProviderChoicesInput,
  ProviderDefaultsSetInput,
  ProviderModelsUpdateInput,
  LimitsGetInput,
  BillingInvoiceListInput,
  BillingInvoiceUrlInput,
  BillingSubscribeInput,
  BillingChangePlanInput,
  OnboardingCompleteInput,
  OnboardingDismissInput,
  ChannelInstallListInput,
  ChannelInstallUpdateInput,
  ChannelInstallRemoveInput,
  ChannelMappingListInput,
  ChannelMappingCreateInput,
  ChannelMappingRemoveInput,
  ChannelConnectChannelInstallStartInput,
  ChannelConnectChannelInstallRequestConnectInput,
  ChannelConnectChannelPlaceListInput,
  GithubMemberListInput,
  InfraPullInput,
  InfraPlanInput,
  InfraApplyInput,
  InsightsQueryInput,
  FeedbackReportInput,
} from "../../generated/index.js"

export function make(client: ReturnType<typeof Ren.make>) {
  return {
    health: {
      get: {
        queryKey: () => ["health", "get"] as const,
        queryOptions: () =>
          queryOptions({
            queryKey: ["health", "get"] as const,
            queryFn: (context) => client["health"]["get"]({ signal: context.signal }),
          }),
      },
    },
    me: {
      get: {
        queryKey: () => ["me", "get"] as const,
        queryOptions: () =>
          queryOptions({
            queryKey: ["me", "get"] as const,
            queryFn: (context) => client["me"]["get"]({ signal: context.signal }),
          }),
      },
      requestDeletion: {
        mutationKey: () => ["me", "requestDeletion"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["me", "requestDeletion"] as const,
            mutationFn: () => client["me"]["requestDeletion"](),
          }),
      },
    },
    invitation: {
      preview: {
        queryKey: (input?: InvitationPreviewInput) =>
          input === undefined ? (["invitation", "preview"] as const) : (["invitation", "preview", input] as const),
        queryOptions: (input: InvitationPreviewInput) =>
          queryOptions({
            queryKey: ["invitation", "preview", input] as const,
            queryFn: (context) => client["invitation"]["preview"](input, { signal: context.signal }),
          }),
      },
    },
    space: {
      list: {
        queryKey: (input?: SpaceListInput) =>
          input === undefined ? (["space", "list"] as const) : (["space", "list", input] as const),
        queryOptions: (input: SpaceListInput) =>
          queryOptions({
            queryKey: ["space", "list", input] as const,
            queryFn: (context) => client["space"]["list"](input, { signal: context.signal }),
          }),
      },
      get: {
        queryKey: (input?: SpaceGetInput) =>
          input === undefined ? (["space", "get"] as const) : (["space", "get", input] as const),
        queryOptions: (input: SpaceGetInput) =>
          queryOptions({
            queryKey: ["space", "get", input] as const,
            queryFn: (context) => client["space"]["get"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["space", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["space", "create"] as const,
            mutationFn: (input: SpaceCreateInput) => client["space"]["create"](input),
          }),
      },
      update: {
        mutationKey: () => ["space", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["space", "update"] as const,
            mutationFn: (input: SpaceUpdateInput) => client["space"]["update"](input),
          }),
      },
      archive: {
        mutationKey: () => ["space", "archive"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["space", "archive"] as const,
            mutationFn: (input: SpaceArchiveInput) => client["space"]["archive"](input),
          }),
      },
      shutdown: {
        mutationKey: () => ["space", "shutdown"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["space", "shutdown"] as const,
            mutationFn: (input: SpaceShutdownInput) => client["space"]["shutdown"](input),
          }),
      },
    },
    "space-brain": {
      preview: {
        queryKey: (input?: SpaceBrainPreviewInput) =>
          input === undefined ? (["space-brain", "preview"] as const) : (["space-brain", "preview", input] as const),
        queryOptions: (input: SpaceBrainPreviewInput) =>
          queryOptions({
            queryKey: ["space-brain", "preview", input] as const,
            queryFn: (context) => client["space-brain"]["preview"](input, { signal: context.signal }),
          }),
      },
      change: {
        mutationKey: () => ["space-brain", "change"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["space-brain", "change"] as const,
            mutationFn: (input: SpaceBrainChangeInput) => client["space-brain"]["change"](input),
          }),
      },
    },
    "space-member": {
      list: {
        queryKey: (input?: SpaceMemberListInput) =>
          input === undefined ? (["space-member", "list"] as const) : (["space-member", "list", input] as const),
        queryOptions: (input: SpaceMemberListInput) =>
          queryOptions({
            queryKey: ["space-member", "list", input] as const,
            queryFn: (context) => client["space-member"]["list"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["space-member", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["space-member", "create"] as const,
            mutationFn: (input: SpaceMemberCreateInput) => client["space-member"]["create"](input),
          }),
      },
      archive: {
        mutationKey: () => ["space-member", "archive"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["space-member", "archive"] as const,
            mutationFn: (input: SpaceMemberArchiveInput) => client["space-member"]["archive"](input),
          }),
      },
    },
    "space-join-request": {
      list: {
        queryKey: (input?: SpaceJoinRequestListInput) =>
          input === undefined
            ? (["space-join-request", "list"] as const)
            : (["space-join-request", "list", input] as const),
        queryOptions: (input: SpaceJoinRequestListInput) =>
          queryOptions({
            queryKey: ["space-join-request", "list", input] as const,
            queryFn: (context) => client["space-join-request"]["list"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["space-join-request", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["space-join-request", "create"] as const,
            mutationFn: (input: SpaceJoinRequestCreateInput) => client["space-join-request"]["create"](input),
          }),
      },
      approve: {
        mutationKey: () => ["space-join-request", "approve"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["space-join-request", "approve"] as const,
            mutationFn: (input: SpaceJoinRequestApproveInput) => client["space-join-request"]["approve"](input),
          }),
      },
      decline: {
        mutationKey: () => ["space-join-request", "decline"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["space-join-request", "decline"] as const,
            mutationFn: (input: SpaceJoinRequestDeclineInput) => client["space-join-request"]["decline"](input),
          }),
      },
      cancel: {
        mutationKey: () => ["space-join-request", "cancel"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["space-join-request", "cancel"] as const,
            mutationFn: (input: SpaceJoinRequestCancelInput) => client["space-join-request"]["cancel"](input),
          }),
      },
    },
    "space-invite-link": {
      get: {
        queryKey: (input?: SpaceInviteLinkGetInput) =>
          input === undefined
            ? (["space-invite-link", "get"] as const)
            : (["space-invite-link", "get", input] as const),
        queryOptions: (input: SpaceInviteLinkGetInput) =>
          queryOptions({
            queryKey: ["space-invite-link", "get", input] as const,
            queryFn: (context) => client["space-invite-link"]["get"](input, { signal: context.signal }),
          }),
      },
      reset: {
        mutationKey: () => ["space-invite-link", "reset"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["space-invite-link", "reset"] as const,
            mutationFn: (input: SpaceInviteLinkResetInput) => client["space-invite-link"]["reset"](input),
          }),
      },
    },
    "join-link": {
      preview: {
        queryKey: (input?: JoinLinkPreviewInput) =>
          input === undefined ? (["join-link", "preview"] as const) : (["join-link", "preview", input] as const),
        queryOptions: (input: JoinLinkPreviewInput) =>
          queryOptions({
            queryKey: ["join-link", "preview", input] as const,
            queryFn: (context) => client["join-link"]["preview"](input, { signal: context.signal }),
          }),
      },
      accept: {
        mutationKey: () => ["join-link", "accept"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["join-link", "accept"] as const,
            mutationFn: (input: JoinLinkAcceptInput) => client["join-link"]["accept"](input),
          }),
      },
    },
    "organization-invite-link": {
      create: {
        mutationKey: () => ["organization-invite-link", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["organization-invite-link", "create"] as const,
            mutationFn: (input: OrganizationInviteLinkCreateInput) =>
              client["organization-invite-link"]["create"](input),
          }),
      },
      list: {
        queryKey: () => ["organization-invite-link", "list"] as const,
        queryOptions: () =>
          queryOptions({
            queryKey: ["organization-invite-link", "list"] as const,
            queryFn: (context) => client["organization-invite-link"]["list"]({ signal: context.signal }),
          }),
      },
      revoke: {
        mutationKey: () => ["organization-invite-link", "revoke"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["organization-invite-link", "revoke"] as const,
            mutationFn: (input: OrganizationInviteLinkRevokeInput) =>
              client["organization-invite-link"]["revoke"](input),
          }),
      },
    },
    "organization-join-link": {
      preview: {
        queryKey: (input?: OrganizationJoinLinkPreviewInput) =>
          input === undefined
            ? (["organization-join-link", "preview"] as const)
            : (["organization-join-link", "preview", input] as const),
        queryOptions: (input: OrganizationJoinLinkPreviewInput) =>
          queryOptions({
            queryKey: ["organization-join-link", "preview", input] as const,
            queryFn: (context) => client["organization-join-link"]["preview"](input, { signal: context.signal }),
          }),
      },
      accept: {
        mutationKey: () => ["organization-join-link", "accept"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["organization-join-link", "accept"] as const,
            mutationFn: (input: OrganizationJoinLinkAcceptInput) => client["organization-join-link"]["accept"](input),
          }),
      },
    },
    "machine-template": {
      list: {
        queryKey: (input?: MachineTemplateListInput) =>
          input === undefined
            ? (["machine-template", "list"] as const)
            : (["machine-template", "list", input] as const),
        queryOptions: (input: MachineTemplateListInput) =>
          queryOptions({
            queryKey: ["machine-template", "list", input] as const,
            queryFn: (context) => client["machine-template"]["list"](input, { signal: context.signal }),
          }),
      },
      get: {
        queryKey: (input?: MachineTemplateGetInput) =>
          input === undefined ? (["machine-template", "get"] as const) : (["machine-template", "get", input] as const),
        queryOptions: (input: MachineTemplateGetInput) =>
          queryOptions({
            queryKey: ["machine-template", "get", input] as const,
            queryFn: (context) => client["machine-template"]["get"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["machine-template", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["machine-template", "create"] as const,
            mutationFn: (input: MachineTemplateCreateInput) => client["machine-template"]["create"](input),
          }),
      },
      update: {
        mutationKey: () => ["machine-template", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["machine-template", "update"] as const,
            mutationFn: (input: MachineTemplateUpdateInput) => client["machine-template"]["update"](input),
          }),
      },
      archive: {
        mutationKey: () => ["machine-template", "archive"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["machine-template", "archive"] as const,
            mutationFn: (input: MachineTemplateArchiveInput) => client["machine-template"]["archive"](input),
          }),
      },
      retryBuild: {
        mutationKey: () => ["machine-template", "retryBuild"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["machine-template", "retryBuild"] as const,
            mutationFn: (input: MachineTemplateRetryBuildInput) => client["machine-template"]["retryBuild"](input),
          }),
      },
      affectedSpaces: {
        mutationKey: () => ["machine-template", "affectedSpaces"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["machine-template", "affectedSpaces"] as const,
            mutationFn: (input: MachineTemplateAffectedSpacesInput) =>
              client["machine-template"]["affectedSpaces"](input),
          }),
      },
    },
    machineTemplatePreview: {
      update: {
        mutationKey: () => ["machineTemplatePreview", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["machineTemplatePreview", "update"] as const,
            mutationFn: (input: MachineTemplatePreviewUpdateInput) => client["machineTemplatePreview"]["update"](input),
          }),
      },
    },
    machineProvider: {
      list: {
        queryKey: () => ["machineProvider", "list"] as const,
        queryOptions: () =>
          queryOptions({
            queryKey: ["machineProvider", "list"] as const,
            queryFn: (context) => client["machineProvider"]["list"]({ signal: context.signal }),
          }),
      },
      brains: {
        queryKey: () => ["machineProvider", "brains"] as const,
        queryOptions: () =>
          queryOptions({
            queryKey: ["machineProvider", "brains"] as const,
            queryFn: (context) => client["machineProvider"]["brains"]({ signal: context.signal }),
          }),
      },
    },
    device: {
      list: {
        queryKey: (input?: DeviceListInput) =>
          input === undefined ? (["device", "list"] as const) : (["device", "list", input] as const),
        queryOptions: (input: DeviceListInput) =>
          queryOptions({
            queryKey: ["device", "list", input] as const,
            queryFn: (context) => client["device"]["list"](input, { signal: context.signal }),
          }),
      },
      get: {
        queryKey: (input?: DeviceGetInput) =>
          input === undefined ? (["device", "get"] as const) : (["device", "get", input] as const),
        queryOptions: (input: DeviceGetInput) =>
          queryOptions({
            queryKey: ["device", "get", input] as const,
            queryFn: (context) => client["device"]["get"](input, { signal: context.signal }),
          }),
      },
      update: {
        mutationKey: () => ["device", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["device", "update"] as const,
            mutationFn: (input: DeviceUpdateInput) => client["device"]["update"](input),
          }),
      },
      archive: {
        mutationKey: () => ["device", "archive"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["device", "archive"] as const,
            mutationFn: (input: DeviceArchiveInput) => client["device"]["archive"](input),
          }),
      },
    },
    devicePairing: {
      find: {
        mutationKey: () => ["devicePairing", "find"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["devicePairing", "find"] as const,
            mutationFn: (input: DevicePairingFindInput) => client["devicePairing"]["find"](input),
          }),
      },
      approve: {
        mutationKey: () => ["devicePairing", "approve"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["devicePairing", "approve"] as const,
            mutationFn: (input: DevicePairingApproveInput) => client["devicePairing"]["approve"](input),
          }),
      },
      deny: {
        mutationKey: () => ["devicePairing", "deny"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["devicePairing", "deny"] as const,
            mutationFn: (input: DevicePairingDenyInput) => client["devicePairing"]["deny"](input),
          }),
      },
    },
    devicePairingStart: {
      start: {
        mutationKey: () => ["devicePairingStart", "start"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["devicePairingStart", "start"] as const,
            mutationFn: (input: DevicePairingStartStartInput) => client["devicePairingStart"]["start"](input),
          }),
      },
      claim: {
        mutationKey: () => ["devicePairingStart", "claim"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["devicePairingStart", "claim"] as const,
            mutationFn: (input: DevicePairingStartClaimInput) => client["devicePairingStart"]["claim"](input),
          }),
      },
      program: {
        queryKey: (input?: DevicePairingStartProgramInput) =>
          input === undefined
            ? (["devicePairingStart", "program"] as const)
            : (["devicePairingStart", "program", input] as const),
        queryOptions: (input: DevicePairingStartProgramInput) =>
          queryOptions({
            queryKey: ["devicePairingStart", "program", input] as const,
            queryFn: (context) => client["devicePairingStart"]["program"](input, { signal: context.signal }),
          }),
      },
    },
    "space-settings": {
      get: {
        queryKey: (input?: SpaceSettingsGetInput) =>
          input === undefined ? (["space-settings", "get"] as const) : (["space-settings", "get", input] as const),
        queryOptions: (input: SpaceSettingsGetInput) =>
          queryOptions({
            queryKey: ["space-settings", "get", input] as const,
            queryFn: (context) => client["space-settings"]["get"](input, { signal: context.signal }),
          }),
      },
      update: {
        mutationKey: () => ["space-settings", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["space-settings", "update"] as const,
            mutationFn: (input: SpaceSettingsUpdateInput) => client["space-settings"]["update"](input),
          }),
      },
    },
    "organization-settings": {
      get: {
        queryKey: (input?: OrganizationSettingsGetInput) =>
          input === undefined
            ? (["organization-settings", "get"] as const)
            : (["organization-settings", "get", input] as const),
        queryOptions: (input: OrganizationSettingsGetInput) =>
          queryOptions({
            queryKey: ["organization-settings", "get", input] as const,
            queryFn: (context) => client["organization-settings"]["get"](input, { signal: context.signal }),
          }),
      },
      update: {
        mutationKey: () => ["organization-settings", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["organization-settings", "update"] as const,
            mutationFn: (input: OrganizationSettingsUpdateInput) => client["organization-settings"]["update"](input),
          }),
      },
    },
    memory: {
      list: {
        queryKey: (input?: MemoryListInput) =>
          input === undefined ? (["memory", "list"] as const) : (["memory", "list", input] as const),
        queryOptions: (input?: MemoryListInput) =>
          queryOptions({
            queryKey: ["memory", "list", input] as const,
            queryFn: (context) => client["memory"]["list"](input, { signal: context.signal }),
          }),
      },
      read: {
        queryKey: (input?: MemoryReadInput) =>
          input === undefined ? (["memory", "read"] as const) : (["memory", "read", input] as const),
        queryOptions: (input: MemoryReadInput) =>
          queryOptions({
            queryKey: ["memory", "read", input] as const,
            queryFn: (context) => client["memory"]["read"](input, { signal: context.signal }),
          }),
      },
      write: {
        mutationKey: () => ["memory", "write"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["memory", "write"] as const,
            mutationFn: (input: MemoryWriteInput) => client["memory"]["write"](input),
          }),
      },
      edit: {
        mutationKey: () => ["memory", "edit"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["memory", "edit"] as const,
            mutationFn: (input: MemoryEditInput) => client["memory"]["edit"](input),
          }),
      },
      delete: {
        mutationKey: () => ["memory", "delete"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["memory", "delete"] as const,
            mutationFn: (input: MemoryDeleteInput) => client["memory"]["delete"](input),
          }),
      },
    },
    drive: {
      startUpload: {
        mutationKey: () => ["drive", "startUpload"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["drive", "startUpload"] as const,
            mutationFn: (input: DriveStartUploadInput) => client["drive"]["startUpload"](input),
          }),
      },
      download: {
        queryKey: (input?: DriveDownloadInput) =>
          input === undefined ? (["drive", "download"] as const) : (["drive", "download", input] as const),
        queryOptions: (input: DriveDownloadInput) =>
          queryOptions({
            queryKey: ["drive", "download", input] as const,
            queryFn: (context) => client["drive"]["download"](input, { signal: context.signal }),
          }),
      },
    },
    icon: {
      upload: {
        mutationKey: () => ["icon", "upload"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["icon", "upload"] as const,
            mutationFn: (input: IconUploadInput) => client["icon"]["upload"](input),
          }),
      },
    },
    files: {
      list: {
        queryKey: (input?: FilesListInput) =>
          input === undefined ? (["files", "list"] as const) : (["files", "list", input] as const),
        queryOptions: (input: FilesListInput) =>
          queryOptions({
            queryKey: ["files", "list", input] as const,
            queryFn: (context) => client["files"]["list"](input, { signal: context.signal }),
          }),
      },
      read: {
        queryKey: (input?: FilesReadInput) =>
          input === undefined ? (["files", "read"] as const) : (["files", "read", input] as const),
        queryOptions: (input: FilesReadInput) =>
          queryOptions({
            queryKey: ["files", "read", input] as const,
            queryFn: (context) => client["files"]["read"](input, { signal: context.signal }),
          }),
      },
      delete: {
        mutationKey: () => ["files", "delete"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["files", "delete"] as const,
            mutationFn: (input: FilesDeleteInput) => client["files"]["delete"](input),
          }),
      },
    },
    agent: {
      list: {
        queryKey: (input?: AgentListInput) =>
          input === undefined ? (["agent", "list"] as const) : (["agent", "list", input] as const),
        queryOptions: (input: AgentListInput) =>
          queryOptions({
            queryKey: ["agent", "list", input] as const,
            queryFn: (context) => client["agent"]["list"](input, { signal: context.signal }),
          }),
      },
      get: {
        queryKey: (input?: AgentGetInput) =>
          input === undefined ? (["agent", "get"] as const) : (["agent", "get", input] as const),
        queryOptions: (input: AgentGetInput) =>
          queryOptions({
            queryKey: ["agent", "get", input] as const,
            queryFn: (context) => client["agent"]["get"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["agent", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["agent", "create"] as const,
            mutationFn: (input: AgentCreateInput) => client["agent"]["create"](input),
          }),
      },
      update: {
        mutationKey: () => ["agent", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["agent", "update"] as const,
            mutationFn: (input: AgentUpdateInput) => client["agent"]["update"](input),
          }),
      },
      archive: {
        mutationKey: () => ["agent", "archive"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["agent", "archive"] as const,
            mutationFn: (input: AgentArchiveInput) => client["agent"]["archive"](input),
          }),
      },
      transferOwnership: {
        mutationKey: () => ["agent", "transferOwnership"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["agent", "transferOwnership"] as const,
            mutationFn: (input: AgentTransferOwnershipInput) => client["agent"]["transferOwnership"](input),
          }),
      },
    },
    app: {
      list: {
        queryKey: (input?: AppListInput) =>
          input === undefined ? (["app", "list"] as const) : (["app", "list", input] as const),
        queryOptions: (input: AppListInput) =>
          queryOptions({
            queryKey: ["app", "list", input] as const,
            queryFn: (context) => client["app"]["list"](input, { signal: context.signal }),
          }),
      },
      get: {
        queryKey: (input?: AppGetInput) =>
          input === undefined ? (["app", "get"] as const) : (["app", "get", input] as const),
        queryOptions: (input: AppGetInput) =>
          queryOptions({
            queryKey: ["app", "get", input] as const,
            queryFn: (context) => client["app"]["get"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["app", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["app", "create"] as const,
            mutationFn: (input: AppCreateInput) => client["app"]["create"](input),
          }),
      },
      update: {
        mutationKey: () => ["app", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["app", "update"] as const,
            mutationFn: (input: AppUpdateInput) => client["app"]["update"](input),
          }),
      },
      archive: {
        mutationKey: () => ["app", "archive"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["app", "archive"] as const,
            mutationFn: (input: AppArchiveInput) => client["app"]["archive"](input),
          }),
      },
      transferOwnership: {
        mutationKey: () => ["app", "transferOwnership"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["app", "transferOwnership"] as const,
            mutationFn: (input: AppTransferOwnershipInput) => client["app"]["transferOwnership"](input),
          }),
      },
    },
    "app-skills": {
      get: {
        queryKey: (input?: AppSkillsGetInput) =>
          input === undefined ? (["app-skills", "get"] as const) : (["app-skills", "get", input] as const),
        queryOptions: (input: AppSkillsGetInput) =>
          queryOptions({
            queryKey: ["app-skills", "get", input] as const,
            queryFn: (context) => client["app-skills"]["get"](input, { signal: context.signal }),
          }),
      },
    },
    "app-profile": {
      list: {
        queryKey: (input?: AppProfileListInput) =>
          input === undefined ? (["app-profile", "list"] as const) : (["app-profile", "list", input] as const),
        queryOptions: (input: AppProfileListInput) =>
          queryOptions({
            queryKey: ["app-profile", "list", input] as const,
            queryFn: (context) => client["app-profile"]["list"](input, { signal: context.signal }),
          }),
      },
      get: {
        queryKey: (input?: AppProfileGetInput) =>
          input === undefined ? (["app-profile", "get"] as const) : (["app-profile", "get", input] as const),
        queryOptions: (input: AppProfileGetInput) =>
          queryOptions({
            queryKey: ["app-profile", "get", input] as const,
            queryFn: (context) => client["app-profile"]["get"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["app-profile", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["app-profile", "create"] as const,
            mutationFn: (input: AppProfileCreateInput) => client["app-profile"]["create"](input),
          }),
      },
      update: {
        mutationKey: () => ["app-profile", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["app-profile", "update"] as const,
            mutationFn: (input: AppProfileUpdateInput) => client["app-profile"]["update"](input),
          }),
      },
      access: {
        mutationKey: () => ["app-profile", "access"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["app-profile", "access"] as const,
            mutationFn: (input: AppProfileAccessInput) => client["app-profile"]["access"](input),
          }),
      },
      link: {
        mutationKey: () => ["app-profile", "link"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["app-profile", "link"] as const,
            mutationFn: (input: AppProfileLinkInput) => client["app-profile"]["link"](input),
          }),
      },
      promote: {
        mutationKey: () => ["app-profile", "promote"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["app-profile", "promote"] as const,
            mutationFn: (input: AppProfilePromoteInput) => client["app-profile"]["promote"](input),
          }),
      },
    },
    "app-profile-reach": {
      "app-profile": {
        delete: {
          mutationKey: () => ["app-profile-reach", "app-profile", "delete"] as const,
          mutationOptions: () =>
            mutationOptions({
              mutationKey: ["app-profile-reach", "app-profile", "delete"] as const,
              mutationFn: (input: AppProfileReachAppProfileDeleteInput) =>
                client["app-profile-reach"]["app-profile"]["delete"](input),
            }),
        },
      },
      session: {
        profiles: {
          queryKey: (input?: AppProfileReachSessionProfilesInput) =>
            input === undefined
              ? (["app-profile-reach", "session", "profiles"] as const)
              : (["app-profile-reach", "session", "profiles", input] as const),
          queryOptions: (input: AppProfileReachSessionProfilesInput) =>
            queryOptions({
              queryKey: ["app-profile-reach", "session", "profiles", input] as const,
              queryFn: (context) =>
                client["app-profile-reach"]["session"]["profiles"](input, { signal: context.signal }),
            }),
        },
      },
      space: {
        profiles: {
          queryKey: (input?: AppProfileReachSpaceProfilesInput) =>
            input === undefined
              ? (["app-profile-reach", "space", "profiles"] as const)
              : (["app-profile-reach", "space", "profiles", input] as const),
          queryOptions: (input: AppProfileReachSpaceProfilesInput) =>
            queryOptions({
              queryKey: ["app-profile-reach", "space", "profiles", input] as const,
              queryFn: (context) => client["app-profile-reach"]["space"]["profiles"](input, { signal: context.signal }),
            }),
        },
      },
      app: {
        "request-connect": {
          queryKey: (input?: AppProfileReachAppRequestConnectInput) =>
            input === undefined
              ? (["app-profile-reach", "app", "request-connect"] as const)
              : (["app-profile-reach", "app", "request-connect", input] as const),
          queryOptions: (input: AppProfileReachAppRequestConnectInput) =>
            queryOptions({
              queryKey: ["app-profile-reach", "app", "request-connect", input] as const,
              queryFn: (context) =>
                client["app-profile-reach"]["app"]["request-connect"](input, { signal: context.signal }),
            }),
        },
      },
    },
    "app-registry": {
      list: {
        queryKey: (input?: AppRegistryListInput) =>
          input === undefined ? (["app-registry", "list"] as const) : (["app-registry", "list", input] as const),
        queryOptions: (input: AppRegistryListInput) =>
          queryOptions({
            queryKey: ["app-registry", "list", input] as const,
            queryFn: (context) => client["app-registry"]["list"](input, { signal: context.signal }),
          }),
      },
      get: {
        queryKey: (input?: AppRegistryGetInput) =>
          input === undefined ? (["app-registry", "get"] as const) : (["app-registry", "get", input] as const),
        queryOptions: (input: AppRegistryGetInput) =>
          queryOptions({
            queryKey: ["app-registry", "get", input] as const,
            queryFn: (context) => client["app-registry"]["get"](input, { signal: context.signal }),
          }),
      },
    },
    "app-tools": {
      get: {
        queryKey: (input?: AppToolsGetInput) =>
          input === undefined ? (["app-tools", "get"] as const) : (["app-tools", "get", input] as const),
        queryOptions: (input: AppToolsGetInput) =>
          queryOptions({
            queryKey: ["app-tools", "get", input] as const,
            queryFn: (context) => client["app-tools"]["get"](input, { signal: context.signal }),
          }),
      },
    },
    "mcp-inspect": {
      mcp: {
        inspect: {
          mutationKey: () => ["mcp-inspect", "mcp", "inspect"] as const,
          mutationOptions: () =>
            mutationOptions({
              mutationKey: ["mcp-inspect", "mcp", "inspect"] as const,
              mutationFn: (input: McpInspectMcpInspectInput) => client["mcp-inspect"]["mcp"]["inspect"](input),
            }),
        },
      },
    },
    "agent-membership": {
      list: {
        queryKey: (input?: AgentMembershipListInput) =>
          input === undefined
            ? (["agent-membership", "list"] as const)
            : (["agent-membership", "list", input] as const),
        queryOptions: (input: AgentMembershipListInput) =>
          queryOptions({
            queryKey: ["agent-membership", "list", input] as const,
            queryFn: (context) => client["agent-membership"]["list"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["agent-membership", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["agent-membership", "create"] as const,
            mutationFn: (input: AgentMembershipCreateInput) => client["agent-membership"]["create"](input),
          }),
      },
      archive: {
        mutationKey: () => ["agent-membership", "archive"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["agent-membership", "archive"] as const,
            mutationFn: (input: AgentMembershipArchiveInput) => client["agent-membership"]["archive"](input),
          }),
      },
    },
    session: {
      list: {
        queryKey: (input?: SessionListInput) =>
          input === undefined ? (["session", "list"] as const) : (["session", "list", input] as const),
        queryOptions: (input: SessionListInput) =>
          queryOptions({
            queryKey: ["session", "list", input] as const,
            queryFn: (context) => client["session"]["list"](input, { signal: context.signal }),
          }),
      },
      get: {
        queryKey: (input?: SessionGetInput) =>
          input === undefined ? (["session", "get"] as const) : (["session", "get", input] as const),
        queryOptions: (input: SessionGetInput) =>
          queryOptions({
            queryKey: ["session", "get", input] as const,
            queryFn: (context) => client["session"]["get"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["session", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["session", "create"] as const,
            mutationFn: (input: SessionCreateInput) => client["session"]["create"](input),
          }),
      },
      archive: {
        mutationKey: () => ["session", "archive"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["session", "archive"] as const,
            mutationFn: (input: SessionArchiveInput) => client["session"]["archive"](input),
          }),
      },
    },
    chat: {
      access: {
        mutationKey: () => ["chat", "access"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["chat", "access"] as const,
            mutationFn: (input: ChatAccessInput) => client["chat"]["access"](input),
          }),
      },
      messages: {
        queryKey: (input?: ChatMessagesInput) =>
          input === undefined ? (["chat", "messages"] as const) : (["chat", "messages", input] as const),
        queryOptions: (input: ChatMessagesInput) =>
          queryOptions({
            queryKey: ["chat", "messages", input] as const,
            queryFn: (context) => client["chat"]["messages"](input, { signal: context.signal }),
          }),
      },
      retry: {
        mutationKey: () => ["chat", "retry"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["chat", "retry"] as const,
            mutationFn: (input: ChatRetryInput) => client["chat"]["retry"](input),
          }),
      },
      state: {
        queryKey: (input?: ChatStateInput) =>
          input === undefined ? (["chat", "state"] as const) : (["chat", "state", input] as const),
        queryOptions: (input: ChatStateInput) =>
          queryOptions({
            queryKey: ["chat", "state", input] as const,
            queryFn: (context) => client["chat"]["state"](input, { signal: context.signal }),
          }),
      },
      retryHand: {
        mutationKey: () => ["chat", "retryHand"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["chat", "retryHand"] as const,
            mutationFn: (input: ChatRetryHandInput) => client["chat"]["retryHand"](input),
          }),
      },
      prepare: {
        mutationKey: () => ["chat", "prepare"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["chat", "prepare"] as const,
            mutationFn: (input: ChatPrepareInput) => client["chat"]["prepare"](input),
          }),
      },
      models: {
        queryKey: (input?: ChatModelsInput) =>
          input === undefined ? (["chat", "models"] as const) : (["chat", "models", input] as const),
        queryOptions: (input: ChatModelsInput) =>
          queryOptions({
            queryKey: ["chat", "models", input] as const,
            queryFn: (context) => client["chat"]["models"](input, { signal: context.signal }),
          }),
      },
      hands: {
        queryKey: (input?: ChatHandsInput) =>
          input === undefined ? (["chat", "hands"] as const) : (["chat", "hands", input] as const),
        queryOptions: (input: ChatHandsInput) =>
          queryOptions({
            queryKey: ["chat", "hands", input] as const,
            queryFn: (context) => client["chat"]["hands"](input, { signal: context.signal }),
          }),
      },
      setHand: {
        mutationKey: () => ["chat", "setHand"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["chat", "setHand"] as const,
            mutationFn: (input: ChatSetHandInput) => client["chat"]["setHand"](input),
          }),
      },
      previewHand: {
        mutationKey: () => ["chat", "previewHand"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["chat", "previewHand"] as const,
            mutationFn: (input: ChatPreviewHandInput) => client["chat"]["previewHand"](input),
          }),
      },
      cancelMove: {
        mutationKey: () => ["chat", "cancelMove"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["chat", "cancelMove"] as const,
            mutationFn: (input: ChatCancelMoveInput) => client["chat"]["cancelMove"](input),
          }),
      },
    },
    task: {
      list: {
        queryKey: (input?: TaskListInput) =>
          input === undefined ? (["task", "list"] as const) : (["task", "list", input] as const),
        queryOptions: (input: TaskListInput) =>
          queryOptions({
            queryKey: ["task", "list", input] as const,
            queryFn: (context) => client["task"]["list"](input, { signal: context.signal }),
          }),
      },
      get: {
        queryKey: (input?: TaskGetInput) =>
          input === undefined ? (["task", "get"] as const) : (["task", "get", input] as const),
        queryOptions: (input: TaskGetInput) =>
          queryOptions({
            queryKey: ["task", "get", input] as const,
            queryFn: (context) => client["task"]["get"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["task", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["task", "create"] as const,
            mutationFn: (input: TaskCreateInput) => client["task"]["create"](input),
          }),
      },
      update: {
        mutationKey: () => ["task", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["task", "update"] as const,
            mutationFn: (input: TaskUpdateInput) => client["task"]["update"](input),
          }),
      },
      archive: {
        mutationKey: () => ["task", "archive"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["task", "archive"] as const,
            mutationFn: (input: TaskArchiveInput) => client["task"]["archive"](input),
          }),
      },
      assign: {
        mutationKey: () => ["task", "assign"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["task", "assign"] as const,
            mutationFn: (input: TaskAssignInput) => client["task"]["assign"](input),
          }),
      },
      start: {
        mutationKey: () => ["task", "start"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["task", "start"] as const,
            mutationFn: (input: TaskStartInput) => client["task"]["start"](input),
          }),
      },
      review: {
        mutationKey: () => ["task", "review"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["task", "review"] as const,
            mutationFn: (input: TaskReviewInput) => client["task"]["review"](input),
          }),
      },
      finish: {
        mutationKey: () => ["task", "finish"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["task", "finish"] as const,
            mutationFn: (input: TaskFinishInput) => client["task"]["finish"](input),
          }),
      },
    },
    "task-comment": {
      create: {
        mutationKey: () => ["task-comment", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["task-comment", "create"] as const,
            mutationFn: (input: TaskCommentCreateInput) => client["task-comment"]["create"](input),
          }),
      },
      update: {
        mutationKey: () => ["task-comment", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["task-comment", "update"] as const,
            mutationFn: (input: TaskCommentUpdateInput) => client["task-comment"]["update"](input),
          }),
      },
      archive: {
        mutationKey: () => ["task-comment", "archive"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["task-comment", "archive"] as const,
            mutationFn: (input: TaskCommentArchiveInput) => client["task-comment"]["archive"](input),
          }),
      },
    },
    "template-catalog": {
      list: {
        queryKey: () => ["template-catalog", "list"] as const,
        queryOptions: () =>
          queryOptions({
            queryKey: ["template-catalog", "list"] as const,
            queryFn: (context) => client["template-catalog"]["list"]({ signal: context.signal }),
          }),
      },
      get: {
        queryKey: (input?: TemplateCatalogGetInput) =>
          input === undefined ? (["template-catalog", "get"] as const) : (["template-catalog", "get", input] as const),
        queryOptions: (input: TemplateCatalogGetInput) =>
          queryOptions({
            queryKey: ["template-catalog", "get", input] as const,
            queryFn: (context) => client["template-catalog"]["get"](input, { signal: context.signal }),
          }),
      },
    },
    "template-install": {
      preview: {
        mutationKey: () => ["template-install", "preview"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["template-install", "preview"] as const,
            mutationFn: (input: TemplateInstallPreviewInput) => client["template-install"]["preview"](input),
          }),
      },
      apply: {
        mutationKey: () => ["template-install", "apply"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["template-install", "apply"] as const,
            mutationFn: (input: TemplateInstallApplyInput) => client["template-install"]["apply"](input),
          }),
      },
    },
    "task-activity": {
      list: {
        queryKey: (input?: TaskActivityListInput) =>
          input === undefined ? (["task-activity", "list"] as const) : (["task-activity", "list", input] as const),
        queryOptions: (input: TaskActivityListInput) =>
          queryOptions({
            queryKey: ["task-activity", "list", input] as const,
            queryFn: (context) => client["task-activity"]["list"](input, { signal: context.signal }),
          }),
      },
    },
    link: {
      session: {
        links: {
          queryKey: (input?: LinkSessionLinksInput) =>
            input === undefined
              ? (["link", "session", "links"] as const)
              : (["link", "session", "links", input] as const),
          queryOptions: (input: LinkSessionLinksInput) =>
            queryOptions({
              queryKey: ["link", "session", "links", input] as const,
              queryFn: (context) => client["link"]["session"]["links"](input, { signal: context.signal }),
            }),
        },
        usage: {
          queryKey: (input?: LinkSessionUsageInput) =>
            input === undefined
              ? (["link", "session", "usage"] as const)
              : (["link", "session", "usage", input] as const),
          queryOptions: (input: LinkSessionUsageInput) =>
            queryOptions({
              queryKey: ["link", "session", "usage", input] as const,
              queryFn: (context) => client["link"]["session"]["usage"](input, { signal: context.signal }),
            }),
        },
        pullRequests: {
          queryKey: (input?: LinkSessionPullRequestsInput) =>
            input === undefined
              ? (["link", "session", "pullRequests"] as const)
              : (["link", "session", "pullRequests", input] as const),
          queryOptions: (input: LinkSessionPullRequestsInput) =>
            queryOptions({
              queryKey: ["link", "session", "pullRequests", input] as const,
              queryFn: (context) => client["link"]["session"]["pullRequests"](input, { signal: context.signal }),
            }),
        },
      },
      task: {
        pullRequests: {
          queryKey: (input?: LinkTaskPullRequestsInput) =>
            input === undefined
              ? (["link", "task", "pullRequests"] as const)
              : (["link", "task", "pullRequests", input] as const),
          queryOptions: (input: LinkTaskPullRequestsInput) =>
            queryOptions({
              queryKey: ["link", "task", "pullRequests", input] as const,
              queryFn: (context) => client["link"]["task"]["pullRequests"](input, { signal: context.signal }),
            }),
        },
      },
    },
    label: {
      list: {
        queryKey: (input?: LabelListInput) =>
          input === undefined ? (["label", "list"] as const) : (["label", "list", input] as const),
        queryOptions: (input: LabelListInput) =>
          queryOptions({
            queryKey: ["label", "list", input] as const,
            queryFn: (context) => client["label"]["list"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["label", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["label", "create"] as const,
            mutationFn: (input: LabelCreateInput) => client["label"]["create"](input),
          }),
      },
      update: {
        mutationKey: () => ["label", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["label", "update"] as const,
            mutationFn: (input: LabelUpdateInput) => client["label"]["update"](input),
          }),
      },
      archive: {
        mutationKey: () => ["label", "archive"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["label", "archive"] as const,
            mutationFn: (input: LabelArchiveInput) => client["label"]["archive"](input),
          }),
      },
    },
    view: {
      list: {
        queryKey: (input?: ViewListInput) =>
          input === undefined ? (["view", "list"] as const) : (["view", "list", input] as const),
        queryOptions: (input: ViewListInput) =>
          queryOptions({
            queryKey: ["view", "list", input] as const,
            queryFn: (context) => client["view"]["list"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["view", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["view", "create"] as const,
            mutationFn: (input: ViewCreateInput) => client["view"]["create"](input),
          }),
      },
      update: {
        mutationKey: () => ["view", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["view", "update"] as const,
            mutationFn: (input: ViewUpdateInput) => client["view"]["update"](input),
          }),
      },
      archive: {
        mutationKey: () => ["view", "archive"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["view", "archive"] as const,
            mutationFn: (input: ViewArchiveInput) => client["view"]["archive"](input),
          }),
      },
    },
    schedule: {
      list: {
        queryKey: (input?: ScheduleListInput) =>
          input === undefined ? (["schedule", "list"] as const) : (["schedule", "list", input] as const),
        queryOptions: (input: ScheduleListInput) =>
          queryOptions({
            queryKey: ["schedule", "list", input] as const,
            queryFn: (context) => client["schedule"]["list"](input, { signal: context.signal }),
          }),
      },
      get: {
        queryKey: (input?: ScheduleGetInput) =>
          input === undefined ? (["schedule", "get"] as const) : (["schedule", "get", input] as const),
        queryOptions: (input: ScheduleGetInput) =>
          queryOptions({
            queryKey: ["schedule", "get", input] as const,
            queryFn: (context) => client["schedule"]["get"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["schedule", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["schedule", "create"] as const,
            mutationFn: (input: ScheduleCreateInput) => client["schedule"]["create"](input),
          }),
      },
      update: {
        mutationKey: () => ["schedule", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["schedule", "update"] as const,
            mutationFn: (input: ScheduleUpdateInput) => client["schedule"]["update"](input),
          }),
      },
      archive: {
        mutationKey: () => ["schedule", "archive"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["schedule", "archive"] as const,
            mutationFn: (input: ScheduleArchiveInput) => client["schedule"]["archive"](input),
          }),
      },
      pause: {
        mutationKey: () => ["schedule", "pause"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["schedule", "pause"] as const,
            mutationFn: (input: SchedulePauseInput) => client["schedule"]["pause"](input),
          }),
      },
      resume: {
        mutationKey: () => ["schedule", "resume"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["schedule", "resume"] as const,
            mutationFn: (input: ScheduleResumeInput) => client["schedule"]["resume"](input),
          }),
      },
      run: {
        mutationKey: () => ["schedule", "run"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["schedule", "run"] as const,
            mutationFn: (input: ScheduleRunInput) => client["schedule"]["run"](input),
          }),
      },
    },
    "schedule-run": {
      list: {
        queryKey: (input?: ScheduleRunListInput) =>
          input === undefined ? (["schedule-run", "list"] as const) : (["schedule-run", "list", input] as const),
        queryOptions: (input: ScheduleRunListInput) =>
          queryOptions({
            queryKey: ["schedule-run", "list", input] as const,
            queryFn: (context) => client["schedule-run"]["list"](input, { signal: context.signal }),
          }),
      },
    },
    webhook: {
      list: {
        queryKey: (input?: WebhookListInput) =>
          input === undefined ? (["webhook", "list"] as const) : (["webhook", "list", input] as const),
        queryOptions: (input: WebhookListInput) =>
          queryOptions({
            queryKey: ["webhook", "list", input] as const,
            queryFn: (context) => client["webhook"]["list"](input, { signal: context.signal }),
          }),
      },
      get: {
        queryKey: (input?: WebhookGetInput) =>
          input === undefined ? (["webhook", "get"] as const) : (["webhook", "get", input] as const),
        queryOptions: (input: WebhookGetInput) =>
          queryOptions({
            queryKey: ["webhook", "get", input] as const,
            queryFn: (context) => client["webhook"]["get"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["webhook", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["webhook", "create"] as const,
            mutationFn: (input: WebhookCreateInput) => client["webhook"]["create"](input),
          }),
      },
      update: {
        mutationKey: () => ["webhook", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["webhook", "update"] as const,
            mutationFn: (input: WebhookUpdateInput) => client["webhook"]["update"](input),
          }),
      },
      archive: {
        mutationKey: () => ["webhook", "archive"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["webhook", "archive"] as const,
            mutationFn: (input: WebhookArchiveInput) => client["webhook"]["archive"](input),
          }),
      },
      rotateUrl: {
        mutationKey: () => ["webhook", "rotateUrl"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["webhook", "rotateUrl"] as const,
            mutationFn: (input: WebhookRotateUrlInput) => client["webhook"]["rotateUrl"](input),
          }),
      },
      setSigningSecret: {
        mutationKey: () => ["webhook", "setSigningSecret"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["webhook", "setSigningSecret"] as const,
            mutationFn: (input: WebhookSetSigningSecretInput) => client["webhook"]["setSigningSecret"](input),
          }),
      },
      revealSigningSecret: {
        mutationKey: () => ["webhook", "revealSigningSecret"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["webhook", "revealSigningSecret"] as const,
            mutationFn: (input: WebhookRevealSigningSecretInput) => client["webhook"]["revealSigningSecret"](input),
          }),
      },
      test: {
        mutationKey: () => ["webhook", "test"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["webhook", "test"] as const,
            mutationFn: (input: WebhookTestInput) => client["webhook"]["test"](input),
          }),
      },
      replay: {
        mutationKey: () => ["webhook", "replay"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["webhook", "replay"] as const,
            mutationFn: (input: WebhookReplayInput) => client["webhook"]["replay"](input),
          }),
      },
      requestSetup: {
        mutationKey: () => ["webhook", "requestSetup"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["webhook", "requestSetup"] as const,
            mutationFn: (input: WebhookRequestSetupInput) => client["webhook"]["requestSetup"](input),
          }),
      },
    },
    "webhook-request": {
      list: {
        queryKey: (input?: WebhookRequestListInput) =>
          input === undefined ? (["webhook-request", "list"] as const) : (["webhook-request", "list", input] as const),
        queryOptions: (input: WebhookRequestListInput) =>
          queryOptions({
            queryKey: ["webhook-request", "list", input] as const,
            queryFn: (context) => client["webhook-request"]["list"](input, { signal: context.signal }),
          }),
      },
      get: {
        mutationKey: () => ["webhook-request", "get"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["webhook-request", "get"] as const,
            mutationFn: (input: WebhookRequestGetInput) => client["webhook-request"]["get"](input),
          }),
      },
    },
    artifact: {
      list: {
        queryKey: (input?: ArtifactListInput) =>
          input === undefined ? (["artifact", "list"] as const) : (["artifact", "list", input] as const),
        queryOptions: (input: ArtifactListInput) =>
          queryOptions({
            queryKey: ["artifact", "list", input] as const,
            queryFn: (context) => client["artifact"]["list"](input, { signal: context.signal }),
          }),
      },
      get: {
        queryKey: (input?: ArtifactGetInput) =>
          input === undefined ? (["artifact", "get"] as const) : (["artifact", "get", input] as const),
        queryOptions: (input: ArtifactGetInput) =>
          queryOptions({
            queryKey: ["artifact", "get", input] as const,
            queryFn: (context) => client["artifact"]["get"](input, { signal: context.signal }),
          }),
      },
      update: {
        mutationKey: () => ["artifact", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["artifact", "update"] as const,
            mutationFn: (input: ArtifactUpdateInput) => client["artifact"]["update"](input),
          }),
      },
      archive: {
        mutationKey: () => ["artifact", "archive"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["artifact", "archive"] as const,
            mutationFn: (input: ArtifactArchiveInput) => client["artifact"]["archive"](input),
          }),
      },
    },
    credential: {
      list: {
        queryKey: (input?: CredentialListInput) =>
          input === undefined ? (["credential", "list"] as const) : (["credential", "list", input] as const),
        queryOptions: (input: CredentialListInput) =>
          queryOptions({
            queryKey: ["credential", "list", input] as const,
            queryFn: (context) => client["credential"]["list"](input, { signal: context.signal }),
          }),
      },
      get: {
        queryKey: (input?: CredentialGetInput) =>
          input === undefined ? (["credential", "get"] as const) : (["credential", "get", input] as const),
        queryOptions: (input: CredentialGetInput) =>
          queryOptions({
            queryKey: ["credential", "get", input] as const,
            queryFn: (context) => client["credential"]["get"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["credential", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["credential", "create"] as const,
            mutationFn: (input: CredentialCreateInput) => client["credential"]["create"](input),
          }),
      },
      update: {
        mutationKey: () => ["credential", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["credential", "update"] as const,
            mutationFn: (input: CredentialUpdateInput) => client["credential"]["update"](input),
          }),
      },
      rotate: {
        mutationKey: () => ["credential", "rotate"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["credential", "rotate"] as const,
            mutationFn: (input: CredentialRotateInput) => client["credential"]["rotate"](input),
          }),
      },
      move: {
        mutationKey: () => ["credential", "move"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["credential", "move"] as const,
            mutationFn: (input: CredentialMoveInput) => client["credential"]["move"](input),
          }),
      },
      copy: {
        mutationKey: () => ["credential", "copy"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["credential", "copy"] as const,
            mutationFn: (input: CredentialCopyInput) => client["credential"]["copy"](input),
          }),
      },
      remove: {
        mutationKey: () => ["credential", "remove"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["credential", "remove"] as const,
            mutationFn: (input: CredentialRemoveInput) => client["credential"]["remove"](input),
          }),
      },
    },
    "credential-connect": {
      credential: {
        connect: {
          mutationKey: () => ["credential-connect", "credential", "connect"] as const,
          mutationOptions: () =>
            mutationOptions({
              mutationKey: ["credential-connect", "credential", "connect"] as const,
              mutationFn: (input: CredentialConnectCredentialConnectInput) =>
                client["credential-connect"]["credential"]["connect"](input),
            }),
        },
      },
    },
    "oauth-session": {
      get: {
        queryKey: (input?: OauthSessionGetInput) =>
          input === undefined ? (["oauth-session", "get"] as const) : (["oauth-session", "get", input] as const),
        queryOptions: (input: OauthSessionGetInput) =>
          queryOptions({
            queryKey: ["oauth-session", "get", input] as const,
            queryFn: (context) => client["oauth-session"]["get"](input, { signal: context.signal }),
          }),
      },
    },
    "oauth-app": {
      list: {
        queryKey: (input?: OauthAppListInput) =>
          input === undefined ? (["oauth-app", "list"] as const) : (["oauth-app", "list", input] as const),
        queryOptions: (input: OauthAppListInput) =>
          queryOptions({
            queryKey: ["oauth-app", "list", input] as const,
            queryFn: (context) => client["oauth-app"]["list"](input, { signal: context.signal }),
          }),
      },
      get: {
        queryKey: (input?: OauthAppGetInput) =>
          input === undefined ? (["oauth-app", "get"] as const) : (["oauth-app", "get", input] as const),
        queryOptions: (input: OauthAppGetInput) =>
          queryOptions({
            queryKey: ["oauth-app", "get", input] as const,
            queryFn: (context) => client["oauth-app"]["get"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["oauth-app", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["oauth-app", "create"] as const,
            mutationFn: (input: OauthAppCreateInput) => client["oauth-app"]["create"](input),
          }),
      },
      update: {
        mutationKey: () => ["oauth-app", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["oauth-app", "update"] as const,
            mutationFn: (input: OauthAppUpdateInput) => client["oauth-app"]["update"](input),
          }),
      },
      archive: {
        mutationKey: () => ["oauth-app", "archive"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["oauth-app", "archive"] as const,
            mutationFn: (input: OauthAppArchiveInput) => client["oauth-app"]["archive"](input),
          }),
      },
    },
    "ren-inference": {
      signIn: {
        start: {
          mutationKey: () => ["ren-inference", "signIn", "start"] as const,
          mutationOptions: () =>
            mutationOptions({
              mutationKey: ["ren-inference", "signIn", "start"] as const,
              mutationFn: (input: RenInferenceSignInStartInput) => client["ren-inference"]["signIn"]["start"](input),
            }),
        },
        complete: {
          mutationKey: () => ["ren-inference", "signIn", "complete"] as const,
          mutationOptions: () =>
            mutationOptions({
              mutationKey: ["ren-inference", "signIn", "complete"] as const,
              mutationFn: (input: RenInferenceSignInCompleteInput) =>
                client["ren-inference"]["signIn"]["complete"](input),
            }),
        },
      },
      connection: {
        list: {
          queryKey: () => ["ren-inference", "connection", "list"] as const,
          queryOptions: () =>
            queryOptions({
              queryKey: ["ren-inference", "connection", "list"] as const,
              queryFn: (context) => client["ren-inference"]["connection"]["list"]({ signal: context.signal }),
            }),
        },
        rename: {
          mutationKey: () => ["ren-inference", "connection", "rename"] as const,
          mutationOptions: () =>
            mutationOptions({
              mutationKey: ["ren-inference", "connection", "rename"] as const,
              mutationFn: (input: RenInferenceConnectionRenameInput) =>
                client["ren-inference"]["connection"]["rename"](input),
            }),
        },
        remove: {
          mutationKey: () => ["ren-inference", "connection", "remove"] as const,
          mutationOptions: () =>
            mutationOptions({
              mutationKey: ["ren-inference", "connection", "remove"] as const,
              mutationFn: (input: RenInferenceConnectionRemoveInput) =>
                client["ren-inference"]["connection"]["remove"](input),
            }),
        },
      },
      key: {
        list: {
          queryKey: () => ["ren-inference", "key", "list"] as const,
          queryOptions: () =>
            queryOptions({
              queryKey: ["ren-inference", "key", "list"] as const,
              queryFn: (context) => client["ren-inference"]["key"]["list"]({ signal: context.signal }),
            }),
        },
        usage: {
          queryKey: (input?: RenInferenceKeyUsageInput) =>
            input === undefined
              ? (["ren-inference", "key", "usage"] as const)
              : (["ren-inference", "key", "usage", input] as const),
          queryOptions: (input: RenInferenceKeyUsageInput) =>
            queryOptions({
              queryKey: ["ren-inference", "key", "usage", input] as const,
              queryFn: (context) => client["ren-inference"]["key"]["usage"](input, { signal: context.signal }),
            }),
        },
        create: {
          mutationKey: () => ["ren-inference", "key", "create"] as const,
          mutationOptions: () =>
            mutationOptions({
              mutationKey: ["ren-inference", "key", "create"] as const,
              mutationFn: (input: RenInferenceKeyCreateInput) => client["ren-inference"]["key"]["create"](input),
            }),
        },
        revoke: {
          mutationKey: () => ["ren-inference", "key", "revoke"] as const,
          mutationOptions: () =>
            mutationOptions({
              mutationKey: ["ren-inference", "key", "revoke"] as const,
              mutationFn: (input: RenInferenceKeyRevokeInput) => client["ren-inference"]["key"]["revoke"](input),
            }),
        },
        secret: {
          queryKey: (input?: RenInferenceKeySecretInput) =>
            input === undefined
              ? (["ren-inference", "key", "secret"] as const)
              : (["ren-inference", "key", "secret", input] as const),
          queryOptions: (input: RenInferenceKeySecretInput) =>
            queryOptions({
              queryKey: ["ren-inference", "key", "secret", input] as const,
              queryFn: (context) => client["ren-inference"]["key"]["secret"](input, { signal: context.signal }),
            }),
        },
      },
      "harness-plan": {
        mutationKey: () => ["ren-inference", "harness-plan"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["ren-inference", "harness-plan"] as const,
            mutationFn: (input: RenInferenceHarnessPlanInput) => client["ren-inference"]["harness-plan"](input),
          }),
      },
    },
    provider: {
      list: {
        queryKey: () => ["provider", "list"] as const,
        queryOptions: () =>
          queryOptions({
            queryKey: ["provider", "list"] as const,
            queryFn: (context) => client["provider"]["list"]({ signal: context.signal }),
          }),
      },
      update: {
        mutationKey: () => ["provider", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["provider", "update"] as const,
            mutationFn: (input: ProviderUpdateInput) => client["provider"]["update"](input),
          }),
      },
      key: {
        save: {
          mutationKey: () => ["provider", "key", "save"] as const,
          mutationOptions: () =>
            mutationOptions({
              mutationKey: ["provider", "key", "save"] as const,
              mutationFn: (input: ProviderKeySaveInput) => client["provider"]["key"]["save"](input),
            }),
        },
        remove: {
          mutationKey: () => ["provider", "key", "remove"] as const,
          mutationOptions: () =>
            mutationOptions({
              mutationKey: ["provider", "key", "remove"] as const,
              mutationFn: (input: ProviderKeyRemoveInput) => client["provider"]["key"]["remove"](input),
            }),
        },
      },
      models: {
        list: {
          queryKey: (input?: ProviderModelsListInput) =>
            input === undefined
              ? (["provider", "models", "list"] as const)
              : (["provider", "models", "list", input] as const),
          queryOptions: (input: ProviderModelsListInput) =>
            queryOptions({
              queryKey: ["provider", "models", "list", input] as const,
              queryFn: (context) => client["provider"]["models"]["list"](input, { signal: context.signal }),
            }),
        },
        update: {
          mutationKey: () => ["provider", "models", "update"] as const,
          mutationOptions: () =>
            mutationOptions({
              mutationKey: ["provider", "models", "update"] as const,
              mutationFn: (input: ProviderModelsUpdateInput) => client["provider"]["models"]["update"](input),
            }),
        },
      },
      choices: {
        queryKey: (input?: ProviderChoicesInput) =>
          input === undefined ? (["provider", "choices"] as const) : (["provider", "choices", input] as const),
        queryOptions: (input: ProviderChoicesInput) =>
          queryOptions({
            queryKey: ["provider", "choices", input] as const,
            queryFn: (context) => client["provider"]["choices"](input, { signal: context.signal }),
          }),
      },
      defaults: {
        list: {
          queryKey: () => ["provider", "defaults", "list"] as const,
          queryOptions: () =>
            queryOptions({
              queryKey: ["provider", "defaults", "list"] as const,
              queryFn: (context) => client["provider"]["defaults"]["list"]({ signal: context.signal }),
            }),
        },
        set: {
          mutationKey: () => ["provider", "defaults", "set"] as const,
          mutationOptions: () =>
            mutationOptions({
              mutationKey: ["provider", "defaults", "set"] as const,
              mutationFn: (input: ProviderDefaultsSetInput) => client["provider"]["defaults"]["set"](input),
            }),
        },
      },
    },
    limits: {
      get: {
        queryKey: (input?: LimitsGetInput) =>
          input === undefined ? (["limits", "get"] as const) : (["limits", "get", input] as const),
        queryOptions: (input: LimitsGetInput) =>
          queryOptions({
            queryKey: ["limits", "get", input] as const,
            queryFn: (context) => client["limits"]["get"](input, { signal: context.signal }),
          }),
      },
    },
    billing: {
      get: {
        queryKey: () => ["billing", "get"] as const,
        queryOptions: () =>
          queryOptions({
            queryKey: ["billing", "get"] as const,
            queryFn: (context) => client["billing"]["get"]({ signal: context.signal }),
          }),
      },
      plan: {
        list: {
          queryKey: () => ["billing", "plan", "list"] as const,
          queryOptions: () =>
            queryOptions({
              queryKey: ["billing", "plan", "list"] as const,
              queryFn: (context) => client["billing"]["plan"]["list"]({ signal: context.signal }),
            }),
        },
      },
      invoice: {
        list: {
          queryKey: (input?: BillingInvoiceListInput) =>
            input === undefined
              ? (["billing", "invoice", "list"] as const)
              : (["billing", "invoice", "list", input] as const),
          queryOptions: (input: BillingInvoiceListInput) =>
            queryOptions({
              queryKey: ["billing", "invoice", "list", input] as const,
              queryFn: (context) => client["billing"]["invoice"]["list"](input, { signal: context.signal }),
            }),
        },
        url: {
          queryKey: (input?: BillingInvoiceUrlInput) =>
            input === undefined
              ? (["billing", "invoice", "url"] as const)
              : (["billing", "invoice", "url", input] as const),
          queryOptions: (input: BillingInvoiceUrlInput) =>
            queryOptions({
              queryKey: ["billing", "invoice", "url", input] as const,
              queryFn: (context) => client["billing"]["invoice"]["url"](input, { signal: context.signal }),
            }),
        },
      },
      subscribe: {
        mutationKey: () => ["billing", "subscribe"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["billing", "subscribe"] as const,
            mutationFn: (input: BillingSubscribeInput) => client["billing"]["subscribe"](input),
          }),
      },
      "change-plan": {
        mutationKey: () => ["billing", "change-plan"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["billing", "change-plan"] as const,
            mutationFn: (input: BillingChangePlanInput) => client["billing"]["change-plan"](input),
          }),
      },
      cancel: {
        mutationKey: () => ["billing", "cancel"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["billing", "cancel"] as const,
            mutationFn: () => client["billing"]["cancel"](),
          }),
      },
      portal: {
        mutationKey: () => ["billing", "portal"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["billing", "portal"] as const,
            mutationFn: () => client["billing"]["portal"](),
          }),
      },
    },
    onboarding: {
      get: {
        queryKey: () => ["onboarding", "get"] as const,
        queryOptions: () =>
          queryOptions({
            queryKey: ["onboarding", "get"] as const,
            queryFn: (context) => client["onboarding"]["get"]({ signal: context.signal }),
          }),
      },
      complete: {
        mutationKey: () => ["onboarding", "complete"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["onboarding", "complete"] as const,
            mutationFn: (input: OnboardingCompleteInput) => client["onboarding"]["complete"](input),
          }),
      },
      dismiss: {
        mutationKey: () => ["onboarding", "dismiss"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["onboarding", "dismiss"] as const,
            mutationFn: (input: OnboardingDismissInput) => client["onboarding"]["dismiss"](input),
          }),
      },
    },
    "channel-install": {
      list: {
        queryKey: (input?: ChannelInstallListInput) =>
          input === undefined ? (["channel-install", "list"] as const) : (["channel-install", "list", input] as const),
        queryOptions: (input: ChannelInstallListInput) =>
          queryOptions({
            queryKey: ["channel-install", "list", input] as const,
            queryFn: (context) => client["channel-install"]["list"](input, { signal: context.signal }),
          }),
      },
      update: {
        mutationKey: () => ["channel-install", "update"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["channel-install", "update"] as const,
            mutationFn: (input: ChannelInstallUpdateInput) => client["channel-install"]["update"](input),
          }),
      },
      remove: {
        mutationKey: () => ["channel-install", "remove"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["channel-install", "remove"] as const,
            mutationFn: (input: ChannelInstallRemoveInput) => client["channel-install"]["remove"](input),
          }),
      },
    },
    "channel-mapping": {
      list: {
        queryKey: (input?: ChannelMappingListInput) =>
          input === undefined ? (["channel-mapping", "list"] as const) : (["channel-mapping", "list", input] as const),
        queryOptions: (input: ChannelMappingListInput) =>
          queryOptions({
            queryKey: ["channel-mapping", "list", input] as const,
            queryFn: (context) => client["channel-mapping"]["list"](input, { signal: context.signal }),
          }),
      },
      create: {
        mutationKey: () => ["channel-mapping", "create"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["channel-mapping", "create"] as const,
            mutationFn: (input: ChannelMappingCreateInput) => client["channel-mapping"]["create"](input),
          }),
      },
      remove: {
        mutationKey: () => ["channel-mapping", "remove"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["channel-mapping", "remove"] as const,
            mutationFn: (input: ChannelMappingRemoveInput) => client["channel-mapping"]["remove"](input),
          }),
      },
    },
    "channel-connect": {
      "channel-provider": {
        list: {
          queryKey: () => ["channel-connect", "channel-provider", "list"] as const,
          queryOptions: () =>
            queryOptions({
              queryKey: ["channel-connect", "channel-provider", "list"] as const,
              queryFn: (context) => client["channel-connect"]["channel-provider"]["list"]({ signal: context.signal }),
            }),
        },
      },
      "channel-install": {
        start: {
          mutationKey: () => ["channel-connect", "channel-install", "start"] as const,
          mutationOptions: () =>
            mutationOptions({
              mutationKey: ["channel-connect", "channel-install", "start"] as const,
              mutationFn: (input: ChannelConnectChannelInstallStartInput) =>
                client["channel-connect"]["channel-install"]["start"](input),
            }),
        },
        "request-connect": {
          mutationKey: () => ["channel-connect", "channel-install", "request-connect"] as const,
          mutationOptions: () =>
            mutationOptions({
              mutationKey: ["channel-connect", "channel-install", "request-connect"] as const,
              mutationFn: (input: ChannelConnectChannelInstallRequestConnectInput) =>
                client["channel-connect"]["channel-install"]["request-connect"](input),
            }),
        },
      },
      "channel-place": {
        list: {
          queryKey: (input?: ChannelConnectChannelPlaceListInput) =>
            input === undefined
              ? (["channel-connect", "channel-place", "list"] as const)
              : (["channel-connect", "channel-place", "list", input] as const),
          queryOptions: (input: ChannelConnectChannelPlaceListInput) =>
            queryOptions({
              queryKey: ["channel-connect", "channel-place", "list", input] as const,
              queryFn: (context) =>
                client["channel-connect"]["channel-place"]["list"](input, { signal: context.signal }),
            }),
        },
      },
    },
    "github-account": {
      get: {
        queryKey: () => ["github-account", "get"] as const,
        queryOptions: () =>
          queryOptions({
            queryKey: ["github-account", "get"] as const,
            queryFn: (context) => client["github-account"]["get"]({ signal: context.signal }),
          }),
      },
      unlink: {
        mutationKey: () => ["github-account", "unlink"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["github-account", "unlink"] as const,
            mutationFn: () => client["github-account"]["unlink"](),
          }),
      },
    },
    "github-member": {
      list: {
        queryKey: (input?: GithubMemberListInput) =>
          input === undefined ? (["github-member", "list"] as const) : (["github-member", "list", input] as const),
        queryOptions: (input: GithubMemberListInput) =>
          queryOptions({
            queryKey: ["github-member", "list", input] as const,
            queryFn: (context) => client["github-member"]["list"](input, { signal: context.signal }),
          }),
      },
    },
    repository: {
      list: {
        queryKey: () => ["repository", "list"] as const,
        queryOptions: () =>
          queryOptions({
            queryKey: ["repository", "list"] as const,
            queryFn: (context) => client["repository"]["list"]({ signal: context.signal }),
          }),
      },
    },
    "sign-in": {
      "sign-in-provider": {
        list: {
          queryKey: () => ["sign-in", "sign-in-provider", "list"] as const,
          queryOptions: () =>
            queryOptions({
              queryKey: ["sign-in", "sign-in-provider", "list"] as const,
              queryFn: (context) => client["sign-in"]["sign-in-provider"]["list"]({ signal: context.signal }),
            }),
        },
      },
    },
    infra: {
      pull: {
        mutationKey: () => ["infra", "pull"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["infra", "pull"] as const,
            mutationFn: (input?: InfraPullInput) => client["infra"]["pull"](input),
          }),
      },
      plan: {
        mutationKey: () => ["infra", "plan"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["infra", "plan"] as const,
            mutationFn: (input: InfraPlanInput) => client["infra"]["plan"](input),
          }),
      },
      apply: {
        mutationKey: () => ["infra", "apply"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["infra", "apply"] as const,
            mutationFn: (input: InfraApplyInput) => client["infra"]["apply"](input),
          }),
      },
    },
    insights: {
      query: {
        queryKey: (input?: InsightsQueryInput) =>
          input === undefined ? (["insights", "query"] as const) : (["insights", "query", input] as const),
        queryOptions: (input: InsightsQueryInput) =>
          queryOptions({
            queryKey: ["insights", "query", input] as const,
            queryFn: (context) => client["insights"]["query"](input, { signal: context.signal }),
          }),
      },
    },
    feedback: {
      report: {
        mutationKey: () => ["feedback", "report"] as const,
        mutationOptions: () =>
          mutationOptions({
            mutationKey: ["feedback", "report"] as const,
            mutationFn: (input: FeedbackReportInput) => client["feedback"]["report"](input),
          }),
      },
    },
  }
}
