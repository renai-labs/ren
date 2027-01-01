export type JsonValue = null | boolean | number | string | Array<JsonValue> | { [key: string]: JsonValue }

export type HealthStatus = "ok"

export type AuthUserID = string

export type AuthOrganizationID = string

export type InvitationState = "pending" | "expired" | "accepted" | "unavailable" | "invalid"

export type SpaceID = string

export type SpaceKind = "shared" | "private"

export type PrimitiveSlug = string

export type BrainScope = "session" | "space"

export type MachineProviderID = string

export type MachineTemplateID = string

export type DeviceID = string

export type SpaceShutdownReport = { finishedAt: string; problems: Array<string> }

export type SpaceBrainChangeReport = {
  finishedAt: string
  isChanged: boolean
  chatsNotCopied: number
  problems: Array<string>
}

export type SpaceMembershipID = string

export type FactoryStartMode = "new" | "continue"

export type SpaceJoinRequestID = string

export type SessionID = string

export type SpaceAssignmentID = string

export type SpaceJoinRequestStatus = "pending" | "approved" | "declined" | "cancelled"

export type SpaceInviteLinkToken = string

export type SpaceInviteLinkState = "joinable" | "member" | "outside" | "invalid"

export type OrganizationInviteLinkID = string

export type OrganizationInviteLinkToken = string

export type OrganizationInviteLinkState = "pending" | "expired" | "revoked" | "invalid"

export type HostNamePattern = string

export type MachineTemplateBuildStatus = "queued" | "building" | "ready" | "failed"

export type MachineTemplateAffectedSpaces = { spaces: Array<{ id: string; name: string }> }

export type MachineTemplateUpdatePreview = { updated: number; replaced: number; files: "deleted" | "moved" }

export type MachineProviderBrainKind = "HasOwnHand" | "NeedsHand"

export type DeviceOs = "macos" | "linux"

export type DeviceArch = "arm64" | "x64"

export type MachineAbilities = Array<string>

export type DevicePairingID = string

export type DeviceCode = string

export type DeviceProgram = { version: string; url: string; sha256: string; sizeBytes: number; isRequired: boolean }

export type SessionModel = { endpointId: string; modelId: string; variant?: string }

export type ModelTypesModelRef = { providerId: string; modelId: string }

export type PermissionRuleEffect = "ask" | "deny"

export type ReferenceAlias = string

export type ReferenceRepository = string

export type ReferenceBranch = string

export type ReferenceDescription = string

export type MemoryPath = string

export type WriteResultUpload = {
  uploadId: string
  uploadUrl: string
  fields: { [x: string]: string }
  expiresAt: string
}

export type DriveLink = { url: string; expiresAt: string }

export type ResourceIconUpload = { url: string }

export type FileSystemEntryType = "file" | "directory"

export type FileSystemAction = "upload" | "write" | "remove"

export type FileSystemContent = {
  path: string
  mime: string
  size: number
  encoding: "utf8" | "base64"
  content: string
  truncated: boolean
}

export type AgentID = string

export type AppID = string

export type CredentialAppEnvName = string

export type CredentialFieldName = string

export type CredentialOAuthApp = { kind: "oauth_app"; name: string; description?: string; optional?: boolean }

export type CredentialOption = { label: string; value: string; hint?: string }

export type PackagesInfo = { apt?: Array<string>; npm?: Array<string>; pip?: Array<string>; go?: Array<string> }

export type CredentialEnvName = string

export type CredentialProvider = string

export type McpTimeouts = { startup?: number; catalog?: number; execution?: number }

export type WebhookHeaderName = string

export type WebhookExpression = string

export type WebhookSecretSource = "ren" | "provider"

export type AppProfileID = string

export type AppProfileSlug = string

export type AppProfileKind = "shared" | "private"

export type AppProfileSpaceShape = "shared" | "joined" | "ownPrivate" | "otherPrivate"

export type CredentialRequirementKind = "oauth" | "provider" | "fields" | "env"

export type AppProfileItemStatus = "ok" | "missing" | "reconnect" | "unavailable"

export type CredentialID = string

export type AppProfileOAuthAppGate = { name: string; isConfigured: boolean }

export type McpToolPrice = { usd: number; unit: string; note?: string }

export type McpInspectionServer = {
  name?: string
  title?: string
  version?: string
  description?: string
  icon?: string
  websiteUrl?: string
}

export type McpInspectionClient = "metadata-document" | "registration" | "oauth-app"

export type AgentMembershipID = string

export type SessionOrigin = "chat" | "task" | "schedule" | "webhook" | "slack" | "linear" | "github"

export type SessionHarness = "opencode"

export type SessionStatus = "idle" | "busy"

export type SessionCapabilitiesInfo = {
  steer: boolean
  queue: boolean
  interrupt: boolean
  model: boolean
  permissions: boolean
  forms: boolean
  revert: boolean
  compact: boolean
  shell: boolean
  commands: boolean
  rename: boolean
  files: boolean
}

export type SessionReadyAccess = { status: "ready"; url: string; token: string; expiresAt: string }

export type SessionFailedAccess = { status: "failed"; reason: string; retryAt?: string | null; isPermanent?: boolean }

export type SessionStoppedAccess = { status: "stopped" }

export type SessionMessageID = string

export type SessionModelRef = { id: string; providerID: string; variant?: string }

export type SessionMessageQuote = { type: "quote"; text: string; comment?: string; source?: string }

export type SessionMessageFileSource = { type: "inline" } | { type: "uri"; uri: string }

export type SessionMessageMention = { start: number; end: number; text: string }

export type SessionMessageDriveFile = { path: string; name: string; mime: string; size: number }

export type SessionMessageSender = { userId: string }

export type ChannelProvider = "slack" | "linear" | "github"

export type ScheduleOriginInfo = { scheduleId: string; name: string; scheduledAt: string }

export type WebhookOriginInfo = { webhookId: string; name: string; requestId: string; receivedAt: string }

export type TaskAssignmentInfo = { taskId: string; identifier: string; title: string; brief: string }

export type SessionMessageSyntheticMetadata = {
  source?: string
  childID?: string
  shellID?: string
  jobID?: string
  state?: string
  exit?: number | "Infinity" | "-Infinity" | "NaN"
  timeout?: boolean
  note?: JsonValue
}

export type SessionMessageShellOutput = { output: string; cursor: number; size: number; truncated: boolean }

export type SessionMessageText = { type: "text"; text: string; time?: { created: number; completed?: number } }

export type SessionMessageReasoning = {
  type: "reasoning"
  text: string
  time?: { created: number; completed?: number }
}

export type SessionMessageToolStreaming = { status: "streaming"; input: string }

export type SessionMessageToolRunning = {
  status: "running"
  input: { [x: string]: JsonValue }
  metadata: { [x: string]: JsonValue }
}

export type SessionMessageToolTextContent = { type: "text"; text: string }

export type SessionMessageToolFileContent = { type: "file"; uri: string; mime: string; name?: string }

export type SessionErrorCode =
  | "out_of_credits"
  | "free_limit"
  | "subscription_limit"
  | "provider_credits"
  | "usage_limit"
  | "plan_excluded"
  | "provider_not_connected"
  | "model_off"
  | "model_unavailable"
  | "auth_lost"
  | "subscription_signed_out"
  | "provider_blocked"
  | "no_access"
  | "subscription_inactive"
  | "provider_down"
  | "rate_limited"
  | "seat_unavailable"
  | "ren_models_down"
  | "ren_unreachable"
  | "context_too_long"
  | "content_blocked"
  | "subscription_unsupported"

export type SessionMessageTokenUsage = {
  input: number
  output: number
  reasoning: number
  cache: { read: number; write: number }
}

export type SessionHandStatus =
  | { status: "ready" }
  | { status: "asleep" }
  | { status: "starting"; since: string }
  | { status: "offline"; since: string; isWaiting: boolean }
  | { status: "removed"; reason: "device" | "space" | "type" }
  | { status: "failed"; reason: string; retryAt: string | null }
  | { status: "capacity"; retryAt: string }

export type SessionFilesMoveID = string

export type SessionHandStep = "check" | "prepare" | "stop" | "pack" | "unpack" | "switch" | "continue"

export type SessionHandCheckpoint = { at: string | null; failure: string | null }

export type SessionModelVariant = { id: string }

export type ModelsMethod = "key" | "subscription"

export type ModelsPrice = { input: number; output: number; cacheRead?: number; cacheWrite?: number }

export type ModelsRate = { usd: number; per: "image" | "second" | "minute" | "character_million" | "token_million" }

export type SessionHandFiles = "move" | "checkpoint" | "leave"

export type TaskID = string

export type TaskSubtasks = { total: number; done: number }

export type TaskStatus = "backlog" | "todo" | "in_progress" | "done" | "dismissed"

export type TaskPriority = "low" | "medium" | "high"

export type TaskSessionState = "working" | "idle" | "failed"

export type LabelID = string

export type TaskLinkID = string

export type TaskLinkKind = "github_pr" | "github_issue" | "linear_issue" | "slack_thread" | "url"

export type TaskCommentID = string

export type AgentName = string

export type TemplateUsedApp = {
  slug: string
  name: string
  icon: string | null
  access: "credits" | "none" | "sign-in"
}

export type TemplateInstallChange = {
  action: "create" | "reuse" | "skip"
  kind: string
  name: string
  source?: string
  description?: string
  startable?: boolean
}

export type TemplateInstallProblemCode =
  | "unknown-agent"
  | "agent-subset"
  | "duplicate-agent-name"
  | "reserved-agent-name"
  | "agent-name-taken"
  | "binding-skipped-channel"
  | "unknown-schedule"
  | "unknown-webhook"
  | "webhook-secret"
  | "space-slug-taken"
  | "app-unlisted"
  | "app-account"
  | "channel-connect"
  | "channel-destination"
  | "channel-install"
  | "channel-trigger"
  | "channel-place-unreachable"
  | "channel-place-bound"
  | "channel-place-repeated"
  | "nothing-to-add"

export type TemplateInstallCreated = { kind: string; id: string; name: string; source?: string }

export type TaskEventID = string

export type TaskEventCreated = { _tag: "created" }

export type TaskStartMode = "new" | "continue"

export type TaskEventAutomation = { provider: "github"; cause: "pull_request_merged"; url: string }

export type TaskEventReviewRequested = { _tag: "review_requested"; reason: string }

export type TaskDecision = "approved" | "changes_requested"

export type TaskEventField = "title" | "description" | "priority" | "dueAt"

export type TaskEventLabelsChanged = { _tag: "label"; from: Array<string>; to: Array<string> }

export type TaskEventLinksChanged = { _tag: "link"; added: Array<string>; removed: Array<string> }

export type TaskEventArchived = { _tag: "archived" }

export type SessionLinksLinkedPullRequest = { url: string; number: number }

export type SessionLinksIssue = { kind: "github_issue" | "linear_issue"; url: string }

export type SessionUsageSource = "provider" | "billed"

export type PullRequestState = "open" | "draft" | "merged" | "closed"

export type ViewID = string

export type ViewType = "task"

export type ViewFilters = { [x: string]: Array<string> }

export type ViewDisplay = {
  layout: "list" | "board"
  groupBy: string
  orderBy: string
  direction: "asc" | "desc"
  showEmpty: boolean
  properties: Array<string>
}

export type ScheduleID = string

export type ScheduleOnce = { at: string }

export type ScheduleStatus = "active" | "paused" | "ended"

export type SchedulePauseReason = "user" | "owner_left" | "agent_removed" | "failing"

export type ScheduleRunID = string

export type ScheduleRunStatus = "pending" | "started" | "skipped" | "failed"

export type ScheduleRunTrigger = "timed" | "manual"

export type ScheduleRunReason =
  | "previous_run_busy"
  | "paused"
  | "archived"
  | "owner_left"
  | "agent_removed"
  | "chat_archived"

export type WebhookID = string

export type WebhookMode = "listening" | "live"

export type WebhookModeReason = "owner_left" | "agent_removed" | "parser_broken" | "preset_removed"

export type WebhookRequestID = string

export type WebhookRequestOutcome =
  | "queued"
  | "started"
  | "continued"
  | "failed"
  | "recorded"
  | "throttled"
  | "answered"
  | "rejected"
  | "ignored"
  | "duplicate"

export type WebhookTestOutcome = "answered" | "passed" | "ignored" | "duplicate" | "rejected"

export type WebhookReplayed = { replayed: number; remaining: number }

export type ArtifactID = string

export type ArtifactDeploymentID = string

export type CredentialType = "key" | "basic" | "oauth" | "fields" | "route" | "client_credentials"

export type CredentialLocation = "header" | "query" | "path"

export type CredentialDelivery = "egress" | "delivered"

export type CredentialStatus = "ok" | "reconnect"

export type WriteResultRedirect = { redirectUrl: string; expiresAt: string }

export type OAuthSessionID = string

export type OAuthSessionStatus = "pending" | "complete" | "failed" | "expired"

export type OAuthAppID = string

export type OAuthAppDiscovery = "live" | "static"

export type OAuthAppTokenEndpointAuth = "none" | "client_secret_basic" | "client_secret_post"

export type RenInferenceSignIn = { id: string; url: string; expiresAt: string; paste: string }

export type RenInferenceTone = "ok" | "warn" | "error"

export type RenInferenceAvailability = "ready" | "limited" | "needs_sign_in" | "blocked"

export type InferenceBackendWindow = { key: string; title: string; percent: number | null; resetsAt: string | null }

export type RenInferenceKeyStatus = "active" | "revoke_pending" | "revoked" | "expired"

export type AuthMemberID = string

export type UsagePayer = "ren" | "customer"

export type RenInferenceKeySecret = { secret: string; baseUrl: string }

export type RenInferenceHarnessTarget =
  | { kind: "claude-user-settings" }
  | { kind: "codex-provider-configuration" }
  | { kind: "codex-profile"; profileName: string }
  | { kind: "codex-model-catalog"; profileName: string }
  | { kind: "opencode-user-configuration" }
  | { kind: "pi-model-catalog" }
  | { kind: "hermes-provider-configuration" }
  | { kind: "hermes-environment" }

export type InferenceBackendPayer = "ren" | "customer"

export type InferenceBackendField = {
  name: string
  label: string
  secret: boolean
  multiline?: boolean
  placeholder?: string
}

export type ModelTypesType =
  | "image_generation"
  | "image_edit"
  | "video_generation"
  | "video_edit"
  | "audio_speech"
  | "audio_transcription"
  | "decisions"
  | "realtime"

export type ModelsType = "chat" | "image" | "transcription" | "decision" | "speech" | "realtime" | "video"

export type ModelsModality = "text" | "image" | "pdf" | "audio" | "video"

export type ProviderStatus = "limited" | "revoked" | "unconfirmed" | "unsupported" | "gone" | "off"

export type LimitsSeat = {
  _tag: "seat"
  key: string
  percent: number
  resetsAt: string | null
  seat: string
  providerName: string
  window: string
  title: string
}

export type LimitsFree = { _tag: "free"; key: string; percent: number; resetsAt: string; used: number; limit: number }

export type LimitsCredit = {
  _tag: "credit"
  key: string
  percent: number
  resetsAt: string | null
  availableMicroUsd: number
}

export type BillingSummary = {
  plan: string
  planStatus: string | null
  renewsAt: string | null
  pendingPlan: string | null
  availableMicroUsd: number
  grantedMicroUsd: number
}

export type BillingPlan = {
  key: string
  name: string
  priceCents: number
  creditsMicroUsd: number
  description: string | null
  tagline: string | null
  badge: string | null
  sortOrder: number
}

export type BillingInvoiceStatus = "paid" | "pending" | "processing" | "failed" | "cancelled"

export type BillingLink = { url: string }

export type BillingCheckout = { checkoutUrl: string }

export type OnboardingOrganizationStep =
  | "slack.connected"
  | "github.connected"
  | "member.joined"
  | "artifact.created"
  | "schedule.created"
  | "webhook.created"
  | "factory.created"
  | "custom-app.created"
  | "iac.applied"

export type OnboardingPersonalStep =
  | "github.starred"
  | "gmail.connected"
  | "granola.connected"
  | "drive.connected"
  | "apps.connected"
  | "memory.imported"

export type OnboardingReward = { microUsd: number; upTo?: number }

export type ChannelInstallID = string

export type ChannelMappingID = string

export type ChannelTriggerID = string

export type GitHubAccountSignInMethod = "password" | "google" | "apple" | "github" | "slack" | "email"

export type GitHostKind = "github"

export type AuthSignInProvider = "google" | "apple" | "github" | "slack"

export type InfraProfileDeclaration = { name: string; allSpaces?: boolean }

export type ChannelTarget = { kind: "slack"; channelId: string } | { kind: "github"; repository: string }

export type InfraBoundHand = { device: string; owner: string }

export type MemoryFiles = { [x: string]: string }

export type InfraSpaceHand =
  | { placement: "colocated" }
  | { placement: "remote"; machine: string; environment?: never }
  | { placement: "standard" }
  | { placement: "none" }

export type InfraLock = { organization: string; resources: { [x: string]: string } }

export type InfraKind =
  | "organization"
  | "machine"
  | "space"
  | "agent"
  | "membership"
  | "app"
  | "schedule"
  | "webhook"
  | "channel"
  | "profile"
  | "memory"

export type InfraValue = { field: string; ren?: string; folder?: string }

export type InfraConsequence =
  | {
      type: "brainSwitches"
      from: string
      to: string
      chats: number
      working: number
      withFiles?: number
      archivedWithFiles?: number
    }
  | { type: "filesMove"; chats: number; to: string }
  | { type: "machinesReplaced"; machines: number; files: "deleted" | "moved" }
  | { type: "machinesUpdated"; machines: number }

export type InfraProblem = { path: string; message: string }

export type InsightsTokens = { input: number; output: number; reasoning: number; cacheRead: number; cacheWrite: number }

export type InsightsCost = {
  ren: number
  customer: number
  unpricedCalls: number
  models: number
  compute: number
  tools: number
}

export type HealthInfo = { status: HealthStatus; version: string }

export type AuthUser = {
  id: AuthUserID
  name: string
  email: string
  emailVerified: boolean
  image?: string | null | undefined
}

export type CredentialAccount = { userId: AuthUserID; name: string }

export type GitHubAccountMember = {
  userId: AuthUserID
  name: string
  image: string | null
  linked: boolean
  login: string | null
}

export type AuthOrganization = { id: AuthOrganizationID; name: string; slug: string; logo?: string | null | undefined }

export type InvitationPreview = {
  state: InvitationState
  organization: { id: AuthOrganizationID; name: string; logo: string | null } | null
  inviter: { name: string | null; email: string } | null
}

export type SpaceInviteLinkJoined = { organizationId: AuthOrganizationID; spaceId: SpaceID; slug: string }

export type OrganizationInviteLinkJoined = { organizationId: AuthOrganizationID; spaceId: SpaceID; slug: string }

export type AppProfileSpaceRef = { id: SpaceID; name: string }

export type AppProfileSkipped = { kind: "mcps" | "skills" | "env"; slug: string; also: PrimitiveSlug }

export type AppListingCategories = { [x: PrimitiveSlug]: Array<PrimitiveSlug> }

export type SpaceBrainChange = { to: MachineProviderID; step: "files" | "stop" | "switch"; startedAt: string }

export type SpaceBrainMachine = {
  provider: MachineProviderID | null
  machineTemplateId: MachineTemplateID | null
  environmentTemplateId: MachineTemplateID | null
}

export type SpaceHand =
  | { placement: "colocated" }
  | { placement: "remote"; machineTemplateId: MachineTemplateID; environmentTemplateId: MachineTemplateID }
  | { placement: "none" }

export type SessionHandChoice =
  | { placement: "colocated" }
  | { placement: "remote"; machineTemplateId: MachineTemplateID }
  | { placement: "standard" }
  | { placement: "device"; deviceId: DeviceID }
  | { placement: "none" }

export type DeviceClaimed =
  | { status: "waiting" }
  | { status: "denied" | "expired" }
  | {
      status: "approved"
      deviceId: DeviceID
      deviceToken: string
      deviceName: string
      organizationName: string
      approvedBy: string
    }

export type SpaceMemberActive = {
  id: SpaceMembershipID
  spaceId: SpaceID
  status: "active"
  userId: AuthUserID
  name: string
  email: string
  image: string | null
  createdAt: string
  archivedAt: string | null
}

export type FactoryEdge = { agentId: string; max?: number; else?: string; start?: FactoryStartMode }

export type SpaceBrainChangePreview = {
  working: number
  keepHand: number
  onOwnHand: number
  withoutHand: number
  archivedOnOwnHand: number
  withFiles: Array<SessionID>
  archivedWithFiles: number
}

export type ScheduleTarget = "new-chat" | { sessionId: SessionID }

export type SpaceMemberPending = {
  id: SpaceAssignmentID
  spaceId: SpaceID
  status: "pending"
  email: string
  createdAt: string
  archivedAt: string | null
}

export type SpaceJoinRequestInfo = {
  id: SpaceJoinRequestID
  spaceId: SpaceID
  userId: AuthUserID
  name: string
  email: string
  image: string | null
  note: string | null
  status: SpaceJoinRequestStatus
  decidedBy: AuthUserID | null
  createdAt: string
  decidedAt: string | null
}

export type SpaceInviteLinkInfo = { spaceId: SpaceID; token: SpaceInviteLinkToken; uses: number; createdAt: string }

export type SpaceInviteLinkPreview = {
  state: SpaceInviteLinkState
  organization: { id: AuthOrganizationID; name: string } | null
  space: { id: SpaceID; slug: string; name: string } | null
}

export type OrganizationInviteLinkInfo = {
  id: OrganizationInviteLinkID
  token: OrganizationInviteLinkToken
  spaces: Array<{ id: SpaceID; name: string }>
  createdBy: { id: AuthUserID; name: string }
  uses: number
  expiresAt: string
  createdAt: string
}

export type OrganizationInviteLinkPreview = {
  state: OrganizationInviteLinkState
  organization: { id: AuthOrganizationID; name: string; logo: string | null } | null
  inviter: { name: string } | null
  spaces: Array<{ id: SpaceID; name: string }>
}

export type MachineTemplateNetworking =
  | { type: "unrestricted" }
  | { type: "limited"; allowPackageManagers: boolean; allowMcpServers: boolean; allowedHosts: Array<HostNamePattern> }

export type MachineProviderInfo = {
  id: MachineProviderID
  title: string
  description: string
  configSchema: JsonValue
  canLimitHosts: boolean
  canColocate: boolean
  life: "Managed" | "OnDemand" | "Connected"
  brain: MachineProviderBrainKind | null
  isHand: boolean
}

export type DeviceInfo = {
  id: DeviceID
  organizationId: AuthOrganizationID
  ownerUserId: AuthUserID
  ownerName: string
  name: string
  os: DeviceOs
  arch: DeviceArch
  abilities: MachineAbilities
  executorVersion: string | null
  browsers: Array<string>
  isOnline: boolean
  offlineSince: string | null
  chats: number
  spaceIds: Array<SpaceID>
  keepsCheckpoints: boolean
  letsAgentsMove: boolean
  isRelayBehind: boolean
  createdAt: string
  archivedAt: string | null
}

export type DevicePairingRequest = {
  id: DevicePairingID
  code: DeviceCode
  name: string
  os: DeviceOs
  arch: DeviceArch
  address: string | null
  expiresAt: string
}

export type DevicePairing = {
  id: DevicePairingID
  code: DeviceCode
  secret: string
  approveUrl: string
  expiresAt: string
}

export type ModelTypesDefaults = {
  image_generation?: ModelTypesModelRef
  image_edit?: ModelTypesModelRef
  video_generation?: ModelTypesModelRef
  video_edit?: ModelTypesModelRef
  audio_speech?: ModelTypesModelRef
  audio_transcription?: ModelTypesModelRef
  decisions?: ModelTypesModelRef
  realtime?: ModelTypesModelRef
}

export type PermissionRule = { action: string; resource: string; effect: PermissionRuleEffect }

export type ReferenceInfo = {
  alias: ReferenceAlias
  repository: ReferenceRepository
  branch?: ReferenceBranch
  description: ReferenceDescription
}

export type MemoryFile = { path: MemoryPath; content: string }

export type FileSystemEntry = {
  path: string
  type: FileSystemEntryType
  size?: number
  modifiedAt?: string
  mime?: string
}

export type TaskActor = { userId: AuthUserID | null; agentId: AgentID | null; sessionId: SessionID | null }

export type TaskEventAssigned = {
  _tag: "assigned"
  fromAgentId: AgentID | null
  toAgentId: AgentID | null
  fromOwnerId: AuthUserID | null
  toOwnerId: AuthUserID | null
  fromSpaceId: SpaceID
  toSpaceId: SpaceID
  note: string | null
}

export type TaskEventFinished = { _tag: "finished"; agentId: AgentID | null; note: string | null }

export type CredentialEnv = { kind: "env"; name: CredentialAppEnvName; description?: string; optional?: boolean }

export type CredentialItem = { mcp: PrimitiveSlug } | { env: CredentialAppEnvName }

export type CredentialSecret = { kind: "secret"; name: CredentialFieldName; description?: string; optional?: boolean }

export type CredentialWhen = { name: CredentialFieldName; op: "eq" | "neq"; value: string }

export type PackagesSetup = { packages?: PackagesInfo; buildCommands?: Array<string> }

export type CredentialName = CredentialEnvName | CredentialFieldName

export type WebhookSignature =
  | { kind: "none" }
  | { kind: "header"; header: WebhookHeaderName }
  | { kind: "hmac"; header: WebhookHeaderName; encoding: "hex" | "base64"; prefix?: string }
  | { kind: "standard" }
  | { kind: "stripe" }

export type WebhookPresetOf = {
  appId: AppID
  appName: string
  preset: PrimitiveSlug
  secret: WebhookSecretSource | null
  setup: string | null
  updatedAt: string
}

export type AppProfileLink = { appId: AppID; profileId: AppProfileID | null }

export type CredentialProfileOwner = { kind: "profile"; profileId: AppProfileID }

export type AppListingTool = { name: string; description: string; readOnly: boolean; price?: McpToolPrice }

export type McpInspectionAuth =
  | { type: "none" }
  | { type: "oauth"; scopes: Array<string>; client: McpInspectionClient }
  | { type: "bearer" | "basic" | "unknown" }

export type AgentMembershipInfo = {
  id: AgentMembershipID
  spaceId: SpaceID
  agentId: AgentID
  isOwner: boolean
  createdAt: string
}

export type SessionInfo = {
  id: SessionID
  spaceId: SpaceID
  createdBy: AuthUserID
  agentId: AgentID | null
  origin: SessionOrigin
  harness: SessionHarness
  title: string | null
  status: SessionStatus
  capabilities: SessionCapabilitiesInfo
  createdAt: string
  updatedAt: string
  archivedAt: string | null
  filesResetAt: string | null
}

export type SessionStartingAccess = {
  status: "starting"
  phase: string
  since?: string
  changingTo?: MachineProviderID
}

export type InfraSpaceBrain = { provider?: MachineProviderID; machine?: string; environment?: never }

export type SessionMessageAgentSwitched = {
  id: SessionMessageID
  time: { created: number }
  type: "agent-switched"
  agent: string
  previous?: string
}

export type SessionMessageSystem = {
  id: SessionMessageID
  time: { created: number }
  type: "system"
  text: string
  description?: string
}

export type SessionMessageSkill = {
  id: SessionMessageID
  time: { created: number }
  type: "skill"
  skill: string
  name: string
  text: string
}

export type SessionMessageCompactionRunning = {
  id: SessionMessageID
  time: { created: number }
  type: "compaction"
  status: "running"
  reason: "auto" | "manual"
  summary: string
  recent: string
}

export type SessionMessageModelSwitched = {
  id: SessionMessageID
  time: { created: number }
  type: "model-switched"
  model: SessionModelRef
  previous?: SessionModelRef
}

export type SessionMessagePresentation = { displayText: string; comments: Array<SessionMessageQuote> }

export type SessionMessageFileAttachment = {
  data: string
  mime: string
  source: SessionMessageFileSource
  name?: string
  description?: string
  mention?: SessionMessageMention
}

export type SessionMessageAgentAttachment = { name: string; mention?: SessionMessageMention }

export type SessionMessageSkillAttachment = { id: string; name: string; text?: string; mention?: SessionMessageMention }

export type ChannelOriginInfo = {
  provider: ChannelProvider
  place: string
  threadUrl?: string
  sender: string
  handle?: string
  context?: string
  trigger?: string
  threadless?: true
}

export type SessionLinksThread = { provider: ChannelProvider; url: string; place: string | null }

export type SessionMessageSynthetic = {
  id: SessionMessageID
  time: { created: number }
  type: "synthetic"
  text: string
  description?: string
  metadata?: SessionMessageSyntheticMetadata
}

export type SessionMessageShell = {
  id: SessionMessageID
  time: { created: number; completed?: number }
  type: "shell"
  shellID: string
  command: string
  status: "running" | "exited" | "timeout" | "killed"
  exit?: number | "Infinity" | "-Infinity" | "NaN"
  output?: SessionMessageShellOutput
}

export type SessionMessageToolContent = SessionMessageToolTextContent | SessionMessageToolFileContent

export type SessionErrorInfo = {
  type: string
  message: string
  status?: number
  response?: { body: string }
  code?: SessionErrorCode
  retry?: boolean
  resetsAt?: string
}

export type SessionMessageCompactionCompleted = {
  id: SessionMessageID
  time: { created: number }
  type: "compaction"
  status: "completed"
  reason: "auto" | "manual"
  model?: SessionModelRef
  summary: string
  recent: string
  cost?: number
  tokens?: SessionMessageTokenUsage
}

export type SessionModelChoice = {
  id: string
  providerID: string
  name: string
  variants: Array<SessionModelVariant>
  providerName?: string
  method?: ModelsMethod
  price?: ModelsPrice
  rate?: ModelsRate
  free?: boolean
  description?: string
  defaultEffort?: string
  rank?: number
  featured?: true
}

export type SessionHandPreview = {
  folder: string | null
  unpushedCommits: number
  changedFiles: number
  leftBehind: Array<string>
  keysNotAvailable: Array<string>
  appsNotAvailable: Array<string>
  checkpointAt: string | null
  allowed: Array<SessionHandFiles>
  canWaitForDevice: boolean
}

export type TaskParent = { id: TaskID; identifier: string; title: string }

export type TaskEventParentChanged = { _tag: "parent"; from: TaskID | null; to: TaskID | null }

export type SessionLinksLinkedTask = { id: TaskID; identifier: string; title: string; status: TaskStatus }

export type TaskAgentSession = { id: SessionID; state: TaskSessionState }

export type LabelSummary = { id: LabelID; name: string; color: string | null; isSystem: boolean }

export type LabelInfo = {
  id: LabelID
  name: string
  color: string | null
  isSystem: boolean
  organizationId: AuthOrganizationID | null
  spaceId: SpaceID | null
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export type TaskLinkInfo = { id: TaskLinkID; kind: TaskLinkKind; url: string }

export type TemplateOnboardingTask = { title: string; agent: AgentName; description: string }

export type InfraUses = { apps?: Array<PrimitiveSlug>; agents?: Array<AgentName> }

export type TemplateInstallProblem = { code: TemplateInstallProblemCode; message: string; subject?: string }

export type TemplateInstallReceipt = { spaceId: SpaceID; created: Array<TemplateInstallCreated> }

export type TaskEventStarted = { _tag: "started"; agentId: AgentID; sessionId: SessionID; mode: TaskStartMode }

export type TaskEventStatusChanged = {
  _tag: "status"
  from: TaskStatus
  to: TaskStatus
  automation?: TaskEventAutomation
}

export type TaskEventReviewed = { _tag: "reviewed"; decision: TaskDecision; comment: string | null }

export type TaskEventFieldChanged = { _tag: "field"; field: TaskEventField; from: string | null; to: string | null }

export type SessionUsageInfo = {
  total: number
  models: number
  tools: number
  currency: "usd"
  source: SessionUsageSource
}

export type PullRequestInfo = { url: string; number: number; title: string | null; state: PullRequestState | null }

export type ViewInfo = {
  id: ViewID
  organizationId: AuthOrganizationID | null
  ownerId: AuthUserID | null
  spaceId: SpaceID | null
  type: ViewType
  name: string
  shared: boolean
  isSystem: boolean
  filters: ViewFilters
  display: ViewDisplay | null
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export type ScheduleWhen = { cron: string; timeZone: string; until?: string } | ScheduleOnce

export type ScheduleLastRun = { id: ScheduleRunID; scheduledAt: string; status: ScheduleRunStatus }

export type ScheduleRunInfo = {
  id: ScheduleRunID
  scheduleId: ScheduleID
  scheduledAt: string
  startedAt: string | null
  trigger: ScheduleRunTrigger
  status: ScheduleRunStatus
  reason: ScheduleRunReason | null
  error: string | null
  sessionId: SessionID | null
}

export type WebhookSetupRequest = { id: WebhookID; spaceId: SpaceID }

export type WebhookLastRequest = {
  id: WebhookRequestID
  receivedAt: string
  outcome: WebhookRequestOutcome
  broken: boolean
}

export type WebhookRequestInfo = {
  id: WebhookRequestID
  webhookId: WebhookID
  receivedAt: string
  outcome: WebhookRequestOutcome
  broken: boolean
  reason: string | null
  verified: boolean
  eventId: string | null
  threadKey: string | null
  sessionId: SessionID | null
  method: string
  bodyBytes: number | null
}

export type WebhookRequestDetail = {
  id: WebhookRequestID
  webhookId: WebhookID
  receivedAt: string
  outcome: WebhookRequestOutcome
  broken: boolean
  reason: string | null
  verified: boolean
  eventId: string | null
  threadKey: string | null
  sessionId: SessionID | null
  method: string
  bodyBytes: number | null
  query: { [x: string]: string }
  headers: { [x: string]: string }
  body: string | null
}

export type WebhookTested = {
  requestId: WebhookRequestID
  outcome: WebhookTestOutcome
  broken: boolean
  reason: string | null
  eventId: string | null
  threadKey: string | null
  title: string | null
}

export type ArtifactInfo = {
  id: ArtifactID
  spaceId: SpaceID
  title: string
  name: string | null
  entry: string | null
  url: string | null
  pendingDeploymentId: ArtifactDeploymentID | null
  publishedDeploymentId: ArtifactDeploymentID | null
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export type CredentialInject =
  | { op: "replace"; in: [CredentialLocation, ...Array<CredentialLocation>] }
  | { op: "setHeader"; name: string; format: "Bearer {value}" | "Basic {basic}" | "{value}" }
  | { op: "route" }

export type OAuthSessionInfo = {
  id: OAuthSessionID
  status: OAuthSessionStatus
  label: string
  credentialId: CredentialID | null
  failureReason: string | null
  sameAccountAs: string | null
  expiresAt: string
}

export type OAuthAppInfo = {
  id: OAuthAppID
  organizationId: AuthOrganizationID
  name: string
  clientId: string
  hasClientSecret: boolean
  scopes: Array<string>
  discovery: OAuthAppDiscovery
  authorizationEndpoint: string | null
  tokenEndpoint: string | null
  tokenEndpointAuth: OAuthAppTokenEndpointAuth
  resource: string | null
  authorizeParams: { [x: string]: string }
  configuredBy: AuthUserID | null
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export type RenInferenceConnection = {
  id: string
  label: string
  providerName: string
  providerId?: string
  iconUrl: string
  status: { label: string; tone: RenInferenceTone }
  availability: RenInferenceAvailability
  availableAt: string | null
  plan?: string
  canReconnect: boolean
  canManage: boolean
  limits: Array<InferenceBackendWindow>
}

export type RenInferenceKeyOwner = { memberId: AuthMemberID; name: string | null }

export type RenInferenceModelUsage = {
  model: string
  payer: UsagePayer
  calls: number
  failed: number
  inputTokens: number
  outputTokens: number
  reasoningTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  cost: number
}

export type RenInferenceHarnessOperation =
  | {
      target: RenInferenceHarnessTarget
      description: string
      containsSecret: boolean
      optional?: boolean
      kind: "set-object-path"
      keyPath: Array<string>
      value: JsonValue
    }
  | {
      target: RenInferenceHarnessTarget
      description: string
      containsSecret: boolean
      optional?: boolean
      kind: "remove-object-path"
      keyPath: Array<string>
    }
  | {
      target: RenInferenceHarnessTarget
      description: string
      containsSecret: boolean
      optional?: boolean
      kind: "upsert-toml-table"
      tableName: string | null
      entries: { [x: string]: string | number | boolean }
    }
  | {
      target: RenInferenceHarnessTarget
      description: string
      containsSecret: boolean
      optional?: boolean
      kind: "upsert-yaml-mapping"
      keyPath: Array<string>
      value: { [x: string]: JsonValue }
    }
  | {
      target: RenInferenceHarnessTarget
      description: string
      containsSecret: boolean
      optional?: boolean
      kind: "append-unique-list-item"
      listKey: string
      identity: { key: string; value: string }
      item: { [x: string]: JsonValue }
    }
  | {
      target: RenInferenceHarnessTarget
      description: string
      containsSecret: boolean
      optional?: boolean
      kind: "replace-ren-owned-file"
      format: "json" | "jsonc" | "toml" | "yaml"
      value: { [x: string]: JsonValue }
    }
  | {
      target: RenInferenceHarnessTarget
      description: string
      containsSecret: boolean
      optional?: boolean
      kind: "remove-ren-owned-file"
    }
  | {
      target: RenInferenceHarnessTarget
      description: string
      containsSecret: boolean
      optional?: boolean
      kind: "set-environment-variables"
      entries: { [x: string]: string }
    }

export type RenInferenceHarnessVerificationStep =
  | { kind: "file-exists"; target: RenInferenceHarnessTarget }
  | { kind: "models-reachable" }

export type ProviderModel = {
  id: string
  name: string
  type: ModelsType
  input: Array<ModelsModality>
  reasoning: boolean
  context?: number | undefined
  released?: string | undefined
  price?: ModelsPrice | undefined
  rate?: ModelsRate | undefined
  unconfirmed?: true | undefined
  free: boolean
  plans?: Array<string> | undefined
  description?: string | undefined
  enabled: boolean
}

export type ProviderProblem = { status: ProviderStatus; reason: string }

export type LimitsLimit = LimitsSeat | LimitsFree

export type BillingInvoice = {
  id: string
  number: string
  status: BillingInvoiceStatus
  amountCents: number
  currency: string
  issuedAt: string
}

export type OnboardingStep = OnboardingOrganizationStep | OnboardingPersonalStep

export type ChannelInstallInfo = {
  id: ChannelInstallID
  provider: ChannelProvider
  workspace: string
  name: string
  installedBy: { id: AuthUserID; name: string } | null
  defaultSpace: { id: SpaceID; name: string } | null
  canUpdate: boolean
  createdAt: string
}

export type ChannelTriggerSetting = { id: ChannelTriggerID; prompt?: string }

export type ChannelTrigger = { id: ChannelTriggerID; title: string; description: string; defaultPrompt: string }

export type GitHubAccountStatus = {
  configured: boolean
  linked: { login: string | null } | null
  recentSignIn: boolean
  signInMethods: Array<GitHubAccountSignInMethod>
}

export type GitHostRepository = { kind: GitHostKind; url: string; name: string; description?: string }

export type AuthSignInProviders = { items: Array<AuthSignInProvider> }

export type InfraPulledBindings = {
  channels?: { [x: PrimitiveSlug]: ChannelTarget }
  profiles?: { [x: PrimitiveSlug]: Array<AppProfileSlug> }
  hand?: InfraBoundHand
}

export type InfraFactoryEdgeDeclaration = { agent: AgentName; max?: number; else?: AgentName; start?: FactoryStartMode }

export type InfraPulledSchedule = {
  name?: string
  agent?: AgentName
  cron: string
  timeZone: string
  message: string
  until?: string
  enabled?: boolean
}

export type WebhookPresetDeclaration = {
  app: PrimitiveSlug
  preset: PrimitiveSlug
  agent?: AgentName
  mode?: WebhookMode
}

export type ChannelDeclaration =
  | {
      kind: "slack"
      purpose: string
      agent?: AgentName
      fallback?: boolean
      triggers?: { [x: ChannelTriggerID]: { prompt?: string } }
    }
  | {
      kind: "github"
      purpose: string
      agent?: AgentName
      fallback?: boolean
      triggers?: { [x: ChannelTriggerID]: { prompt?: string } }
    }

export type InfraChange = {
  action: "create" | "update" | "archive"
  status?: "conflict" | "changed" | "new"
  kind: InfraKind
  path: string
  from?: string
  fields: Array<string>
  values?: Array<InfraValue>
  consequences?: Array<InfraConsequence>
}

export type InsightsRow = {
  key: string | null
  label: string | null
  sessions: number
  calls: number
  errors: number
  tokens: InsightsTokens
  cost: InsightsCost
  computeMs: number
  tasksDone: number | null
  prsMerged: number | null
  prsLinked: number | null
}

export type GitHubAccountMemberPage = {
  items: Array<GitHubAccountMember>
  page: number
  pageSize: number
  total: number
  linked: number
}

export type AuthMe = { user: AuthUser; organization: AuthOrganization | null }

export type AppListingSummary = {
  body: string | null
  categories: AppListingCategories
  examplePrompts: Array<string>
  toolCounts: { [x: PrimitiveSlug]: number }
}

export type TemplateListing = {
  body?: string | null
  categories?: AppListingCategories
  examplePrompts?: Array<string>
  worksWith?: { [x: PrimitiveSlug]: string }
  image?: string
}

export type SpaceCompute = {
  isPending: boolean
  shutdown: "running" | null
  lastShutdown: SpaceShutdownReport | null
  brainChange: SpaceBrainChange | null
  lastBrainChange: SpaceBrainChangeReport | null
  waitsForSave?: boolean
}

export type SessionHandMove = {
  id: SessionFilesMoveID
  to: SessionHandChoice
  name: string
  folder: string | null
  step: SessionHandStep
  isWaitingForDevice: boolean
  canCancel: boolean
}

export type SessionHandFailedMove = {
  id: SessionFilesMoveID
  to: SessionHandChoice
  name: string
  step: SessionHandStep
  reason: string
  canLeaveFiles: boolean
  at: string
}

export type SessionHandOffer = {
  hand: SessionHandChoice
  group: "cloud" | "own" | "shared" | "none"
  name: string
  ownerName: string | null
  isDefault: boolean
  isOnline: boolean
  offlineSince: string | null
  sessionsPerMachine: number | null
}

export type FactoryEntry = { agentId: string; maxRuns?: number; finish?: true; to?: Array<FactoryEdge> }

export type SpaceMemberInfo = SpaceMemberActive | SpaceMemberPending

export type SpaceJoinRequestPage = { items: Array<SpaceJoinRequestInfo>; page: number; pageSize: number; total: number }

export type OrganizationInviteLinkList = { items: Array<OrganizationInviteLinkInfo> }

export type MachineTemplateInfo = {
  id: MachineTemplateID
  organizationId: AuthOrganizationID
  name: string
  description: string | null
  provider: MachineProviderID
  config: JsonValue
  sessionsPerMachine: number
  sessionsPerEnvironment: number
  networking: MachineTemplateNetworking
  buildStatus: MachineTemplateBuildStatus
  image: string | null
  buildError: string | null
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export type InfraMachineDeclaration = {
  description?: string
  provider: MachineProviderID
  config: JsonValue
  networking?: MachineTemplateNetworking
  chatsPerMachine?: number
  sessionsPerEnvironment?: never
}

export type MachineProviderInfos = Array<MachineProviderInfo>

export type DevicePage = {
  items: Array<DeviceInfo>
  page: number
  pageSize: number
  total: number
  canConnect: boolean
}

export type PermissionRuleList = Array<PermissionRule>

export type ReferenceList = Array<ReferenceInfo>

export type FileSystemPage = {
  entries: Array<FileSystemEntry>
  cursor: string | null
  actions: Array<FileSystemAction>
}

export type TaskCommentInfo = {
  id: TaskCommentID
  taskId: TaskID
  body: string
  author: TaskActor
  editedAt: string | null
  canUpdate: boolean
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export type CredentialSkillRequirement = CredentialEnv | CredentialOAuthApp

export type AppProfileItem = {
  item: CredentialItem
  kind: CredentialRequirementKind
  label: CredentialEnvName
  name: string
  status: AppProfileItemStatus
  optional: boolean
  credentialId: CredentialID | null
  holder: CredentialAccount | null
}

export type CredentialText = {
  kind: "text"
  name: CredentialFieldName
  description?: string
  optional?: boolean
  message: string
  placeholder?: string
  when?: CredentialWhen
}

export type CredentialSelect = {
  kind: "select"
  name: CredentialFieldName
  description?: string
  optional?: boolean
  message: string
  options: [CredentialOption, ...Array<CredentialOption>]
  when?: CredentialWhen
}

export type WebhookPreset = {
  name: string
  description: string
  message: string
  signature?: WebhookSignature
  handshake?: WebhookExpression
  signedHandshake?: WebhookExpression
  filter?: WebhookExpression
  eventId?: WebhookExpression
  threadKey?: WebhookExpression
  title?: WebhookExpression
  secret: WebhookSecretSource
  setup: string
}

export type WebhookParser = {
  signature?: WebhookSignature
  handshake?: WebhookExpression
  signedHandshake?: WebhookExpression
  filter?: WebhookExpression
  eventId?: WebhookExpression
  threadKey?: WebhookExpression
  title?: WebhookExpression
}

export type WebhookCustomDeclaration = {
  name?: string
  agent?: AgentName
  message: string
  signature?: WebhookSignature
  handshake?: WebhookExpression
  signedHandshake?: WebhookExpression
  filter?: WebhookExpression
  eventId?: WebhookExpression
  threadKey?: WebhookExpression
  title?: WebhookExpression
  mode?: WebhookMode
}

export type CredentialOwner =
  | { kind: "org" }
  | { kind: "space"; spaceId: SpaceID }
  | { kind: "person"; userId: AuthUserID }
  | CredentialProfileOwner

export type AppListingTools = { [x: PrimitiveSlug]: Array<AppListingTool> }

export type McpInspectionResult = {
  reachable: boolean
  server: McpInspectionServer | null
  auth: McpInspectionAuth
  tools: Array<AppListingTool> | null
  readOnlyInferred: number
  source: "tools-list" | "server-card" | null
  problem: string | null
}

export type AgentMembershipPage = { items: Array<AgentMembershipInfo>; page: number; pageSize: number; total: number }

export type SessionPage = { items: Array<SessionInfo>; page: number; pageSize: number; total: number }

export type SessionClientAccess =
  | SessionReadyAccess
  | SessionStartingAccess
  | SessionFailedAccess
  | SessionStoppedAccess

export type SessionMessageUser = {
  id: SessionMessageID
  time: { created: number }
  text: string
  presentation?: SessionMessagePresentation
  files?: Array<SessionMessageFileAttachment>
  uploads?: Array<SessionMessageDriveFile>
  agents?: Array<SessionMessageAgentAttachment>
  skills?: Array<SessionMessageSkillAttachment>
  type: "user"
  sender?: SessionMessageSender
  channel?: ChannelOriginInfo
  schedule?: ScheduleOriginInfo
  webhook?: WebhookOriginInfo
  task?: TaskAssignmentInfo
}

export type SessionMessageToolCompleted = {
  status: "completed"
  input: { [x: string]: JsonValue }
  content: [SessionMessageToolContent, ...Array<SessionMessageToolContent>]
  metadata?: { [x: string]: JsonValue }
}

export type SessionMessageToolError = {
  status: "error"
  input: { [x: string]: JsonValue }
  error: SessionErrorInfo
  content?: [SessionMessageToolContent, ...Array<SessionMessageToolContent>]
  metadata?: { [x: string]: JsonValue }
}

export type SessionMessageRetry = { attempt: number; at: number; error: SessionErrorInfo }

export type SessionMessageCompactionFailed = {
  id: SessionMessageID
  time: { created: number }
  type: "compaction"
  status: "failed"
  reason: "auto" | "manual"
  error: SessionErrorInfo
  cost?: number
  tokens?: SessionMessageTokenUsage
}

export type SessionMessageIdle = {
  id: SessionMessageID
  time: { created: number }
  type: "idle"
  outcome: "succeeded" | "failed" | "interrupted"
  error?: SessionErrorInfo
}

export type SessionModelChoices = { models: Array<SessionModelChoice>; default?: SessionModelRef }

export type SessionLinksInfo = {
  tasks: Array<SessionLinksLinkedTask>
  pullRequests: Array<SessionLinksLinkedPullRequest>
  issues: Array<SessionLinksIssue>
  threads: Array<SessionLinksThread>
}

export type LabelPage = { items: Array<LabelInfo>; page: number; pageSize: number; total: number }

export type TaskInfo = {
  id: TaskID
  organizationId: AuthOrganizationID
  spaceId: SpaceID
  parentId: TaskID | null
  parent: TaskParent | null
  subtasks: TaskSubtasks | null
  number: number
  identifier: string
  title: string
  description: string | null
  status: TaskStatus
  priority: TaskPriority | null
  humanReview: boolean
  humanReviewReason: string | null
  dueAt: string | null
  agentId: AgentID | null
  ownerId: AuthUserID | null
  session: TaskAgentSession | null
  labels: Array<LabelSummary>
  links: Array<TaskLinkInfo>
  createdBy: TaskActor
  canUpdate: boolean
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export type TemplateInstallPreview = {
  digest: string
  changes: Array<TemplateInstallChange>
  problems: Array<TemplateInstallProblem>
}

export type TaskEventData =
  | TaskEventCreated
  | TaskEventAssigned
  | TaskEventStarted
  | TaskEventStatusChanged
  | TaskEventReviewRequested
  | TaskEventReviewed
  | TaskEventFinished
  | TaskEventFieldChanged
  | TaskEventLabelsChanged
  | TaskEventLinksChanged
  | TaskEventParentChanged
  | TaskEventArchived

export type ViewPage = { items: Array<ViewInfo>; page: number; pageSize: number; total: number }

export type ScheduleInfo = {
  id: ScheduleID
  spaceId: SpaceID
  slug: PrimitiveSlug
  name: string
  agentId: AgentID | null
  when: ScheduleWhen
  target: ScheduleTarget
  message: string
  ownerId: AuthUserID
  status: ScheduleStatus
  pausedReason: SchedulePauseReason | null
  nextRunAt: string | null
  lastRun: ScheduleLastRun | null
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export type ScheduleRunPage = { items: Array<ScheduleRunInfo>; page: number; pageSize: number; total: number }

export type WebhookRequestPage = { items: Array<WebhookRequestInfo>; page: number; pageSize: number; total: number }

export type WebhookTestResult = { items: Array<WebhookTested> }

export type ArtifactPage = { items: Array<ArtifactInfo>; page: number; pageSize: number; total: number }

export type OAuthAppPage = { items: Array<OAuthAppInfo>; page: number; pageSize: number; total: number }

export type RenInferenceKey = {
  id: string
  name: string
  prefix: string
  status: RenInferenceKeyStatus
  owner: RenInferenceKeyOwner
  expiresAt: string | null
  lastUsedAt: string | null
  createdAt: string
  canRevoke: boolean
}

export type RenInferenceCreatedKey = {
  id: string
  name: string
  prefix: string
  status: RenInferenceKeyStatus
  owner: RenInferenceKeyOwner
  expiresAt: string | null
  lastUsedAt: string | null
  createdAt: string
  canRevoke: boolean
  secret: string
  baseUrl: string
}

export type ProviderKey = { last4: string; savedBy: RenInferenceKeyOwner | null }

export type RenInferenceKeyUsage = {
  keyId: string
  charged: number
  calls: number
  failed: number
  models: Array<RenInferenceModelUsage>
}

export type RenInferenceHarnessPlan = {
  schemaVersion: number
  setupPlan: {
    operations: Array<RenInferenceHarnessOperation>
    verificationSteps: Array<RenInferenceHarnessVerificationStep>
  }
  warnings: Array<string>
}

export type ProviderModelList = { canManage: boolean; models: Array<ProviderModel> }

export type ProviderChoice = {
  id: string
  providerID: string
  name: string
  variants: Array<SessionModelVariant>
  providerName?: string
  method?: ModelsMethod
  price?: ModelsPrice
  rate?: ModelsRate
  free?: boolean
  description?: string
  defaultEffort?: string
  rank?: number
  featured?: true
  payer: InferenceBackendPayer
  problem?: ProviderProblem
}

export type LimitsInfo = { limits: Array<LimitsLimit>; credit: LimitsCredit | null; renCredit: number | null }

export type BillingInvoicePage = { invoices: Array<BillingInvoice>; nextPage: number | null }

export type OnboardingStepState = {
  step: OnboardingStep
  completedAt: string | null
  reward: OnboardingReward | null
  earnedMicroUsd: number
  earnedByCallerMicroUsd: number
}

export type ChannelInstallPage = { items: Array<ChannelInstallInfo>; page: number; pageSize: number; total: number }

export type ChannelMappingInfo = {
  id: ChannelMappingID
  installId: ChannelInstallID
  provider: ChannelProvider
  place: string
  placeName: string
  space: { id: SpaceID; name: string }
  agent: { id: AgentID; name: string } | null
  fallback: boolean
  fallbackUser: { id: AuthUserID; name: string } | null
  triggers: Array<ChannelTriggerSetting>
  createdAt: string
  updatedAt: string
}

export type ChannelInstallConnectRequest = {
  provider: ChannelProvider
  spaceId: SpaceID
  agentId?: AgentID
  triggers: Array<ChannelTriggerSetting>
}

export type ChannelInstallProviderInfo = { id: ChannelProvider; title: string; triggers: Array<ChannelTrigger> }

export type GitHostListing = { kind: GitHostKind; installed: boolean; repositories: Array<GitHostRepository> }

export type InfraFactoryDeclaration = {
  maxHandoffs?: number
  agents: Array<{ agent: AgentName; maxRuns?: number; finish?: true; to?: Array<InfraFactoryEdgeDeclaration> }>
}

export type InfraPlan = { changes: Array<InfraChange>; problems: Array<InfraProblem>; digest: string; lock: InfraLock }

export type InfraApplied = { changes: Array<InfraChange>; lock: InfraLock }

export type InsightsResult = { rows: Array<InsightsRow> }

export type AppRegistryInfo = {
  id: AppID
  slug: PrimitiveSlug
  name: string
  description: string
  icon: string | null
  listing: AppListingSummary
  managed: boolean
  revision: number
}

export type TemplateSummary = {
  kind?: "space"
  slug: PrimitiveSlug
  name: string
  description: string
  publisher: "ren"
  listing: TemplateListing
  onboarding?: { [x: PrimitiveSlug]: TemplateOnboardingTask }
}

export type TemplateDetail = {
  kind?: "space"
  slug: PrimitiveSlug
  name: string
  description: string
  publisher: "ren"
  listing: TemplateListing
  onboarding?: { [x: PrimitiveSlug]: TemplateOnboardingTask }
  fragment: { [x: string]: JsonValue }
  apps: Array<TemplateUsedApp>
}

export type SessionHandInfo = {
  hand: SessionHandChoice
  name: string
  folder: string | null
  state: SessionHandStatus
  replacedName?: string | null
  move: SessionHandMove | null
  failedMove: SessionHandFailedMove | null
  checkpoint: SessionHandCheckpoint | null
}

export type SessionHandOffers = Array<SessionHandOffer>

export type FactoryInfo = { maxHandoffs?: number; agents: Array<FactoryEntry> }

export type SpaceMemberPage = { items: Array<SpaceMemberInfo>; page: number; pageSize: number; total: number }

export type MachineTemplatePage = { items: Array<MachineTemplateInfo>; page: number; pageSize: number; total: number }

export type SettingsInfo = {
  instructions?: string
  model?: SessionModel
  defaultModels?: ModelTypesDefaults
  steps?: number
  timezone?: string
  permissions?: PermissionRuleList
  references?: ReferenceList
}

export type SkillSummary =
  | { type: "content"; description: string; requiredCredentials?: Array<CredentialSkillRequirement> }
  | {
      type: "upstream"
      requiredCredentials?: Array<CredentialSkillRequirement>
      upstream: { url: string; ref?: string; path: string }
    }

export type SkillContent = {
  type: "content"
  description: string
  requiredCredentials?: Array<CredentialSkillRequirement>
  instructions: string
  files?: { [x: string]: string }
}

export type AppProfileInfo = {
  id: AppProfileID
  appId: AppID
  appSlug: PrimitiveSlug
  slug: AppProfileSlug
  name: string
  kind: AppProfileKind
  userId: AuthUserID | null
  allSpaces: boolean
  spaces: Array<AppProfileSpaceRef>
  hiddenSpaces: number
  canAccess: boolean
  canShareEverySpace: boolean
  canAdd: Array<AppProfileSpaceShape>
  canRemove: Array<AppProfileSpaceShape>
  links: Array<AppProfileLink>
  items: Array<AppProfileItem>
  unused: Array<{ credentialId: CredentialID; label: CredentialEnvName }>
  oauthApps: Array<AppProfileOAuthAppGate>
  skipped: Array<AppProfileSkipped>
  createdBy: AuthUserID | null
  createdAt: string
  updatedAt: string
}

export type CredentialRequirement =
  | CredentialEnv
  | CredentialSecret
  | CredentialOAuthApp
  | CredentialText
  | CredentialSelect

export type WebhookInfo = {
  id: WebhookID
  spaceId: SpaceID
  slug: PrimitiveSlug
  name: string
  url: string
  preset: WebhookPresetOf | null
  ownerId: AuthUserID
  fallbackUserId: AuthUserID | null
  agentId: AgentID | null
  mode: WebhookMode
  modeReason: WebhookModeReason | null
  message: string | null
  parser: WebhookParser | null
  hasSigningSecret: boolean
  lastRequest: WebhookLastRequest | null
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export type WebhookDeclaration = WebhookPresetDeclaration | WebhookCustomDeclaration

export type CredentialInfo = {
  id: CredentialID
  organizationId: AuthOrganizationID
  owner: CredentialOwner
  label: CredentialEnvName
  name: string | null
  type: CredentialType
  keyPreview: string | null
  fieldNames: Array<string>
  hosts: Array<string>
  inject: CredentialInject
  delivery: CredentialDelivery
  account: CredentialAccount | null
  scopes: Array<string>
  status: CredentialStatus
  profileId: AppProfileID | null
  provider: CredentialProvider | null
  expiresAt: string | null
  createdBy: AuthUserID | null
  createdAt: string
  updatedAt: string
}

export type SessionMessageToolState =
  | SessionMessageToolStreaming
  | SessionMessageToolRunning
  | SessionMessageToolCompleted
  | SessionMessageToolError

export type SessionMessageCompaction =
  | SessionMessageCompactionRunning
  | SessionMessageCompactionCompleted
  | SessionMessageCompactionFailed

export type TaskPage = { items: Array<TaskInfo>; page: number; pageSize: number; total: number }

export type TaskEventInfo = {
  id: TaskEventID
  taskId: TaskID
  data: TaskEventData
  actor: TaskActor
  createdAt: string
}

export type SchedulePage = { items: Array<ScheduleInfo>; page: number; pageSize: number; total: number }

export type RenInferenceKeyList = { baseUrl: string; keys: Array<RenInferenceKey> }

export type ProviderInfo = {
  id: string
  name: string
  logo?: string
  payer: InferenceBackendPayer
  builtIn: boolean
  added: boolean
  enabled: boolean
  method?: ModelsMethod
  methods: Array<ModelsMethod>
  paste?: string
  signIn?: string
  fields: Array<InferenceBackendField>
  key: ProviderKey | null
  subscriptions: Array<RenInferenceConnection>
  modelTypes: { [x: string]: number }
  offers: Array<ModelTypesType>
  canManage: boolean
}

export type ProviderChoices = { models: Array<ProviderChoice> }

export type ProviderDefault = {
  operation: ModelTypesType
  chosen?: ModelTypesModelRef
  off: boolean
  offered: number
  choice?: ProviderChoice
  problem?: ProviderProblem
}

export type OnboardingChecklist = { steps: Array<OnboardingStepState>; dismissedAt: string | null }

export type ChannelMappingPage = { items: Array<ChannelMappingInfo>; page: number; pageSize: number; total: number }

export type ChannelPlaceInfo = {
  id: string
  name: string
  private: boolean
  anyoneCanWrite: boolean
  description?: string
  url?: string
  mapping: ChannelMappingInfo | null
}

export type ChannelInstallProviderInfos = { items: Array<ChannelInstallProviderInfo> }

export type AppRegistryPage = { items: Array<AppRegistryInfo>; page: number; pageSize: number; total: number }

export type SpaceInfo = {
  id: SpaceID
  organizationId: AuthOrganizationID
  kind: SpaceKind
  ownerUserId: AuthUserID | null
  slug: PrimitiveSlug
  name: string
  description: string | null
  icon: string | null
  brainScope: BrainScope
  brain: SpaceBrainMachine
  hand: SpaceHand
  defaultHand: SessionHandChoice
  isDefaultDeviceGone: boolean
  handProblem?: string
  compute: SpaceCompute
  memberCount: number
  membershipId: SpaceMembershipID | null
  factory: FactoryInfo
  canUpdate: boolean
  canJoin: boolean
  canRequestJoin: boolean
  joinRequestId: SpaceJoinRequestID | null
  canAddMember: boolean
  canRemoveMember: boolean
  canArchive: boolean
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export type SpaceSettingsInfo = { id: SpaceID; settings: SettingsInfo; canUpdate: boolean; updatedAt: string | null }

export type OrganizationSettingsInfo = {
  id: AuthOrganizationID
  settings: SettingsInfo
  canUpdate: boolean
  updatedAt: string | null
}

export type AgentInfo = {
  id: AgentID
  organizationId: AuthOrganizationID | null
  ownerSpaceId: SpaceID | null
  name: string
  description: string | null
  icon: string | null
  isSubagent: boolean
  settings: SettingsInfo
  canUpdate: boolean
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export type AgentDeclaration = { description?: string; isSubagent?: boolean; settings?: SettingsInfo }

export type SkillInfo =
  | SkillContent
  | {
      type: "upstream"
      requiredCredentials?: Array<CredentialSkillRequirement>
      upstream: { url: string; ref?: string; path: string }
    }

export type AppProfilePage = { items: Array<AppProfileInfo>; page: number; pageSize: number; total: number }

export type AppProfileReach = { profiles: Array<AppProfileInfo> }

export type AppProfileConnect = { appId: AppID; spaceId: SpaceID; profiles: Array<AppProfileInfo> }

export type McpInfo = {
  name: string
  description: string
  transport:
    | { type: "remote"; url: string }
    | { type: "local"; command: [string, ...Array<string>]; cwd?: string; env?: { [x: CredentialEnvName]: string } }
    | { type: "provider"; provider: CredentialProvider; integration: string }
    | { type: "managed"; server: PrimitiveSlug; replaces?: PrimitiveSlug }
  auth:
    | { type: "none" }
    | {
        type: "oauth"
        authorizationEndpoint?: string
        tokenEndpoint?: string
        scopes?: Array<string>
        tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
        client?: { clientId: string; resource?: string; redirectUri?: string }
      }
    | { type: "bearer"; credential: CredentialName }
    | { type: "header"; name: string; credential: CredentialName }
    | { type: "query"; name: string; credential: CredentialName }
    | { type: "basic"; username: CredentialName; password: CredentialName }
  timeouts?: McpTimeouts
  requiredCredentials?: Array<CredentialRequirement>
}

export type WebhookPage = { items: Array<WebhookInfo>; page: number; pageSize: number; total: number }

export type WebhookSecret = { record: WebhookInfo; secret: string }

export type CredentialPage = { items: Array<CredentialInfo>; page: number; pageSize: number; total: number }

export type SessionMessageTool = {
  type: "tool"
  id: string
  name: string
  executed?: boolean
  state: SessionMessageToolState
  time: { created: number; ran?: number; completed?: number }
}

export type TaskActivityInfo =
  | { id: TaskEventID; type: "event"; event: TaskEventInfo }
  | { id: TaskCommentID; type: "comment"; comment: TaskCommentInfo }

export type ProviderPage = { providers: Array<ProviderInfo> }

export type ProviderDefaults = { canManage: boolean; defaults: Array<ProviderDefault> }

export type OnboardingInfo = { organization: OnboardingChecklist; personal: OnboardingChecklist }

export type ChannelPlacePage = { items: Array<ChannelPlaceInfo>; page: number; pageSize: number; total: number }

export type SpacePage = { items: Array<SpaceInfo>; page: number; pageSize: number; total: number }

export type AgentPage = { items: Array<AgentInfo>; page: number; pageSize: number; total: number }

export type AppSkills = { [x: PrimitiveSlug]: SkillInfo }

export type AppInfo = {
  id: AppID
  slug: PrimitiveSlug
  organizationId: AuthOrganizationID | null
  ownerSpaceId: SpaceID | null
  name: string
  description: string
  icon: string | null
  requiredCredentials?: Array<CredentialRequirement>
  environment?: PackagesSetup
  skills: { [x: PrimitiveSlug]: SkillSummary }
  mcps: { [x: PrimitiveSlug]: McpInfo }
  dependsOn?: Array<PrimitiveSlug>
  webhooks?: { [x: PrimitiveSlug]: WebhookPreset }
  revision: number
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export type SessionMessageContent = SessionMessageText | SessionMessageReasoning | SessionMessageTool

export type TaskActivityPage = { items: Array<TaskActivityInfo>; page: number; pageSize: number; total: number }

export type InfraPulledApp = {
  name: string
  description: string
  requiredCredentials?: Array<CredentialRequirement>
  mcps: { [x: PrimitiveSlug]: McpInfo }
  dependsOn?: Array<PrimitiveSlug>
  webhooks?: { [x: PrimitiveSlug]: WebhookPreset }
  skills: AppSkills
  icon?: string
  environment?: PackagesSetup
}

export type AppPage = { items: Array<AppInfo>; page: number; pageSize: number; total: number }

export type SessionMessageAssistant = {
  id: SessionMessageID
  time: { created: number; streamed?: number; completed?: number }
  type: "assistant"
  agent: string
  model: SessionModelRef
  content: Array<SessionMessageContent>
  snapshot?: { start?: string; end?: string; files?: Array<string> }
  finish?: "stop" | "length" | "tool-calls" | "content-filter" | "error" | "unknown"
  cost?: number
  tokens?: SessionMessageTokenUsage
  error?: SessionErrorInfo
  retry?: SessionMessageRetry
}

export type InfraPulledSpace = {
  name: string
  description?: string | null
  brainScope?: BrainScope
  brain?: InfraSpaceBrain
  hand?: InfraSpaceHand
  settings: SettingsInfo
  factory?: InfraFactoryDeclaration
  agents: { [x: AgentName]: AgentDeclaration }
  apps: { [x: PrimitiveSlug]: InfraPulledApp }
  schedules: { [x: PrimitiveSlug]: InfraPulledSchedule }
  webhooks: { [x: PrimitiveSlug]: WebhookDeclaration }
  channels: { [x: PrimitiveSlug]: ChannelDeclaration }
  memory?: MemoryFiles
  uses: InfraUses
}

export type SessionMessageInfo =
  | SessionMessageAgentSwitched
  | SessionMessageModelSwitched
  | SessionMessageUser
  | SessionMessageSynthetic
  | SessionMessageSystem
  | SessionMessageSkill
  | SessionMessageShell
  | SessionMessageAssistant
  | SessionMessageCompaction
  | SessionMessageIdle

export type InfraPulled = {
  bindings: {
    organization: string
    profiles: { [x: PrimitiveSlug]: { [x: AppProfileSlug]: InfraProfileDeclaration } }
    spaces: { [x: PrimitiveSlug]: InfraPulledBindings }
  }
  spec: {
    org: { settings: SettingsInfo }
    memory?: MemoryFiles
    machines: { [x: string]: InfraMachineDeclaration }
    spaces: { [x: PrimitiveSlug]: InfraPulledSpace }
  }
  lock: InfraLock
  write: Array<string>
  remove: Array<string>
  conflicts: Array<InfraChange>
}

export type SessionMessagePage = { items: Array<SessionMessageInfo>; cursor: { previous?: string; next?: string } }

export type UnauthorizedError = { readonly _tag: "UnauthorizedError"; readonly message: string }
export const isUnauthorizedError = (value: unknown): value is UnauthorizedError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "UnauthorizedError"

export type ConflictError = {
  readonly _tag: "ConflictError"
  readonly message: string
  readonly resource?: string | undefined
}
export const isConflictError = (value: unknown): value is ConflictError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ConflictError"

export type ForbiddenError = { readonly _tag: "ForbiddenError"; readonly message: string }
export const isForbiddenError = (value: unknown): value is ForbiddenError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ForbiddenError"

export type NotFoundError = {
  readonly _tag: "NotFoundError"
  readonly message: string
  readonly resource?: string | undefined
}
export const isNotFoundError = (value: unknown): value is NotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "NotFoundError"

export type InvalidRequestError = {
  readonly _tag: "InvalidRequestError"
  readonly message: string
  readonly field?: string | undefined
}
export const isInvalidRequestError = (value: unknown): value is InvalidRequestError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "InvalidRequestError"

export type UnavailableError = {
  readonly _tag: "UnavailableError"
  readonly message: string
  readonly retryAfterMs: number
}
export const isUnavailableError = (value: unknown): value is UnavailableError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "UnavailableError"

export type TooManyRequestsError = {
  readonly _tag: "TooManyRequestsError"
  readonly message: string
  readonly retryAfterMs: number
}
export const isTooManyRequestsError = (value: unknown): value is TooManyRequestsError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "TooManyRequestsError"

export type TooLargeError = { readonly _tag: "TooLargeError"; readonly message: string }
export const isTooLargeError = (value: unknown): value is TooLargeError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "TooLargeError"

export type HealthGetOutput = HealthInfo

export type MeGetOutput = AuthMe

export type MeRequestDeletionOutput = void

export type InvitationPreviewInput = { readonly id: { readonly id: string }["id"] }

export type InvitationPreviewOutput = InvitationPreview

export type SpaceListInput = {
  readonly joined?: {
    readonly joined?: boolean | undefined
    readonly kind?: ("shared" | "private") | undefined
    readonly page: number
    readonly pageSize: number
  }["joined"]
  readonly kind?: {
    readonly joined?: boolean | undefined
    readonly kind?: ("shared" | "private") | undefined
    readonly page: number
    readonly pageSize: number
  }["kind"]
  readonly page: {
    readonly joined?: boolean | undefined
    readonly kind?: ("shared" | "private") | undefined
    readonly page: number
    readonly pageSize: number
  }["page"]
  readonly pageSize: {
    readonly joined?: boolean | undefined
    readonly kind?: ("shared" | "private") | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type SpaceListOutput = SpacePage

export type SpaceGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type SpaceGetOutput = SpaceInfo

export type SpaceCreateInput = {
  readonly name: {
    readonly name: string
    readonly slug?: string | undefined
    readonly description?: string | undefined
  }["name"]
  readonly slug?: {
    readonly name: string
    readonly slug?: string | undefined
    readonly description?: string | undefined
  }["slug"]
  readonly description?: {
    readonly name: string
    readonly slug?: string | undefined
    readonly description?: string | undefined
  }["description"]
}

export type SpaceCreateOutput = SpaceInfo

export type SpaceUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly factory?: {
    readonly factory?: {
      readonly maxHandoffs?: number
      readonly agents: ReadonlyArray<{
        readonly agentId: string
        readonly maxRuns?: number
        readonly finish?: true
        readonly to?: ReadonlyArray<{
          readonly agentId: string
          readonly max?: number
          readonly else?: string
          readonly start?: "new" | "continue"
        }>
      }>
    } | null
    readonly name?: string | null
    readonly description?: string | null | null
    readonly icon?: string | null | null
    readonly brainScope?: ("session" | "space") | null
    readonly brain?: {
      readonly provider: string | null
      readonly machineTemplateId?: string | null | null
      readonly environmentTemplateId?: string | null | null
    } | null
    readonly hand?:
      | (
          | (
              | { readonly placement: "colocated" }
              | { readonly placement: "remote"; readonly machineTemplateId: string }
              | { readonly placement: "standard" }
              | { readonly placement: "device"; readonly deviceId: string }
              | { readonly placement: "none" }
            )
          | { readonly placement: "remote"; readonly environmentTemplateId: string }
        )
      | null
  }["factory"]
  readonly name?: {
    readonly factory?: {
      readonly maxHandoffs?: number
      readonly agents: ReadonlyArray<{
        readonly agentId: string
        readonly maxRuns?: number
        readonly finish?: true
        readonly to?: ReadonlyArray<{
          readonly agentId: string
          readonly max?: number
          readonly else?: string
          readonly start?: "new" | "continue"
        }>
      }>
    } | null
    readonly name?: string | null
    readonly description?: string | null | null
    readonly icon?: string | null | null
    readonly brainScope?: ("session" | "space") | null
    readonly brain?: {
      readonly provider: string | null
      readonly machineTemplateId?: string | null | null
      readonly environmentTemplateId?: string | null | null
    } | null
    readonly hand?:
      | (
          | (
              | { readonly placement: "colocated" }
              | { readonly placement: "remote"; readonly machineTemplateId: string }
              | { readonly placement: "standard" }
              | { readonly placement: "device"; readonly deviceId: string }
              | { readonly placement: "none" }
            )
          | { readonly placement: "remote"; readonly environmentTemplateId: string }
        )
      | null
  }["name"]
  readonly description?: {
    readonly factory?: {
      readonly maxHandoffs?: number
      readonly agents: ReadonlyArray<{
        readonly agentId: string
        readonly maxRuns?: number
        readonly finish?: true
        readonly to?: ReadonlyArray<{
          readonly agentId: string
          readonly max?: number
          readonly else?: string
          readonly start?: "new" | "continue"
        }>
      }>
    } | null
    readonly name?: string | null
    readonly description?: string | null | null
    readonly icon?: string | null | null
    readonly brainScope?: ("session" | "space") | null
    readonly brain?: {
      readonly provider: string | null
      readonly machineTemplateId?: string | null | null
      readonly environmentTemplateId?: string | null | null
    } | null
    readonly hand?:
      | (
          | (
              | { readonly placement: "colocated" }
              | { readonly placement: "remote"; readonly machineTemplateId: string }
              | { readonly placement: "standard" }
              | { readonly placement: "device"; readonly deviceId: string }
              | { readonly placement: "none" }
            )
          | { readonly placement: "remote"; readonly environmentTemplateId: string }
        )
      | null
  }["description"]
  readonly icon?: {
    readonly factory?: {
      readonly maxHandoffs?: number
      readonly agents: ReadonlyArray<{
        readonly agentId: string
        readonly maxRuns?: number
        readonly finish?: true
        readonly to?: ReadonlyArray<{
          readonly agentId: string
          readonly max?: number
          readonly else?: string
          readonly start?: "new" | "continue"
        }>
      }>
    } | null
    readonly name?: string | null
    readonly description?: string | null | null
    readonly icon?: string | null | null
    readonly brainScope?: ("session" | "space") | null
    readonly brain?: {
      readonly provider: string | null
      readonly machineTemplateId?: string | null | null
      readonly environmentTemplateId?: string | null | null
    } | null
    readonly hand?:
      | (
          | (
              | { readonly placement: "colocated" }
              | { readonly placement: "remote"; readonly machineTemplateId: string }
              | { readonly placement: "standard" }
              | { readonly placement: "device"; readonly deviceId: string }
              | { readonly placement: "none" }
            )
          | { readonly placement: "remote"; readonly environmentTemplateId: string }
        )
      | null
  }["icon"]
  readonly brainScope?: {
    readonly factory?: {
      readonly maxHandoffs?: number
      readonly agents: ReadonlyArray<{
        readonly agentId: string
        readonly maxRuns?: number
        readonly finish?: true
        readonly to?: ReadonlyArray<{
          readonly agentId: string
          readonly max?: number
          readonly else?: string
          readonly start?: "new" | "continue"
        }>
      }>
    } | null
    readonly name?: string | null
    readonly description?: string | null | null
    readonly icon?: string | null | null
    readonly brainScope?: ("session" | "space") | null
    readonly brain?: {
      readonly provider: string | null
      readonly machineTemplateId?: string | null | null
      readonly environmentTemplateId?: string | null | null
    } | null
    readonly hand?:
      | (
          | (
              | { readonly placement: "colocated" }
              | { readonly placement: "remote"; readonly machineTemplateId: string }
              | { readonly placement: "standard" }
              | { readonly placement: "device"; readonly deviceId: string }
              | { readonly placement: "none" }
            )
          | { readonly placement: "remote"; readonly environmentTemplateId: string }
        )
      | null
  }["brainScope"]
  readonly brain?: {
    readonly factory?: {
      readonly maxHandoffs?: number
      readonly agents: ReadonlyArray<{
        readonly agentId: string
        readonly maxRuns?: number
        readonly finish?: true
        readonly to?: ReadonlyArray<{
          readonly agentId: string
          readonly max?: number
          readonly else?: string
          readonly start?: "new" | "continue"
        }>
      }>
    } | null
    readonly name?: string | null
    readonly description?: string | null | null
    readonly icon?: string | null | null
    readonly brainScope?: ("session" | "space") | null
    readonly brain?: {
      readonly provider: string | null
      readonly machineTemplateId?: string | null | null
      readonly environmentTemplateId?: string | null | null
    } | null
    readonly hand?:
      | (
          | (
              | { readonly placement: "colocated" }
              | { readonly placement: "remote"; readonly machineTemplateId: string }
              | { readonly placement: "standard" }
              | { readonly placement: "device"; readonly deviceId: string }
              | { readonly placement: "none" }
            )
          | { readonly placement: "remote"; readonly environmentTemplateId: string }
        )
      | null
  }["brain"]
  readonly hand?: {
    readonly factory?: {
      readonly maxHandoffs?: number
      readonly agents: ReadonlyArray<{
        readonly agentId: string
        readonly maxRuns?: number
        readonly finish?: true
        readonly to?: ReadonlyArray<{
          readonly agentId: string
          readonly max?: number
          readonly else?: string
          readonly start?: "new" | "continue"
        }>
      }>
    } | null
    readonly name?: string | null
    readonly description?: string | null | null
    readonly icon?: string | null | null
    readonly brainScope?: ("session" | "space") | null
    readonly brain?: {
      readonly provider: string | null
      readonly machineTemplateId?: string | null | null
      readonly environmentTemplateId?: string | null | null
    } | null
    readonly hand?:
      | (
          | (
              | { readonly placement: "colocated" }
              | { readonly placement: "remote"; readonly machineTemplateId: string }
              | { readonly placement: "standard" }
              | { readonly placement: "device"; readonly deviceId: string }
              | { readonly placement: "none" }
            )
          | { readonly placement: "remote"; readonly environmentTemplateId: string }
        )
      | null
  }["hand"]
}

export type SpaceUpdateOutput = SpaceInfo

export type SpaceArchiveInput = { readonly id: { readonly id: string }["id"] }

export type SpaceArchiveOutput = SpaceInfo

export type SpaceShutdownInput = { readonly id: { readonly id: string }["id"] }

export type SpaceShutdownOutput = SpaceInfo

export type SpaceBrainPreviewInput = { readonly id: { readonly id: string }["id"] }

export type SpaceBrainPreviewOutput = SpaceBrainChangePreview

export type SpaceBrainChangeInput = {
  readonly id: { readonly id: string }["id"]
  readonly brain: {
    readonly brain: {
      readonly provider: string | null
      readonly machineTemplateId?: string | null | undefined
      readonly environmentTemplateId?: string | null | undefined
    }
    readonly ownHandTo?:
      | (
          | { readonly placement: "colocated" }
          | { readonly placement: "remote"; readonly machineTemplateId: string }
          | { readonly placement: "standard" }
          | { readonly placement: "device"; readonly deviceId: string }
          | { readonly placement: "none" }
        )
      | undefined
    readonly hand?:
      | (
          | (
              | { readonly placement: "colocated" }
              | { readonly placement: "remote"; readonly machineTemplateId: string }
              | { readonly placement: "standard" }
              | { readonly placement: "device"; readonly deviceId: string }
              | { readonly placement: "none" }
            )
          | { readonly placement: "remote"; readonly environmentTemplateId: string }
        )
      | undefined
    readonly brainScope?: ("session" | "space") | undefined
    readonly leaveFilesOf?: ReadonlyArray<string> | undefined
  }["brain"]
  readonly ownHandTo?: {
    readonly brain: {
      readonly provider: string | null
      readonly machineTemplateId?: string | null | undefined
      readonly environmentTemplateId?: string | null | undefined
    }
    readonly ownHandTo?:
      | (
          | { readonly placement: "colocated" }
          | { readonly placement: "remote"; readonly machineTemplateId: string }
          | { readonly placement: "standard" }
          | { readonly placement: "device"; readonly deviceId: string }
          | { readonly placement: "none" }
        )
      | undefined
    readonly hand?:
      | (
          | (
              | { readonly placement: "colocated" }
              | { readonly placement: "remote"; readonly machineTemplateId: string }
              | { readonly placement: "standard" }
              | { readonly placement: "device"; readonly deviceId: string }
              | { readonly placement: "none" }
            )
          | { readonly placement: "remote"; readonly environmentTemplateId: string }
        )
      | undefined
    readonly brainScope?: ("session" | "space") | undefined
    readonly leaveFilesOf?: ReadonlyArray<string> | undefined
  }["ownHandTo"]
  readonly hand?: {
    readonly brain: {
      readonly provider: string | null
      readonly machineTemplateId?: string | null | undefined
      readonly environmentTemplateId?: string | null | undefined
    }
    readonly ownHandTo?:
      | (
          | { readonly placement: "colocated" }
          | { readonly placement: "remote"; readonly machineTemplateId: string }
          | { readonly placement: "standard" }
          | { readonly placement: "device"; readonly deviceId: string }
          | { readonly placement: "none" }
        )
      | undefined
    readonly hand?:
      | (
          | (
              | { readonly placement: "colocated" }
              | { readonly placement: "remote"; readonly machineTemplateId: string }
              | { readonly placement: "standard" }
              | { readonly placement: "device"; readonly deviceId: string }
              | { readonly placement: "none" }
            )
          | { readonly placement: "remote"; readonly environmentTemplateId: string }
        )
      | undefined
    readonly brainScope?: ("session" | "space") | undefined
    readonly leaveFilesOf?: ReadonlyArray<string> | undefined
  }["hand"]
  readonly brainScope?: {
    readonly brain: {
      readonly provider: string | null
      readonly machineTemplateId?: string | null | undefined
      readonly environmentTemplateId?: string | null | undefined
    }
    readonly ownHandTo?:
      | (
          | { readonly placement: "colocated" }
          | { readonly placement: "remote"; readonly machineTemplateId: string }
          | { readonly placement: "standard" }
          | { readonly placement: "device"; readonly deviceId: string }
          | { readonly placement: "none" }
        )
      | undefined
    readonly hand?:
      | (
          | (
              | { readonly placement: "colocated" }
              | { readonly placement: "remote"; readonly machineTemplateId: string }
              | { readonly placement: "standard" }
              | { readonly placement: "device"; readonly deviceId: string }
              | { readonly placement: "none" }
            )
          | { readonly placement: "remote"; readonly environmentTemplateId: string }
        )
      | undefined
    readonly brainScope?: ("session" | "space") | undefined
    readonly leaveFilesOf?: ReadonlyArray<string> | undefined
  }["brainScope"]
  readonly leaveFilesOf?: {
    readonly brain: {
      readonly provider: string | null
      readonly machineTemplateId?: string | null | undefined
      readonly environmentTemplateId?: string | null | undefined
    }
    readonly ownHandTo?:
      | (
          | { readonly placement: "colocated" }
          | { readonly placement: "remote"; readonly machineTemplateId: string }
          | { readonly placement: "standard" }
          | { readonly placement: "device"; readonly deviceId: string }
          | { readonly placement: "none" }
        )
      | undefined
    readonly hand?:
      | (
          | (
              | { readonly placement: "colocated" }
              | { readonly placement: "remote"; readonly machineTemplateId: string }
              | { readonly placement: "standard" }
              | { readonly placement: "device"; readonly deviceId: string }
              | { readonly placement: "none" }
            )
          | { readonly placement: "remote"; readonly environmentTemplateId: string }
        )
      | undefined
    readonly brainScope?: ("session" | "space") | undefined
    readonly leaveFilesOf?: ReadonlyArray<string> | undefined
  }["leaveFilesOf"]
}

export type SpaceBrainChangeOutput = SpaceInfo

export type SpaceMemberListInput = {
  readonly spaceId?: {
    readonly spaceId?: string | undefined
    readonly userId?: string | undefined
    readonly status?: ("active" | "pending") | undefined
    readonly page: number
    readonly pageSize: number
  }["spaceId"]
  readonly userId?: {
    readonly spaceId?: string | undefined
    readonly userId?: string | undefined
    readonly status?: ("active" | "pending") | undefined
    readonly page: number
    readonly pageSize: number
  }["userId"]
  readonly status?: {
    readonly spaceId?: string | undefined
    readonly userId?: string | undefined
    readonly status?: ("active" | "pending") | undefined
    readonly page: number
    readonly pageSize: number
  }["status"]
  readonly page: {
    readonly spaceId?: string | undefined
    readonly userId?: string | undefined
    readonly status?: ("active" | "pending") | undefined
    readonly page: number
    readonly pageSize: number
  }["page"]
  readonly pageSize: {
    readonly spaceId?: string | undefined
    readonly userId?: string | undefined
    readonly status?: ("active" | "pending") | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type SpaceMemberListOutput = SpaceMemberPage

export type SpaceMemberCreateInput = {
  readonly payload:
    | { readonly spaceId: string; readonly userId: string }
    | { readonly spaceId: string; readonly email: string }
}

export type SpaceMemberCreateOutput = SpaceMemberInfo

export type SpaceMemberArchiveInput = { readonly id: { readonly id: string | string }["id"] }

export type SpaceMemberArchiveOutput = SpaceMemberInfo

export type SpaceJoinRequestListInput = {
  readonly spaceId?: {
    readonly spaceId?: string | undefined
    readonly status?: ("pending" | "approved" | "declined" | "cancelled") | undefined
    readonly page: number
    readonly pageSize: number
  }["spaceId"]
  readonly status?: {
    readonly spaceId?: string | undefined
    readonly status?: ("pending" | "approved" | "declined" | "cancelled") | undefined
    readonly page: number
    readonly pageSize: number
  }["status"]
  readonly page: {
    readonly spaceId?: string | undefined
    readonly status?: ("pending" | "approved" | "declined" | "cancelled") | undefined
    readonly page: number
    readonly pageSize: number
  }["page"]
  readonly pageSize: {
    readonly spaceId?: string | undefined
    readonly status?: ("pending" | "approved" | "declined" | "cancelled") | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type SpaceJoinRequestListOutput = SpaceJoinRequestPage

export type SpaceJoinRequestCreateInput = {
  readonly spaceId: { readonly spaceId: string; readonly note?: string | undefined }["spaceId"]
  readonly note?: { readonly spaceId: string; readonly note?: string | undefined }["note"]
}

export type SpaceJoinRequestCreateOutput = SpaceJoinRequestInfo

export type SpaceJoinRequestApproveInput = { readonly id: { readonly id: string }["id"] }

export type SpaceJoinRequestApproveOutput = SpaceJoinRequestInfo

export type SpaceJoinRequestDeclineInput = { readonly id: { readonly id: string }["id"] }

export type SpaceJoinRequestDeclineOutput = SpaceJoinRequestInfo

export type SpaceJoinRequestCancelInput = { readonly id: { readonly id: string }["id"] }

export type SpaceJoinRequestCancelOutput = SpaceJoinRequestInfo

export type SpaceInviteLinkGetInput = { readonly id: { readonly id: string }["id"] }

export type SpaceInviteLinkGetOutput = SpaceInviteLinkInfo

export type SpaceInviteLinkResetInput = { readonly id: { readonly id: string }["id"] }

export type SpaceInviteLinkResetOutput = SpaceInviteLinkInfo

export type JoinLinkPreviewInput = { readonly token: { readonly token: string }["token"] }

export type JoinLinkPreviewOutput = SpaceInviteLinkPreview

export type JoinLinkAcceptInput = { readonly token: { readonly token: string }["token"] }

export type JoinLinkAcceptOutput = SpaceInviteLinkJoined

export type OrganizationInviteLinkCreateInput = {
  readonly spaceIds: { readonly spaceIds: ReadonlyArray<string>; readonly expiresIn: "1d" | "7d" | "30d" }["spaceIds"]
  readonly expiresIn: { readonly spaceIds: ReadonlyArray<string>; readonly expiresIn: "1d" | "7d" | "30d" }["expiresIn"]
}

export type OrganizationInviteLinkCreateOutput = OrganizationInviteLinkInfo

export type OrganizationInviteLinkListOutput = OrganizationInviteLinkList

export type OrganizationInviteLinkRevokeInput = { readonly id: { readonly id: string }["id"] }

export type OrganizationInviteLinkRevokeOutput = void

export type OrganizationJoinLinkPreviewInput = { readonly token: { readonly token: string }["token"] }

export type OrganizationJoinLinkPreviewOutput = OrganizationInviteLinkPreview

export type OrganizationJoinLinkAcceptInput = { readonly token: { readonly token: string }["token"] }

export type OrganizationJoinLinkAcceptOutput = OrganizationInviteLinkJoined

export type MachineTemplateListInput = {
  readonly page: { readonly page: number; readonly pageSize: number }["page"]
  readonly pageSize: { readonly page: number; readonly pageSize: number }["pageSize"]
}

export type MachineTemplateListOutput = MachineTemplatePage

export type MachineTemplateGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type MachineTemplateGetOutput = MachineTemplateInfo

export type MachineTemplateCreateInput = {
  readonly name: {
    readonly name: string
    readonly description?: string | null
    readonly provider: string
    readonly config: JsonValue
    readonly sessionsPerMachine?: number | null
    readonly sessionsPerEnvironment?: number | null
    readonly networking?:
      | { readonly type: "unrestricted" }
      | {
          readonly type: "limited"
          readonly allowPackageManagers: boolean
          readonly allowMcpServers: boolean
          readonly allowedHosts: ReadonlyArray<string>
        }
  }["name"]
  readonly description?: {
    readonly name: string
    readonly description?: string | null
    readonly provider: string
    readonly config: JsonValue
    readonly sessionsPerMachine?: number | null
    readonly sessionsPerEnvironment?: number | null
    readonly networking?:
      | { readonly type: "unrestricted" }
      | {
          readonly type: "limited"
          readonly allowPackageManagers: boolean
          readonly allowMcpServers: boolean
          readonly allowedHosts: ReadonlyArray<string>
        }
  }["description"]
  readonly provider: {
    readonly name: string
    readonly description?: string | null
    readonly provider: string
    readonly config: JsonValue
    readonly sessionsPerMachine?: number | null
    readonly sessionsPerEnvironment?: number | null
    readonly networking?:
      | { readonly type: "unrestricted" }
      | {
          readonly type: "limited"
          readonly allowPackageManagers: boolean
          readonly allowMcpServers: boolean
          readonly allowedHosts: ReadonlyArray<string>
        }
  }["provider"]
  readonly config: {
    readonly name: string
    readonly description?: string | null
    readonly provider: string
    readonly config: JsonValue
    readonly sessionsPerMachine?: number | null
    readonly sessionsPerEnvironment?: number | null
    readonly networking?:
      | { readonly type: "unrestricted" }
      | {
          readonly type: "limited"
          readonly allowPackageManagers: boolean
          readonly allowMcpServers: boolean
          readonly allowedHosts: ReadonlyArray<string>
        }
  }["config"]
  readonly sessionsPerMachine?: {
    readonly name: string
    readonly description?: string | null
    readonly provider: string
    readonly config: JsonValue
    readonly sessionsPerMachine?: number | null
    readonly sessionsPerEnvironment?: number | null
    readonly networking?:
      | { readonly type: "unrestricted" }
      | {
          readonly type: "limited"
          readonly allowPackageManagers: boolean
          readonly allowMcpServers: boolean
          readonly allowedHosts: ReadonlyArray<string>
        }
  }["sessionsPerMachine"]
  readonly sessionsPerEnvironment?: {
    readonly name: string
    readonly description?: string | null
    readonly provider: string
    readonly config: JsonValue
    readonly sessionsPerMachine?: number | null
    readonly sessionsPerEnvironment?: number | null
    readonly networking?:
      | { readonly type: "unrestricted" }
      | {
          readonly type: "limited"
          readonly allowPackageManagers: boolean
          readonly allowMcpServers: boolean
          readonly allowedHosts: ReadonlyArray<string>
        }
  }["sessionsPerEnvironment"]
  readonly networking: {
    readonly name: string
    readonly description?: string | null
    readonly provider: string
    readonly config: JsonValue
    readonly sessionsPerMachine?: number | null
    readonly sessionsPerEnvironment?: number | null
    readonly networking?:
      | { readonly type: "unrestricted" }
      | {
          readonly type: "limited"
          readonly allowPackageManagers: boolean
          readonly allowMcpServers: boolean
          readonly allowedHosts: ReadonlyArray<string>
        }
  }["networking"]
}

export type MachineTemplateCreateOutput = MachineTemplateInfo

export type MachineTemplateUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly name?: {
    readonly name?: string | undefined
    readonly description?: string | null | undefined
    readonly config?: JsonValue | undefined
    readonly sessionsPerMachine?: number | undefined
    readonly sessionsPerEnvironment?: number | undefined
    readonly networking?:
      | (
          | { readonly type: "unrestricted" }
          | {
              readonly type: "limited"
              readonly allowPackageManagers: boolean
              readonly allowMcpServers: boolean
              readonly allowedHosts: ReadonlyArray<string>
            }
        )
      | undefined
  }["name"]
  readonly description?: {
    readonly name?: string | undefined
    readonly description?: string | null | undefined
    readonly config?: JsonValue | undefined
    readonly sessionsPerMachine?: number | undefined
    readonly sessionsPerEnvironment?: number | undefined
    readonly networking?:
      | (
          | { readonly type: "unrestricted" }
          | {
              readonly type: "limited"
              readonly allowPackageManagers: boolean
              readonly allowMcpServers: boolean
              readonly allowedHosts: ReadonlyArray<string>
            }
        )
      | undefined
  }["description"]
  readonly config?: {
    readonly name?: string | undefined
    readonly description?: string | null | undefined
    readonly config?: JsonValue | undefined
    readonly sessionsPerMachine?: number | undefined
    readonly sessionsPerEnvironment?: number | undefined
    readonly networking?:
      | (
          | { readonly type: "unrestricted" }
          | {
              readonly type: "limited"
              readonly allowPackageManagers: boolean
              readonly allowMcpServers: boolean
              readonly allowedHosts: ReadonlyArray<string>
            }
        )
      | undefined
  }["config"]
  readonly sessionsPerMachine?: {
    readonly name?: string | undefined
    readonly description?: string | null | undefined
    readonly config?: JsonValue | undefined
    readonly sessionsPerMachine?: number | undefined
    readonly sessionsPerEnvironment?: number | undefined
    readonly networking?:
      | (
          | { readonly type: "unrestricted" }
          | {
              readonly type: "limited"
              readonly allowPackageManagers: boolean
              readonly allowMcpServers: boolean
              readonly allowedHosts: ReadonlyArray<string>
            }
        )
      | undefined
  }["sessionsPerMachine"]
  readonly sessionsPerEnvironment?: {
    readonly name?: string | undefined
    readonly description?: string | null | undefined
    readonly config?: JsonValue | undefined
    readonly sessionsPerMachine?: number | undefined
    readonly sessionsPerEnvironment?: number | undefined
    readonly networking?:
      | (
          | { readonly type: "unrestricted" }
          | {
              readonly type: "limited"
              readonly allowPackageManagers: boolean
              readonly allowMcpServers: boolean
              readonly allowedHosts: ReadonlyArray<string>
            }
        )
      | undefined
  }["sessionsPerEnvironment"]
  readonly networking?: {
    readonly name?: string | undefined
    readonly description?: string | null | undefined
    readonly config?: JsonValue | undefined
    readonly sessionsPerMachine?: number | undefined
    readonly sessionsPerEnvironment?: number | undefined
    readonly networking?:
      | (
          | { readonly type: "unrestricted" }
          | {
              readonly type: "limited"
              readonly allowPackageManagers: boolean
              readonly allowMcpServers: boolean
              readonly allowedHosts: ReadonlyArray<string>
            }
        )
      | undefined
  }["networking"]
}

export type MachineTemplateUpdateOutput = MachineTemplateInfo

export type MachineTemplateArchiveInput = { readonly id: { readonly id: string }["id"] }

export type MachineTemplateArchiveOutput = MachineTemplateInfo

export type MachineTemplateRetryBuildInput = { readonly id: { readonly id: string }["id"] }

export type MachineTemplateRetryBuildOutput = MachineTemplateInfo

export type MachineTemplateAffectedSpacesInput = { readonly id: { readonly id: string }["id"] }

export type MachineTemplateAffectedSpacesOutput = MachineTemplateAffectedSpaces

export type MachineTemplatePreviewUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly name?: {
    readonly name?: string | undefined
    readonly description?: string | null | undefined
    readonly config?: JsonValue | undefined
    readonly sessionsPerMachine?: number | undefined
    readonly sessionsPerEnvironment?: number | undefined
    readonly networking?:
      | (
          | { readonly type: "unrestricted" }
          | {
              readonly type: "limited"
              readonly allowPackageManagers: boolean
              readonly allowMcpServers: boolean
              readonly allowedHosts: ReadonlyArray<string>
            }
        )
      | undefined
  }["name"]
  readonly description?: {
    readonly name?: string | undefined
    readonly description?: string | null | undefined
    readonly config?: JsonValue | undefined
    readonly sessionsPerMachine?: number | undefined
    readonly sessionsPerEnvironment?: number | undefined
    readonly networking?:
      | (
          | { readonly type: "unrestricted" }
          | {
              readonly type: "limited"
              readonly allowPackageManagers: boolean
              readonly allowMcpServers: boolean
              readonly allowedHosts: ReadonlyArray<string>
            }
        )
      | undefined
  }["description"]
  readonly config?: {
    readonly name?: string | undefined
    readonly description?: string | null | undefined
    readonly config?: JsonValue | undefined
    readonly sessionsPerMachine?: number | undefined
    readonly sessionsPerEnvironment?: number | undefined
    readonly networking?:
      | (
          | { readonly type: "unrestricted" }
          | {
              readonly type: "limited"
              readonly allowPackageManagers: boolean
              readonly allowMcpServers: boolean
              readonly allowedHosts: ReadonlyArray<string>
            }
        )
      | undefined
  }["config"]
  readonly sessionsPerMachine?: {
    readonly name?: string | undefined
    readonly description?: string | null | undefined
    readonly config?: JsonValue | undefined
    readonly sessionsPerMachine?: number | undefined
    readonly sessionsPerEnvironment?: number | undefined
    readonly networking?:
      | (
          | { readonly type: "unrestricted" }
          | {
              readonly type: "limited"
              readonly allowPackageManagers: boolean
              readonly allowMcpServers: boolean
              readonly allowedHosts: ReadonlyArray<string>
            }
        )
      | undefined
  }["sessionsPerMachine"]
  readonly sessionsPerEnvironment?: {
    readonly name?: string | undefined
    readonly description?: string | null | undefined
    readonly config?: JsonValue | undefined
    readonly sessionsPerMachine?: number | undefined
    readonly sessionsPerEnvironment?: number | undefined
    readonly networking?:
      | (
          | { readonly type: "unrestricted" }
          | {
              readonly type: "limited"
              readonly allowPackageManagers: boolean
              readonly allowMcpServers: boolean
              readonly allowedHosts: ReadonlyArray<string>
            }
        )
      | undefined
  }["sessionsPerEnvironment"]
  readonly networking?: {
    readonly name?: string | undefined
    readonly description?: string | null | undefined
    readonly config?: JsonValue | undefined
    readonly sessionsPerMachine?: number | undefined
    readonly sessionsPerEnvironment?: number | undefined
    readonly networking?:
      | (
          | { readonly type: "unrestricted" }
          | {
              readonly type: "limited"
              readonly allowPackageManagers: boolean
              readonly allowMcpServers: boolean
              readonly allowedHosts: ReadonlyArray<string>
            }
        )
      | undefined
  }["networking"]
}

export type MachineTemplatePreviewUpdateOutput = MachineTemplateUpdatePreview

export type MachineProviderListOutput = MachineProviderInfos

export type MachineProviderBrainsOutput = MachineProviderInfos

export type DeviceListInput = {
  readonly owned?: { readonly owned?: boolean | undefined; readonly page: number; readonly pageSize: number }["owned"]
  readonly page: { readonly owned?: boolean | undefined; readonly page: number; readonly pageSize: number }["page"]
  readonly pageSize: {
    readonly owned?: boolean | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type DeviceListOutput = DevicePage

export type DeviceGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type DeviceGetOutput = DeviceInfo

export type DeviceUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly name?: {
    readonly name?: string | null
    readonly spaceIds?: ReadonlyArray<string> | null
    readonly keepsCheckpoints?: boolean | null
    readonly letsAgentsMove?: boolean | null
  }["name"]
  readonly spaceIds?: {
    readonly name?: string | null
    readonly spaceIds?: ReadonlyArray<string> | null
    readonly keepsCheckpoints?: boolean | null
    readonly letsAgentsMove?: boolean | null
  }["spaceIds"]
  readonly keepsCheckpoints?: {
    readonly name?: string | null
    readonly spaceIds?: ReadonlyArray<string> | null
    readonly keepsCheckpoints?: boolean | null
    readonly letsAgentsMove?: boolean | null
  }["keepsCheckpoints"]
  readonly letsAgentsMove?: {
    readonly name?: string | null
    readonly spaceIds?: ReadonlyArray<string> | null
    readonly keepsCheckpoints?: boolean | null
    readonly letsAgentsMove?: boolean | null
  }["letsAgentsMove"]
}

export type DeviceUpdateOutput = DeviceInfo

export type DeviceArchiveInput = { readonly id: { readonly id: string }["id"] }

export type DeviceArchiveOutput = DeviceInfo

export type DevicePairingFindInput = { readonly code: { readonly code: string }["code"] }

export type DevicePairingFindOutput = DevicePairingRequest

export type DevicePairingApproveInput = {
  readonly id: { readonly id: string }["id"]
  readonly isOwnComputer: {
    readonly isOwnComputer: true
    readonly organizationId: string
    readonly keepsCheckpoints: boolean
    readonly letsAgentsMove: boolean
  }["isOwnComputer"]
  readonly organizationId: {
    readonly isOwnComputer: true
    readonly organizationId: string
    readonly keepsCheckpoints: boolean
    readonly letsAgentsMove: boolean
  }["organizationId"]
  readonly keepsCheckpoints: {
    readonly isOwnComputer: true
    readonly organizationId: string
    readonly keepsCheckpoints: boolean
    readonly letsAgentsMove: boolean
  }["keepsCheckpoints"]
  readonly letsAgentsMove: {
    readonly isOwnComputer: true
    readonly organizationId: string
    readonly keepsCheckpoints: boolean
    readonly letsAgentsMove: boolean
  }["letsAgentsMove"]
}

export type DevicePairingApproveOutput = DeviceInfo

export type DevicePairingDenyInput = { readonly id: { readonly id: string }["id"] }

export type DevicePairingDenyOutput = void

export type DevicePairingStartStartInput = {
  readonly name: { readonly name: string; readonly os: "macos" | "linux"; readonly arch: "arm64" | "x64" }["name"]
  readonly os: { readonly name: string; readonly os: "macos" | "linux"; readonly arch: "arm64" | "x64" }["os"]
  readonly arch: { readonly name: string; readonly os: "macos" | "linux"; readonly arch: "arm64" | "x64" }["arch"]
}

export type DevicePairingStartStartOutput = DevicePairing

export type DevicePairingStartClaimInput = {
  readonly id: { readonly id: string }["id"]
  readonly secret: { readonly secret: string }["secret"]
}

export type DevicePairingStartClaimOutput = DeviceClaimed

export type DevicePairingStartProgramInput = {
  readonly os: { readonly os: "macos" | "linux"; readonly arch: "arm64" | "x64" }["os"]
  readonly arch: { readonly os: "macos" | "linux"; readonly arch: "arm64" | "x64" }["arch"]
}

export type DevicePairingStartProgramOutput = DeviceProgram

export type SpaceSettingsGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type SpaceSettingsGetOutput = SpaceSettingsInfo

export type SpaceSettingsUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly settings: {
    readonly settings: {
      readonly instructions?: string
      readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
      readonly defaultModels?: {
        readonly image_generation?: { readonly providerId: string; readonly modelId: string }
        readonly image_edit?: { readonly providerId: string; readonly modelId: string }
        readonly video_generation?: { readonly providerId: string; readonly modelId: string }
        readonly video_edit?: { readonly providerId: string; readonly modelId: string }
        readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
        readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
        readonly decisions?: { readonly providerId: string; readonly modelId: string }
        readonly realtime?: { readonly providerId: string; readonly modelId: string }
      }
      readonly steps?: number
      readonly timezone?: string
      readonly permissions?: ReadonlyArray<{
        readonly action: string
        readonly resource: string
        readonly effect: "ask" | "deny"
      }>
      readonly references?: ReadonlyArray<{
        readonly alias: string
        readonly repository: string
        readonly branch?: string
        readonly description: string
      }>
    }
  }["settings"]
}

export type SpaceSettingsUpdateOutput = SpaceSettingsInfo

export type OrganizationSettingsGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type OrganizationSettingsGetOutput = OrganizationSettingsInfo

export type OrganizationSettingsUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly settings: {
    readonly settings: {
      readonly instructions?: string
      readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
      readonly defaultModels?: {
        readonly image_generation?: { readonly providerId: string; readonly modelId: string }
        readonly image_edit?: { readonly providerId: string; readonly modelId: string }
        readonly video_generation?: { readonly providerId: string; readonly modelId: string }
        readonly video_edit?: { readonly providerId: string; readonly modelId: string }
        readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
        readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
        readonly decisions?: { readonly providerId: string; readonly modelId: string }
        readonly realtime?: { readonly providerId: string; readonly modelId: string }
      }
      readonly steps?: number
      readonly timezone?: string
      readonly permissions?: ReadonlyArray<{
        readonly action: string
        readonly resource: string
        readonly effect: "ask" | "deny"
      }>
      readonly references?: ReadonlyArray<{
        readonly alias: string
        readonly repository: string
        readonly branch?: string
        readonly description: string
      }>
    }
  }["settings"]
}

export type OrganizationSettingsUpdateOutput = OrganizationSettingsInfo

export type MemoryListInput = {
  readonly spaceId?: { readonly spaceId?: string | undefined; readonly prefix?: string | undefined }["spaceId"]
  readonly prefix?: { readonly spaceId?: string | undefined; readonly prefix?: string | undefined }["prefix"]
}

export type MemoryListOutput = Array<MemoryPath>

export type MemoryReadInput = {
  readonly spaceId?: { readonly spaceId?: string | undefined; readonly path: string }["spaceId"]
  readonly path: { readonly spaceId?: string | undefined; readonly path: string }["path"]
}

export type MemoryReadOutput = MemoryFile

export type MemoryWriteInput = {
  readonly spaceId?: {
    readonly spaceId?: string | null
    readonly path: string
    readonly content: string
    readonly mode?: "create" | "replace" | null
  }["spaceId"]
  readonly path: {
    readonly spaceId?: string | null
    readonly path: string
    readonly content: string
    readonly mode?: "create" | "replace" | null
  }["path"]
  readonly content: {
    readonly spaceId?: string | null
    readonly path: string
    readonly content: string
    readonly mode?: "create" | "replace" | null
  }["content"]
  readonly mode?: {
    readonly spaceId?: string | null
    readonly path: string
    readonly content: string
    readonly mode?: "create" | "replace" | null
  }["mode"]
}

export type MemoryWriteOutput = void

export type MemoryEditInput = {
  readonly spaceId?: {
    readonly spaceId?: string | undefined
    readonly path: string
    readonly oldString: string
    readonly newString: string
    readonly replaceAll?: boolean | undefined
  }["spaceId"]
  readonly path: {
    readonly spaceId?: string | undefined
    readonly path: string
    readonly oldString: string
    readonly newString: string
    readonly replaceAll?: boolean | undefined
  }["path"]
  readonly oldString: {
    readonly spaceId?: string | undefined
    readonly path: string
    readonly oldString: string
    readonly newString: string
    readonly replaceAll?: boolean | undefined
  }["oldString"]
  readonly newString: {
    readonly spaceId?: string | undefined
    readonly path: string
    readonly oldString: string
    readonly newString: string
    readonly replaceAll?: boolean | undefined
  }["newString"]
  readonly replaceAll?: {
    readonly spaceId?: string | undefined
    readonly path: string
    readonly oldString: string
    readonly newString: string
    readonly replaceAll?: boolean | undefined
  }["replaceAll"]
}

export type MemoryEditOutput = MemoryFile

export type MemoryDeleteInput = {
  readonly spaceId?: { readonly spaceId?: string | undefined; readonly path: string }["spaceId"]
  readonly path: { readonly spaceId?: string | undefined; readonly path: string }["path"]
}

export type MemoryDeleteOutput = void

export type DriveStartUploadInput = {
  readonly spaceId?: { readonly spaceId?: string | null; readonly path: string; readonly size: number }["spaceId"]
  readonly path: { readonly spaceId?: string | null; readonly path: string; readonly size: number }["path"]
  readonly size: { readonly spaceId?: string | null; readonly path: string; readonly size: number }["size"]
}

export type DriveStartUploadOutput = WriteResultUpload

export type DriveDownloadInput = {
  readonly spaceId?: {
    readonly spaceId?: string | undefined
    readonly path: string
    readonly disposition?: ("attachment" | "inline") | undefined
  }["spaceId"]
  readonly path: {
    readonly spaceId?: string | undefined
    readonly path: string
    readonly disposition?: ("attachment" | "inline") | undefined
  }["path"]
  readonly disposition?: {
    readonly spaceId?: string | undefined
    readonly path: string
    readonly disposition?: ("attachment" | "inline") | undefined
  }["disposition"]
}

export type DriveDownloadOutput = DriveLink

export type IconUploadInput = { readonly payload: Blob | Uint8Array }

export type IconUploadOutput = ResourceIconUpload

export type FilesListInput = {
  readonly source: {
    readonly source: "drive" | "memory"
    readonly spaceId?: string | undefined
    readonly folder?: string | undefined
    readonly cursor?: string | undefined
  }["source"]
  readonly spaceId?: {
    readonly source: "drive" | "memory"
    readonly spaceId?: string | undefined
    readonly folder?: string | undefined
    readonly cursor?: string | undefined
  }["spaceId"]
  readonly folder?: {
    readonly source: "drive" | "memory"
    readonly spaceId?: string | undefined
    readonly folder?: string | undefined
    readonly cursor?: string | undefined
  }["folder"]
  readonly cursor?: {
    readonly source: "drive" | "memory"
    readonly spaceId?: string | undefined
    readonly folder?: string | undefined
    readonly cursor?: string | undefined
  }["cursor"]
}

export type FilesListOutput = FileSystemPage

export type FilesReadInput = {
  readonly source: {
    readonly source: "drive" | "memory"
    readonly spaceId?: string | undefined
    readonly path: string
  }["source"]
  readonly spaceId?: {
    readonly source: "drive" | "memory"
    readonly spaceId?: string | undefined
    readonly path: string
  }["spaceId"]
  readonly path: {
    readonly source: "drive" | "memory"
    readonly spaceId?: string | undefined
    readonly path: string
  }["path"]
}

export type FilesReadOutput = FileSystemContent

export type FilesDeleteInput = {
  readonly source: {
    readonly source: "drive" | "memory"
    readonly spaceId?: string | undefined
    readonly path: string
  }["source"]
  readonly spaceId?: {
    readonly source: "drive" | "memory"
    readonly spaceId?: string | undefined
    readonly path: string
  }["spaceId"]
  readonly path: {
    readonly source: "drive" | "memory"
    readonly spaceId?: string | undefined
    readonly path: string
  }["path"]
}

export type FilesDeleteOutput = void

export type AgentListInput = {
  readonly spaceId?: {
    readonly spaceId?: string | undefined
    readonly isSubagent?: boolean | undefined
    readonly page: number
    readonly pageSize: number
  }["spaceId"]
  readonly isSubagent?: {
    readonly spaceId?: string | undefined
    readonly isSubagent?: boolean | undefined
    readonly page: number
    readonly pageSize: number
  }["isSubagent"]
  readonly page: {
    readonly spaceId?: string | undefined
    readonly isSubagent?: boolean | undefined
    readonly page: number
    readonly pageSize: number
  }["page"]
  readonly pageSize: {
    readonly spaceId?: string | undefined
    readonly isSubagent?: boolean | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type AgentListOutput = AgentPage

export type AgentGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type AgentGetOutput = AgentInfo

export type AgentCreateInput = {
  readonly ownerSpaceId: {
    readonly ownerSpaceId: string
    readonly name: string
    readonly description?: string | null
    readonly isSubagent?: boolean
    readonly settings?: {
      readonly instructions?: string
      readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
      readonly defaultModels?: {
        readonly image_generation?: { readonly providerId: string; readonly modelId: string }
        readonly image_edit?: { readonly providerId: string; readonly modelId: string }
        readonly video_generation?: { readonly providerId: string; readonly modelId: string }
        readonly video_edit?: { readonly providerId: string; readonly modelId: string }
        readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
        readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
        readonly decisions?: { readonly providerId: string; readonly modelId: string }
        readonly realtime?: { readonly providerId: string; readonly modelId: string }
      }
      readonly steps?: number
      readonly timezone?: string
      readonly permissions?: ReadonlyArray<{
        readonly action: string
        readonly resource: string
        readonly effect: "ask" | "deny"
      }>
      readonly references?: ReadonlyArray<{
        readonly alias: string
        readonly repository: string
        readonly branch?: string
        readonly description: string
      }>
    }
  }["ownerSpaceId"]
  readonly name: {
    readonly ownerSpaceId: string
    readonly name: string
    readonly description?: string | null
    readonly isSubagent?: boolean
    readonly settings?: {
      readonly instructions?: string
      readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
      readonly defaultModels?: {
        readonly image_generation?: { readonly providerId: string; readonly modelId: string }
        readonly image_edit?: { readonly providerId: string; readonly modelId: string }
        readonly video_generation?: { readonly providerId: string; readonly modelId: string }
        readonly video_edit?: { readonly providerId: string; readonly modelId: string }
        readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
        readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
        readonly decisions?: { readonly providerId: string; readonly modelId: string }
        readonly realtime?: { readonly providerId: string; readonly modelId: string }
      }
      readonly steps?: number
      readonly timezone?: string
      readonly permissions?: ReadonlyArray<{
        readonly action: string
        readonly resource: string
        readonly effect: "ask" | "deny"
      }>
      readonly references?: ReadonlyArray<{
        readonly alias: string
        readonly repository: string
        readonly branch?: string
        readonly description: string
      }>
    }
  }["name"]
  readonly description?: {
    readonly ownerSpaceId: string
    readonly name: string
    readonly description?: string | null
    readonly isSubagent?: boolean
    readonly settings?: {
      readonly instructions?: string
      readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
      readonly defaultModels?: {
        readonly image_generation?: { readonly providerId: string; readonly modelId: string }
        readonly image_edit?: { readonly providerId: string; readonly modelId: string }
        readonly video_generation?: { readonly providerId: string; readonly modelId: string }
        readonly video_edit?: { readonly providerId: string; readonly modelId: string }
        readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
        readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
        readonly decisions?: { readonly providerId: string; readonly modelId: string }
        readonly realtime?: { readonly providerId: string; readonly modelId: string }
      }
      readonly steps?: number
      readonly timezone?: string
      readonly permissions?: ReadonlyArray<{
        readonly action: string
        readonly resource: string
        readonly effect: "ask" | "deny"
      }>
      readonly references?: ReadonlyArray<{
        readonly alias: string
        readonly repository: string
        readonly branch?: string
        readonly description: string
      }>
    }
  }["description"]
  readonly isSubagent: {
    readonly ownerSpaceId: string
    readonly name: string
    readonly description?: string | null
    readonly isSubagent?: boolean
    readonly settings?: {
      readonly instructions?: string
      readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
      readonly defaultModels?: {
        readonly image_generation?: { readonly providerId: string; readonly modelId: string }
        readonly image_edit?: { readonly providerId: string; readonly modelId: string }
        readonly video_generation?: { readonly providerId: string; readonly modelId: string }
        readonly video_edit?: { readonly providerId: string; readonly modelId: string }
        readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
        readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
        readonly decisions?: { readonly providerId: string; readonly modelId: string }
        readonly realtime?: { readonly providerId: string; readonly modelId: string }
      }
      readonly steps?: number
      readonly timezone?: string
      readonly permissions?: ReadonlyArray<{
        readonly action: string
        readonly resource: string
        readonly effect: "ask" | "deny"
      }>
      readonly references?: ReadonlyArray<{
        readonly alias: string
        readonly repository: string
        readonly branch?: string
        readonly description: string
      }>
    }
  }["isSubagent"]
  readonly settings: {
    readonly ownerSpaceId: string
    readonly name: string
    readonly description?: string | null
    readonly isSubagent?: boolean
    readonly settings?: {
      readonly instructions?: string
      readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
      readonly defaultModels?: {
        readonly image_generation?: { readonly providerId: string; readonly modelId: string }
        readonly image_edit?: { readonly providerId: string; readonly modelId: string }
        readonly video_generation?: { readonly providerId: string; readonly modelId: string }
        readonly video_edit?: { readonly providerId: string; readonly modelId: string }
        readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
        readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
        readonly decisions?: { readonly providerId: string; readonly modelId: string }
        readonly realtime?: { readonly providerId: string; readonly modelId: string }
      }
      readonly steps?: number
      readonly timezone?: string
      readonly permissions?: ReadonlyArray<{
        readonly action: string
        readonly resource: string
        readonly effect: "ask" | "deny"
      }>
      readonly references?: ReadonlyArray<{
        readonly alias: string
        readonly repository: string
        readonly branch?: string
        readonly description: string
      }>
    }
  }["settings"]
}

export type AgentCreateOutput = AgentInfo

export type AgentUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly name?: {
    readonly name?: string | null
    readonly description?: string | null | null
    readonly icon?: string | null | null
    readonly isSubagent?: boolean | null
    readonly settings?: {
      readonly instructions?: string
      readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
      readonly defaultModels?: {
        readonly image_generation?: { readonly providerId: string; readonly modelId: string }
        readonly image_edit?: { readonly providerId: string; readonly modelId: string }
        readonly video_generation?: { readonly providerId: string; readonly modelId: string }
        readonly video_edit?: { readonly providerId: string; readonly modelId: string }
        readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
        readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
        readonly decisions?: { readonly providerId: string; readonly modelId: string }
        readonly realtime?: { readonly providerId: string; readonly modelId: string }
      }
      readonly steps?: number
      readonly timezone?: string
      readonly permissions?: ReadonlyArray<{
        readonly action: string
        readonly resource: string
        readonly effect: "ask" | "deny"
      }>
      readonly references?: ReadonlyArray<{
        readonly alias: string
        readonly repository: string
        readonly branch?: string
        readonly description: string
      }>
    } | null
  }["name"]
  readonly description?: {
    readonly name?: string | null
    readonly description?: string | null | null
    readonly icon?: string | null | null
    readonly isSubagent?: boolean | null
    readonly settings?: {
      readonly instructions?: string
      readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
      readonly defaultModels?: {
        readonly image_generation?: { readonly providerId: string; readonly modelId: string }
        readonly image_edit?: { readonly providerId: string; readonly modelId: string }
        readonly video_generation?: { readonly providerId: string; readonly modelId: string }
        readonly video_edit?: { readonly providerId: string; readonly modelId: string }
        readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
        readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
        readonly decisions?: { readonly providerId: string; readonly modelId: string }
        readonly realtime?: { readonly providerId: string; readonly modelId: string }
      }
      readonly steps?: number
      readonly timezone?: string
      readonly permissions?: ReadonlyArray<{
        readonly action: string
        readonly resource: string
        readonly effect: "ask" | "deny"
      }>
      readonly references?: ReadonlyArray<{
        readonly alias: string
        readonly repository: string
        readonly branch?: string
        readonly description: string
      }>
    } | null
  }["description"]
  readonly icon?: {
    readonly name?: string | null
    readonly description?: string | null | null
    readonly icon?: string | null | null
    readonly isSubagent?: boolean | null
    readonly settings?: {
      readonly instructions?: string
      readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
      readonly defaultModels?: {
        readonly image_generation?: { readonly providerId: string; readonly modelId: string }
        readonly image_edit?: { readonly providerId: string; readonly modelId: string }
        readonly video_generation?: { readonly providerId: string; readonly modelId: string }
        readonly video_edit?: { readonly providerId: string; readonly modelId: string }
        readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
        readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
        readonly decisions?: { readonly providerId: string; readonly modelId: string }
        readonly realtime?: { readonly providerId: string; readonly modelId: string }
      }
      readonly steps?: number
      readonly timezone?: string
      readonly permissions?: ReadonlyArray<{
        readonly action: string
        readonly resource: string
        readonly effect: "ask" | "deny"
      }>
      readonly references?: ReadonlyArray<{
        readonly alias: string
        readonly repository: string
        readonly branch?: string
        readonly description: string
      }>
    } | null
  }["icon"]
  readonly isSubagent?: {
    readonly name?: string | null
    readonly description?: string | null | null
    readonly icon?: string | null | null
    readonly isSubagent?: boolean | null
    readonly settings?: {
      readonly instructions?: string
      readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
      readonly defaultModels?: {
        readonly image_generation?: { readonly providerId: string; readonly modelId: string }
        readonly image_edit?: { readonly providerId: string; readonly modelId: string }
        readonly video_generation?: { readonly providerId: string; readonly modelId: string }
        readonly video_edit?: { readonly providerId: string; readonly modelId: string }
        readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
        readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
        readonly decisions?: { readonly providerId: string; readonly modelId: string }
        readonly realtime?: { readonly providerId: string; readonly modelId: string }
      }
      readonly steps?: number
      readonly timezone?: string
      readonly permissions?: ReadonlyArray<{
        readonly action: string
        readonly resource: string
        readonly effect: "ask" | "deny"
      }>
      readonly references?: ReadonlyArray<{
        readonly alias: string
        readonly repository: string
        readonly branch?: string
        readonly description: string
      }>
    } | null
  }["isSubagent"]
  readonly settings?: {
    readonly name?: string | null
    readonly description?: string | null | null
    readonly icon?: string | null | null
    readonly isSubagent?: boolean | null
    readonly settings?: {
      readonly instructions?: string
      readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
      readonly defaultModels?: {
        readonly image_generation?: { readonly providerId: string; readonly modelId: string }
        readonly image_edit?: { readonly providerId: string; readonly modelId: string }
        readonly video_generation?: { readonly providerId: string; readonly modelId: string }
        readonly video_edit?: { readonly providerId: string; readonly modelId: string }
        readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
        readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
        readonly decisions?: { readonly providerId: string; readonly modelId: string }
        readonly realtime?: { readonly providerId: string; readonly modelId: string }
      }
      readonly steps?: number
      readonly timezone?: string
      readonly permissions?: ReadonlyArray<{
        readonly action: string
        readonly resource: string
        readonly effect: "ask" | "deny"
      }>
      readonly references?: ReadonlyArray<{
        readonly alias: string
        readonly repository: string
        readonly branch?: string
        readonly description: string
      }>
    } | null
  }["settings"]
}

export type AgentUpdateOutput = AgentInfo

export type AgentArchiveInput = { readonly id: { readonly id: string }["id"] }

export type AgentArchiveOutput = AgentInfo

export type AgentTransferOwnershipInput = {
  readonly id: { readonly id: string }["id"]
  readonly spaceId: { readonly spaceId: string }["spaceId"]
}

export type AgentTransferOwnershipOutput = AgentInfo

export type AppListInput = {
  readonly spaceId?: {
    readonly spaceId?: string | undefined
    readonly connected?: boolean | undefined
    readonly page: number
    readonly pageSize: number
  }["spaceId"]
  readonly connected?: {
    readonly spaceId?: string | undefined
    readonly connected?: boolean | undefined
    readonly page: number
    readonly pageSize: number
  }["connected"]
  readonly page: {
    readonly spaceId?: string | undefined
    readonly connected?: boolean | undefined
    readonly page: number
    readonly pageSize: number
  }["page"]
  readonly pageSize: {
    readonly spaceId?: string | undefined
    readonly connected?: boolean | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type AppListOutput = AppPage

export type AppGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type AppGetOutput = AppInfo

export type AppCreateInput = {
  readonly name: {
    readonly name: string
    readonly description: string
    readonly icon?: string | null
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly slug: string
    readonly ownerSpaceId: string
  }["name"]
  readonly description: {
    readonly name: string
    readonly description: string
    readonly icon?: string | null
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly slug: string
    readonly ownerSpaceId: string
  }["description"]
  readonly icon?: {
    readonly name: string
    readonly description: string
    readonly icon?: string | null
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly slug: string
    readonly ownerSpaceId: string
  }["icon"]
  readonly requiredCredentials: {
    readonly name: string
    readonly description: string
    readonly icon?: string | null
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly slug: string
    readonly ownerSpaceId: string
  }["requiredCredentials"]
  readonly environment?: {
    readonly name: string
    readonly description: string
    readonly icon?: string | null
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly slug: string
    readonly ownerSpaceId: string
  }["environment"]
  readonly skills: {
    readonly name: string
    readonly description: string
    readonly icon?: string | null
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly slug: string
    readonly ownerSpaceId: string
  }["skills"]
  readonly mcps: {
    readonly name: string
    readonly description: string
    readonly icon?: string | null
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly slug: string
    readonly ownerSpaceId: string
  }["mcps"]
  readonly dependsOn: {
    readonly name: string
    readonly description: string
    readonly icon?: string | null
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly slug: string
    readonly ownerSpaceId: string
  }["dependsOn"]
  readonly webhooks: {
    readonly name: string
    readonly description: string
    readonly icon?: string | null
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly slug: string
    readonly ownerSpaceId: string
  }["webhooks"]
  readonly slug: {
    readonly name: string
    readonly description: string
    readonly icon?: string | null
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly slug: string
    readonly ownerSpaceId: string
  }["slug"]
  readonly ownerSpaceId: {
    readonly name: string
    readonly description: string
    readonly icon?: string | null
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly slug: string
    readonly ownerSpaceId: string
  }["ownerSpaceId"]
}

export type AppCreateOutput = AppInfo

export type AppUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly requiredCredentials: {
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly name?: string | null
    readonly description?: string | null
    readonly icon?: string | null | null
    readonly expectedRevision: number
  }["requiredCredentials"]
  readonly environment?: {
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly name?: string | null
    readonly description?: string | null
    readonly icon?: string | null | null
    readonly expectedRevision: number
  }["environment"]
  readonly skills: {
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly name?: string | null
    readonly description?: string | null
    readonly icon?: string | null | null
    readonly expectedRevision: number
  }["skills"]
  readonly mcps: {
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly name?: string | null
    readonly description?: string | null
    readonly icon?: string | null | null
    readonly expectedRevision: number
  }["mcps"]
  readonly dependsOn: {
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly name?: string | null
    readonly description?: string | null
    readonly icon?: string | null | null
    readonly expectedRevision: number
  }["dependsOn"]
  readonly webhooks: {
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly name?: string | null
    readonly description?: string | null
    readonly icon?: string | null | null
    readonly expectedRevision: number
  }["webhooks"]
  readonly name?: {
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly name?: string | null
    readonly description?: string | null
    readonly icon?: string | null | null
    readonly expectedRevision: number
  }["name"]
  readonly description?: {
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly name?: string | null
    readonly description?: string | null
    readonly icon?: string | null | null
    readonly expectedRevision: number
  }["description"]
  readonly icon?: {
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly name?: string | null
    readonly description?: string | null
    readonly icon?: string | null | null
    readonly expectedRevision: number
  }["icon"]
  readonly expectedRevision: {
    readonly requiredCredentials?: ReadonlyArray<
      | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
      | {
          readonly kind: "oauth_app"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
        }
      | {
          readonly kind: "text"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly placeholder?: string
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
      | {
          readonly kind: "select"
          readonly name: string
          readonly description?: string
          readonly optional?: boolean
          readonly message: string
          readonly options: readonly [
            { readonly label: string; readonly value: string; readonly hint?: string },
            ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
          ]
          readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
        }
    >
    readonly environment?: {
      readonly packages?: {
        readonly apt?: ReadonlyArray<string>
        readonly npm?: ReadonlyArray<string>
        readonly pip?: ReadonlyArray<string>
        readonly go?: ReadonlyArray<string>
      }
      readonly buildCommands?: ReadonlyArray<string>
    } | null
    readonly skills?: {
      readonly [x: string]:
        | {
            readonly type: "content"
            readonly description: string
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly instructions: string
            readonly files?: { readonly [x: string]: string }
          }
        | {
            readonly type: "upstream"
            readonly requiredCredentials?: ReadonlyArray<
              | {
                  readonly kind: "env"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
              | {
                  readonly kind: "oauth_app"
                  readonly name: string
                  readonly description?: string
                  readonly optional?: boolean
                }
            >
            readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
          }
    }
    readonly mcps?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly transport:
          | { readonly type: "remote"; readonly url: string }
          | {
              readonly type: "local"
              readonly command: readonly [string, ...Array<string>]
              readonly cwd?: string
              readonly env?: { readonly [x: string]: string }
            }
          | { readonly type: "provider"; readonly provider: string; readonly integration: string }
          | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
        readonly auth:
          | { readonly type: "none" }
          | {
              readonly type: "oauth"
              readonly authorizationEndpoint?: string
              readonly tokenEndpoint?: string
              readonly scopes?: ReadonlyArray<string>
              readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
              readonly client?: { readonly clientId: string; readonly resource?: string; readonly redirectUri?: string }
            }
          | { readonly type: "bearer"; readonly credential: string | string }
          | { readonly type: "header"; readonly name: string; readonly credential: string | string }
          | { readonly type: "query"; readonly name: string; readonly credential: string | string }
          | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
        readonly timeouts?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly requiredCredentials?: ReadonlyArray<
          | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
          | {
              readonly kind: "secret"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "oauth_app"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
            }
          | {
              readonly kind: "text"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly placeholder?: string
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
          | {
              readonly kind: "select"
              readonly name: string
              readonly description?: string
              readonly optional?: boolean
              readonly message: string
              readonly options: readonly [
                { readonly label: string; readonly value: string; readonly hint?: string },
                ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
              ]
              readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
            }
        >
      }
    }
    readonly dependsOn?: ReadonlyArray<string>
    readonly webhooks?: {
      readonly [x: string]: {
        readonly name: string
        readonly description: string
        readonly message: string
        readonly signature?:
          | { readonly kind: "none" }
          | { readonly kind: "header"; readonly header: string }
          | {
              readonly kind: "hmac"
              readonly header: string
              readonly encoding: "hex" | "base64"
              readonly prefix?: string
            }
          | { readonly kind: "standard" }
          | { readonly kind: "stripe" }
        readonly handshake?: string
        readonly signedHandshake?: string
        readonly filter?: string
        readonly eventId?: string
        readonly threadKey?: string
        readonly title?: string
        readonly secret: "ren" | "provider"
        readonly setup: string
      }
    }
    readonly name?: string | null
    readonly description?: string | null
    readonly icon?: string | null | null
    readonly expectedRevision: number
  }["expectedRevision"]
}

export type AppUpdateOutput = AppInfo

export type AppArchiveInput = { readonly id: { readonly id: string }["id"] }

export type AppArchiveOutput = AppInfo

export type AppTransferOwnershipInput = {
  readonly id: { readonly id: string }["id"]
  readonly spaceId: { readonly spaceId: string }["spaceId"]
}

export type AppTransferOwnershipOutput = AppInfo

export type AppSkillsGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type AppSkillsGetOutput = AppSkills

export type AppProfileListInput = {
  readonly appId?: {
    readonly appId?: string | undefined
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["appId"]
  readonly spaceId?: {
    readonly appId?: string | undefined
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["spaceId"]
  readonly page: {
    readonly appId?: string | undefined
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["page"]
  readonly pageSize: {
    readonly appId?: string | undefined
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type AppProfileListOutput = AppProfilePage

export type AppProfileGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type AppProfileGetOutput = AppProfileInfo

export type AppProfileCreateInput = {
  readonly appId: {
    readonly appId: string
    readonly name: string
    readonly slug: string
    readonly kind: "shared" | "private"
    readonly allSpaces?: boolean | undefined
    readonly spaceIds?: ReadonlyArray<string> | undefined
    readonly links?: ReadonlyArray<{ readonly appId: string; readonly profileId: string }> | undefined
  }["appId"]
  readonly name: {
    readonly appId: string
    readonly name: string
    readonly slug: string
    readonly kind: "shared" | "private"
    readonly allSpaces?: boolean | undefined
    readonly spaceIds?: ReadonlyArray<string> | undefined
    readonly links?: ReadonlyArray<{ readonly appId: string; readonly profileId: string }> | undefined
  }["name"]
  readonly slug: {
    readonly appId: string
    readonly name: string
    readonly slug: string
    readonly kind: "shared" | "private"
    readonly allSpaces?: boolean | undefined
    readonly spaceIds?: ReadonlyArray<string> | undefined
    readonly links?: ReadonlyArray<{ readonly appId: string; readonly profileId: string }> | undefined
  }["slug"]
  readonly kind: {
    readonly appId: string
    readonly name: string
    readonly slug: string
    readonly kind: "shared" | "private"
    readonly allSpaces?: boolean | undefined
    readonly spaceIds?: ReadonlyArray<string> | undefined
    readonly links?: ReadonlyArray<{ readonly appId: string; readonly profileId: string }> | undefined
  }["kind"]
  readonly allSpaces?: {
    readonly appId: string
    readonly name: string
    readonly slug: string
    readonly kind: "shared" | "private"
    readonly allSpaces?: boolean | undefined
    readonly spaceIds?: ReadonlyArray<string> | undefined
    readonly links?: ReadonlyArray<{ readonly appId: string; readonly profileId: string }> | undefined
  }["allSpaces"]
  readonly spaceIds?: {
    readonly appId: string
    readonly name: string
    readonly slug: string
    readonly kind: "shared" | "private"
    readonly allSpaces?: boolean | undefined
    readonly spaceIds?: ReadonlyArray<string> | undefined
    readonly links?: ReadonlyArray<{ readonly appId: string; readonly profileId: string }> | undefined
  }["spaceIds"]
  readonly links?: {
    readonly appId: string
    readonly name: string
    readonly slug: string
    readonly kind: "shared" | "private"
    readonly allSpaces?: boolean | undefined
    readonly spaceIds?: ReadonlyArray<string> | undefined
    readonly links?: ReadonlyArray<{ readonly appId: string; readonly profileId: string }> | undefined
  }["links"]
}

export type AppProfileCreateOutput = AppProfileInfo

export type AppProfileUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly name?: { readonly name?: string | undefined }["name"]
}

export type AppProfileUpdateOutput = AppProfileInfo

export type AppProfileAccessInput = {
  readonly id: { readonly id: string }["id"]
  readonly add?: {
    readonly add?: ReadonlyArray<string> | undefined
    readonly remove?: ReadonlyArray<string> | undefined
    readonly allSpaces?: boolean | undefined
  }["add"]
  readonly remove?: {
    readonly add?: ReadonlyArray<string> | undefined
    readonly remove?: ReadonlyArray<string> | undefined
    readonly allSpaces?: boolean | undefined
  }["remove"]
  readonly allSpaces?: {
    readonly add?: ReadonlyArray<string> | undefined
    readonly remove?: ReadonlyArray<string> | undefined
    readonly allSpaces?: boolean | undefined
  }["allSpaces"]
}

export type AppProfileAccessOutput = AppProfileInfo

export type AppProfileLinkInput = {
  readonly id: { readonly id: string }["id"]
  readonly appId: { readonly appId: string; readonly profileId: string | null }["appId"]
  readonly profileId: { readonly appId: string; readonly profileId: string | null }["profileId"]
}

export type AppProfileLinkOutput = AppProfileInfo

export type AppProfilePromoteInput = {
  readonly id: { readonly id: string }["id"]
  readonly spaceId: { readonly spaceId: string }["spaceId"]
}

export type AppProfilePromoteOutput = AppProfileInfo

export type AppProfileReachAppProfileDeleteInput = { readonly id: { readonly id: string }["id"] }

export type AppProfileReachAppProfileDeleteOutput = AppProfileInfo

export type AppProfileReachSessionProfilesInput = { readonly id: { readonly id: string }["id"] }

export type AppProfileReachSessionProfilesOutput = AppProfileReach

export type AppProfileReachSpaceProfilesInput = { readonly id: { readonly id: string }["id"] }

export type AppProfileReachSpaceProfilesOutput = AppProfileReach

export type AppProfileReachAppRequestConnectInput = { readonly app: { readonly app: string }["app"] }

export type AppProfileReachAppRequestConnectOutput = AppProfileConnect

export type AppRegistryListInput = {
  readonly search?: {
    readonly search?: string | undefined
    readonly category?: string | undefined
    readonly slugs?: ReadonlyArray<string> | undefined
    readonly page: number
    readonly pageSize: number
  }["search"]
  readonly category?: {
    readonly search?: string | undefined
    readonly category?: string | undefined
    readonly slugs?: ReadonlyArray<string> | undefined
    readonly page: number
    readonly pageSize: number
  }["category"]
  readonly slugs?: {
    readonly search?: string | undefined
    readonly category?: string | undefined
    readonly slugs?: ReadonlyArray<string> | undefined
    readonly page: number
    readonly pageSize: number
  }["slugs"]
  readonly page: {
    readonly search?: string | undefined
    readonly category?: string | undefined
    readonly slugs?: ReadonlyArray<string> | undefined
    readonly page: number
    readonly pageSize: number
  }["page"]
  readonly pageSize: {
    readonly search?: string | undefined
    readonly category?: string | undefined
    readonly slugs?: ReadonlyArray<string> | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type AppRegistryListOutput = AppRegistryPage

export type AppRegistryGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type AppRegistryGetOutput = AppRegistryInfo

export type AppToolsGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type AppToolsGetOutput = AppListingTools

export type McpInspectMcpInspectInput = { readonly url: { readonly url: string }["url"] }

export type McpInspectMcpInspectOutput = McpInspectionResult

export type AgentMembershipListInput = {
  readonly spaceId?: {
    readonly spaceId?: string | undefined
    readonly agentId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["spaceId"]
  readonly agentId?: {
    readonly spaceId?: string | undefined
    readonly agentId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["agentId"]
  readonly page: {
    readonly spaceId?: string | undefined
    readonly agentId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["page"]
  readonly pageSize: {
    readonly spaceId?: string | undefined
    readonly agentId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type AgentMembershipListOutput = AgentMembershipPage

export type AgentMembershipCreateInput = {
  readonly spaceId: { readonly spaceId: string; readonly agentId: string }["spaceId"]
  readonly agentId: { readonly spaceId: string; readonly agentId: string }["agentId"]
}

export type AgentMembershipCreateOutput = AgentMembershipInfo

export type AgentMembershipArchiveInput = { readonly id: { readonly id: string }["id"] }

export type AgentMembershipArchiveOutput = AgentMembershipInfo

export type SessionListInput = {
  readonly spaceId?: {
    readonly spaceId?: ReadonlyArray<string> | undefined
    readonly createdBy?: ReadonlyArray<string> | undefined
    readonly agentId?: ReadonlyArray<string> | undefined
    readonly origin?:
      | ReadonlyArray<"chat" | "task" | "schedule" | "webhook" | "slack" | "linear" | "github">
      | undefined
    readonly status?: ("idle" | "busy") | undefined
    readonly search?: string | undefined
    readonly archived?: boolean | undefined
    readonly orderBy?: ("updated" | "created") | undefined
    readonly from?: string | undefined
    readonly to?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["spaceId"]
  readonly createdBy?: {
    readonly spaceId?: ReadonlyArray<string> | undefined
    readonly createdBy?: ReadonlyArray<string> | undefined
    readonly agentId?: ReadonlyArray<string> | undefined
    readonly origin?:
      | ReadonlyArray<"chat" | "task" | "schedule" | "webhook" | "slack" | "linear" | "github">
      | undefined
    readonly status?: ("idle" | "busy") | undefined
    readonly search?: string | undefined
    readonly archived?: boolean | undefined
    readonly orderBy?: ("updated" | "created") | undefined
    readonly from?: string | undefined
    readonly to?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["createdBy"]
  readonly agentId?: {
    readonly spaceId?: ReadonlyArray<string> | undefined
    readonly createdBy?: ReadonlyArray<string> | undefined
    readonly agentId?: ReadonlyArray<string> | undefined
    readonly origin?:
      | ReadonlyArray<"chat" | "task" | "schedule" | "webhook" | "slack" | "linear" | "github">
      | undefined
    readonly status?: ("idle" | "busy") | undefined
    readonly search?: string | undefined
    readonly archived?: boolean | undefined
    readonly orderBy?: ("updated" | "created") | undefined
    readonly from?: string | undefined
    readonly to?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["agentId"]
  readonly origin?: {
    readonly spaceId?: ReadonlyArray<string> | undefined
    readonly createdBy?: ReadonlyArray<string> | undefined
    readonly agentId?: ReadonlyArray<string> | undefined
    readonly origin?:
      | ReadonlyArray<"chat" | "task" | "schedule" | "webhook" | "slack" | "linear" | "github">
      | undefined
    readonly status?: ("idle" | "busy") | undefined
    readonly search?: string | undefined
    readonly archived?: boolean | undefined
    readonly orderBy?: ("updated" | "created") | undefined
    readonly from?: string | undefined
    readonly to?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["origin"]
  readonly status?: {
    readonly spaceId?: ReadonlyArray<string> | undefined
    readonly createdBy?: ReadonlyArray<string> | undefined
    readonly agentId?: ReadonlyArray<string> | undefined
    readonly origin?:
      | ReadonlyArray<"chat" | "task" | "schedule" | "webhook" | "slack" | "linear" | "github">
      | undefined
    readonly status?: ("idle" | "busy") | undefined
    readonly search?: string | undefined
    readonly archived?: boolean | undefined
    readonly orderBy?: ("updated" | "created") | undefined
    readonly from?: string | undefined
    readonly to?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["status"]
  readonly search?: {
    readonly spaceId?: ReadonlyArray<string> | undefined
    readonly createdBy?: ReadonlyArray<string> | undefined
    readonly agentId?: ReadonlyArray<string> | undefined
    readonly origin?:
      | ReadonlyArray<"chat" | "task" | "schedule" | "webhook" | "slack" | "linear" | "github">
      | undefined
    readonly status?: ("idle" | "busy") | undefined
    readonly search?: string | undefined
    readonly archived?: boolean | undefined
    readonly orderBy?: ("updated" | "created") | undefined
    readonly from?: string | undefined
    readonly to?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["search"]
  readonly archived?: {
    readonly spaceId?: ReadonlyArray<string> | undefined
    readonly createdBy?: ReadonlyArray<string> | undefined
    readonly agentId?: ReadonlyArray<string> | undefined
    readonly origin?:
      | ReadonlyArray<"chat" | "task" | "schedule" | "webhook" | "slack" | "linear" | "github">
      | undefined
    readonly status?: ("idle" | "busy") | undefined
    readonly search?: string | undefined
    readonly archived?: boolean | undefined
    readonly orderBy?: ("updated" | "created") | undefined
    readonly from?: string | undefined
    readonly to?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["archived"]
  readonly orderBy?: {
    readonly spaceId?: ReadonlyArray<string> | undefined
    readonly createdBy?: ReadonlyArray<string> | undefined
    readonly agentId?: ReadonlyArray<string> | undefined
    readonly origin?:
      | ReadonlyArray<"chat" | "task" | "schedule" | "webhook" | "slack" | "linear" | "github">
      | undefined
    readonly status?: ("idle" | "busy") | undefined
    readonly search?: string | undefined
    readonly archived?: boolean | undefined
    readonly orderBy?: ("updated" | "created") | undefined
    readonly from?: string | undefined
    readonly to?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["orderBy"]
  readonly from?: {
    readonly spaceId?: ReadonlyArray<string> | undefined
    readonly createdBy?: ReadonlyArray<string> | undefined
    readonly agentId?: ReadonlyArray<string> | undefined
    readonly origin?:
      | ReadonlyArray<"chat" | "task" | "schedule" | "webhook" | "slack" | "linear" | "github">
      | undefined
    readonly status?: ("idle" | "busy") | undefined
    readonly search?: string | undefined
    readonly archived?: boolean | undefined
    readonly orderBy?: ("updated" | "created") | undefined
    readonly from?: string | undefined
    readonly to?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["from"]
  readonly to?: {
    readonly spaceId?: ReadonlyArray<string> | undefined
    readonly createdBy?: ReadonlyArray<string> | undefined
    readonly agentId?: ReadonlyArray<string> | undefined
    readonly origin?:
      | ReadonlyArray<"chat" | "task" | "schedule" | "webhook" | "slack" | "linear" | "github">
      | undefined
    readonly status?: ("idle" | "busy") | undefined
    readonly search?: string | undefined
    readonly archived?: boolean | undefined
    readonly orderBy?: ("updated" | "created") | undefined
    readonly from?: string | undefined
    readonly to?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["to"]
  readonly page: {
    readonly spaceId?: ReadonlyArray<string> | undefined
    readonly createdBy?: ReadonlyArray<string> | undefined
    readonly agentId?: ReadonlyArray<string> | undefined
    readonly origin?:
      | ReadonlyArray<"chat" | "task" | "schedule" | "webhook" | "slack" | "linear" | "github">
      | undefined
    readonly status?: ("idle" | "busy") | undefined
    readonly search?: string | undefined
    readonly archived?: boolean | undefined
    readonly orderBy?: ("updated" | "created") | undefined
    readonly from?: string | undefined
    readonly to?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["page"]
  readonly pageSize: {
    readonly spaceId?: ReadonlyArray<string> | undefined
    readonly createdBy?: ReadonlyArray<string> | undefined
    readonly agentId?: ReadonlyArray<string> | undefined
    readonly origin?:
      | ReadonlyArray<"chat" | "task" | "schedule" | "webhook" | "slack" | "linear" | "github">
      | undefined
    readonly status?: ("idle" | "busy") | undefined
    readonly search?: string | undefined
    readonly archived?: boolean | undefined
    readonly orderBy?: ("updated" | "created") | undefined
    readonly from?: string | undefined
    readonly to?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type SessionListOutput = SessionPage

export type SessionGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type SessionGetOutput = SessionInfo

export type SessionCreateInput = {
  readonly id: {
    readonly id: string
    readonly spaceId: string
    readonly message?: {
      readonly id: string
      readonly text: string
      readonly files?: ReadonlyArray<{ readonly path: string; readonly name: string }>
    } | null
    readonly agentId?: string | null
    readonly defaultModels?: {
      readonly image_generation?: { readonly providerId: string; readonly modelId: string }
      readonly image_edit?: { readonly providerId: string; readonly modelId: string }
      readonly video_generation?: { readonly providerId: string; readonly modelId: string }
      readonly video_edit?: { readonly providerId: string; readonly modelId: string }
      readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
      readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
      readonly decisions?: { readonly providerId: string; readonly modelId: string }
      readonly realtime?: { readonly providerId: string; readonly modelId: string }
    } | null
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null
    readonly hand?:
      | (
          | { readonly placement: "colocated" }
          | { readonly placement: "remote"; readonly machineTemplateId: string }
          | { readonly placement: "standard" }
          | { readonly placement: "device"; readonly deviceId: string }
          | { readonly placement: "none" }
        )
      | null
  }["id"]
  readonly spaceId: {
    readonly id: string
    readonly spaceId: string
    readonly message?: {
      readonly id: string
      readonly text: string
      readonly files?: ReadonlyArray<{ readonly path: string; readonly name: string }>
    } | null
    readonly agentId?: string | null
    readonly defaultModels?: {
      readonly image_generation?: { readonly providerId: string; readonly modelId: string }
      readonly image_edit?: { readonly providerId: string; readonly modelId: string }
      readonly video_generation?: { readonly providerId: string; readonly modelId: string }
      readonly video_edit?: { readonly providerId: string; readonly modelId: string }
      readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
      readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
      readonly decisions?: { readonly providerId: string; readonly modelId: string }
      readonly realtime?: { readonly providerId: string; readonly modelId: string }
    } | null
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null
    readonly hand?:
      | (
          | { readonly placement: "colocated" }
          | { readonly placement: "remote"; readonly machineTemplateId: string }
          | { readonly placement: "standard" }
          | { readonly placement: "device"; readonly deviceId: string }
          | { readonly placement: "none" }
        )
      | null
  }["spaceId"]
  readonly message?: {
    readonly id: string
    readonly spaceId: string
    readonly message?: {
      readonly id: string
      readonly text: string
      readonly files?: ReadonlyArray<{ readonly path: string; readonly name: string }>
    } | null
    readonly agentId?: string | null
    readonly defaultModels?: {
      readonly image_generation?: { readonly providerId: string; readonly modelId: string }
      readonly image_edit?: { readonly providerId: string; readonly modelId: string }
      readonly video_generation?: { readonly providerId: string; readonly modelId: string }
      readonly video_edit?: { readonly providerId: string; readonly modelId: string }
      readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
      readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
      readonly decisions?: { readonly providerId: string; readonly modelId: string }
      readonly realtime?: { readonly providerId: string; readonly modelId: string }
    } | null
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null
    readonly hand?:
      | (
          | { readonly placement: "colocated" }
          | { readonly placement: "remote"; readonly machineTemplateId: string }
          | { readonly placement: "standard" }
          | { readonly placement: "device"; readonly deviceId: string }
          | { readonly placement: "none" }
        )
      | null
  }["message"]
  readonly agentId?: {
    readonly id: string
    readonly spaceId: string
    readonly message?: {
      readonly id: string
      readonly text: string
      readonly files?: ReadonlyArray<{ readonly path: string; readonly name: string }>
    } | null
    readonly agentId?: string | null
    readonly defaultModels?: {
      readonly image_generation?: { readonly providerId: string; readonly modelId: string }
      readonly image_edit?: { readonly providerId: string; readonly modelId: string }
      readonly video_generation?: { readonly providerId: string; readonly modelId: string }
      readonly video_edit?: { readonly providerId: string; readonly modelId: string }
      readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
      readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
      readonly decisions?: { readonly providerId: string; readonly modelId: string }
      readonly realtime?: { readonly providerId: string; readonly modelId: string }
    } | null
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null
    readonly hand?:
      | (
          | { readonly placement: "colocated" }
          | { readonly placement: "remote"; readonly machineTemplateId: string }
          | { readonly placement: "standard" }
          | { readonly placement: "device"; readonly deviceId: string }
          | { readonly placement: "none" }
        )
      | null
  }["agentId"]
  readonly defaultModels?: {
    readonly id: string
    readonly spaceId: string
    readonly message?: {
      readonly id: string
      readonly text: string
      readonly files?: ReadonlyArray<{ readonly path: string; readonly name: string }>
    } | null
    readonly agentId?: string | null
    readonly defaultModels?: {
      readonly image_generation?: { readonly providerId: string; readonly modelId: string }
      readonly image_edit?: { readonly providerId: string; readonly modelId: string }
      readonly video_generation?: { readonly providerId: string; readonly modelId: string }
      readonly video_edit?: { readonly providerId: string; readonly modelId: string }
      readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
      readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
      readonly decisions?: { readonly providerId: string; readonly modelId: string }
      readonly realtime?: { readonly providerId: string; readonly modelId: string }
    } | null
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null
    readonly hand?:
      | (
          | { readonly placement: "colocated" }
          | { readonly placement: "remote"; readonly machineTemplateId: string }
          | { readonly placement: "standard" }
          | { readonly placement: "device"; readonly deviceId: string }
          | { readonly placement: "none" }
        )
      | null
  }["defaultModels"]
  readonly model?: {
    readonly id: string
    readonly spaceId: string
    readonly message?: {
      readonly id: string
      readonly text: string
      readonly files?: ReadonlyArray<{ readonly path: string; readonly name: string }>
    } | null
    readonly agentId?: string | null
    readonly defaultModels?: {
      readonly image_generation?: { readonly providerId: string; readonly modelId: string }
      readonly image_edit?: { readonly providerId: string; readonly modelId: string }
      readonly video_generation?: { readonly providerId: string; readonly modelId: string }
      readonly video_edit?: { readonly providerId: string; readonly modelId: string }
      readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
      readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
      readonly decisions?: { readonly providerId: string; readonly modelId: string }
      readonly realtime?: { readonly providerId: string; readonly modelId: string }
    } | null
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null
    readonly hand?:
      | (
          | { readonly placement: "colocated" }
          | { readonly placement: "remote"; readonly machineTemplateId: string }
          | { readonly placement: "standard" }
          | { readonly placement: "device"; readonly deviceId: string }
          | { readonly placement: "none" }
        )
      | null
  }["model"]
  readonly hand?: {
    readonly id: string
    readonly spaceId: string
    readonly message?: {
      readonly id: string
      readonly text: string
      readonly files?: ReadonlyArray<{ readonly path: string; readonly name: string }>
    } | null
    readonly agentId?: string | null
    readonly defaultModels?: {
      readonly image_generation?: { readonly providerId: string; readonly modelId: string }
      readonly image_edit?: { readonly providerId: string; readonly modelId: string }
      readonly video_generation?: { readonly providerId: string; readonly modelId: string }
      readonly video_edit?: { readonly providerId: string; readonly modelId: string }
      readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
      readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
      readonly decisions?: { readonly providerId: string; readonly modelId: string }
      readonly realtime?: { readonly providerId: string; readonly modelId: string }
    } | null
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null
    readonly hand?:
      | (
          | { readonly placement: "colocated" }
          | { readonly placement: "remote"; readonly machineTemplateId: string }
          | { readonly placement: "standard" }
          | { readonly placement: "device"; readonly deviceId: string }
          | { readonly placement: "none" }
        )
      | null
  }["hand"]
}

export type SessionCreateOutput = SessionInfo

export type SessionArchiveInput = { readonly id: { readonly id: string }["id"] }

export type SessionArchiveOutput = SessionInfo

export type ChatAccessInput = {
  readonly id: { readonly id: string }["id"]
  readonly unreachable?: { readonly unreachable?: "true" | "false" | undefined }["unreachable"]
}

export type ChatAccessOutput = SessionClientAccess

export type ChatMessagesInput = {
  readonly id: { readonly id: string }["id"]
  readonly limit?: { readonly limit?: number | undefined; readonly cursor?: string | undefined }["limit"]
  readonly cursor?: { readonly limit?: number | undefined; readonly cursor?: string | undefined }["cursor"]
}

export type ChatMessagesOutput = SessionMessagePage

export type ChatRetryInput = {
  readonly id: { readonly id: string }["id"]
  readonly message?: {
    readonly message?: {
      readonly id: string
      readonly text: string
      readonly files?: ReadonlyArray<{ readonly path: string; readonly name: string }>
    } | null
  }["message"]
}

export type ChatRetryOutput = void

export type ChatStateInput = { readonly id: { readonly id: string }["id"] }

export type ChatStateOutput = SessionHandInfo

export type ChatRetryHandInput = { readonly id: { readonly id: string }["id"] }

export type ChatRetryHandOutput = void

export type ChatPrepareInput = { readonly id: { readonly id: string }["id"] }

export type ChatPrepareOutput = void

export type ChatModelsInput = {
  readonly id: { readonly id: string }["id"]
  readonly spaceId?: { readonly spaceId?: string | undefined }["spaceId"]
}

export type ChatModelsOutput = SessionModelChoices

export type ChatHandsInput = { readonly id: { readonly id: string }["id"] }

export type ChatHandsOutput = SessionHandOffers

export type ChatSetHandInput = {
  readonly id: { readonly id: string }["id"]
  readonly hand: {
    readonly hand:
      | { readonly placement: "colocated" }
      | { readonly placement: "remote"; readonly machineTemplateId: string }
      | { readonly placement: "standard" }
      | { readonly placement: "device"; readonly deviceId: string }
      | { readonly placement: "none" }
    readonly files?: ("move" | "checkpoint" | "leave") | undefined
    readonly whenDeviceIsBack?: boolean | undefined
  }["hand"]
  readonly files?: {
    readonly hand:
      | { readonly placement: "colocated" }
      | { readonly placement: "remote"; readonly machineTemplateId: string }
      | { readonly placement: "standard" }
      | { readonly placement: "device"; readonly deviceId: string }
      | { readonly placement: "none" }
    readonly files?: ("move" | "checkpoint" | "leave") | undefined
    readonly whenDeviceIsBack?: boolean | undefined
  }["files"]
  readonly whenDeviceIsBack?: {
    readonly hand:
      | { readonly placement: "colocated" }
      | { readonly placement: "remote"; readonly machineTemplateId: string }
      | { readonly placement: "standard" }
      | { readonly placement: "device"; readonly deviceId: string }
      | { readonly placement: "none" }
    readonly files?: ("move" | "checkpoint" | "leave") | undefined
    readonly whenDeviceIsBack?: boolean | undefined
  }["whenDeviceIsBack"]
}

export type ChatSetHandOutput = SessionHandInfo

export type ChatPreviewHandInput = {
  readonly id: { readonly id: string }["id"]
  readonly hand: {
    readonly hand:
      | { readonly placement: "colocated" }
      | { readonly placement: "remote"; readonly machineTemplateId: string }
      | { readonly placement: "standard" }
      | { readonly placement: "device"; readonly deviceId: string }
      | { readonly placement: "none" }
    readonly files?: ("move" | "checkpoint" | "leave") | undefined
    readonly whenDeviceIsBack?: boolean | undefined
  }["hand"]
  readonly files?: {
    readonly hand:
      | { readonly placement: "colocated" }
      | { readonly placement: "remote"; readonly machineTemplateId: string }
      | { readonly placement: "standard" }
      | { readonly placement: "device"; readonly deviceId: string }
      | { readonly placement: "none" }
    readonly files?: ("move" | "checkpoint" | "leave") | undefined
    readonly whenDeviceIsBack?: boolean | undefined
  }["files"]
  readonly whenDeviceIsBack?: {
    readonly hand:
      | { readonly placement: "colocated" }
      | { readonly placement: "remote"; readonly machineTemplateId: string }
      | { readonly placement: "standard" }
      | { readonly placement: "device"; readonly deviceId: string }
      | { readonly placement: "none" }
    readonly files?: ("move" | "checkpoint" | "leave") | undefined
    readonly whenDeviceIsBack?: boolean | undefined
  }["whenDeviceIsBack"]
}

export type ChatPreviewHandOutput = SessionHandPreview

export type ChatCancelMoveInput = {
  readonly id: { readonly id: string }["id"]
  readonly moveId: { readonly moveId: string }["moveId"]
}

export type ChatCancelMoveOutput = SessionHandInfo

export type TaskListInput = {
  readonly spaceId?: {
    readonly spaceId?: string | undefined
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | undefined
    readonly includeDone?: boolean | undefined
    readonly priority?: ("low" | "medium" | "high") | undefined
    readonly agentId?: string | undefined
    readonly ownerId?: string | undefined
    readonly search?: string | undefined
    readonly label?: string | undefined
    readonly humanReview?: boolean | undefined
    readonly linkedTo?: string | undefined
    readonly parentId?: string | "none" | undefined
    readonly page: number
    readonly pageSize: number
  }["spaceId"]
  readonly status?: {
    readonly spaceId?: string | undefined
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | undefined
    readonly includeDone?: boolean | undefined
    readonly priority?: ("low" | "medium" | "high") | undefined
    readonly agentId?: string | undefined
    readonly ownerId?: string | undefined
    readonly search?: string | undefined
    readonly label?: string | undefined
    readonly humanReview?: boolean | undefined
    readonly linkedTo?: string | undefined
    readonly parentId?: string | "none" | undefined
    readonly page: number
    readonly pageSize: number
  }["status"]
  readonly includeDone?: {
    readonly spaceId?: string | undefined
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | undefined
    readonly includeDone?: boolean | undefined
    readonly priority?: ("low" | "medium" | "high") | undefined
    readonly agentId?: string | undefined
    readonly ownerId?: string | undefined
    readonly search?: string | undefined
    readonly label?: string | undefined
    readonly humanReview?: boolean | undefined
    readonly linkedTo?: string | undefined
    readonly parentId?: string | "none" | undefined
    readonly page: number
    readonly pageSize: number
  }["includeDone"]
  readonly priority?: {
    readonly spaceId?: string | undefined
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | undefined
    readonly includeDone?: boolean | undefined
    readonly priority?: ("low" | "medium" | "high") | undefined
    readonly agentId?: string | undefined
    readonly ownerId?: string | undefined
    readonly search?: string | undefined
    readonly label?: string | undefined
    readonly humanReview?: boolean | undefined
    readonly linkedTo?: string | undefined
    readonly parentId?: string | "none" | undefined
    readonly page: number
    readonly pageSize: number
  }["priority"]
  readonly agentId?: {
    readonly spaceId?: string | undefined
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | undefined
    readonly includeDone?: boolean | undefined
    readonly priority?: ("low" | "medium" | "high") | undefined
    readonly agentId?: string | undefined
    readonly ownerId?: string | undefined
    readonly search?: string | undefined
    readonly label?: string | undefined
    readonly humanReview?: boolean | undefined
    readonly linkedTo?: string | undefined
    readonly parentId?: string | "none" | undefined
    readonly page: number
    readonly pageSize: number
  }["agentId"]
  readonly ownerId?: {
    readonly spaceId?: string | undefined
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | undefined
    readonly includeDone?: boolean | undefined
    readonly priority?: ("low" | "medium" | "high") | undefined
    readonly agentId?: string | undefined
    readonly ownerId?: string | undefined
    readonly search?: string | undefined
    readonly label?: string | undefined
    readonly humanReview?: boolean | undefined
    readonly linkedTo?: string | undefined
    readonly parentId?: string | "none" | undefined
    readonly page: number
    readonly pageSize: number
  }["ownerId"]
  readonly search?: {
    readonly spaceId?: string | undefined
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | undefined
    readonly includeDone?: boolean | undefined
    readonly priority?: ("low" | "medium" | "high") | undefined
    readonly agentId?: string | undefined
    readonly ownerId?: string | undefined
    readonly search?: string | undefined
    readonly label?: string | undefined
    readonly humanReview?: boolean | undefined
    readonly linkedTo?: string | undefined
    readonly parentId?: string | "none" | undefined
    readonly page: number
    readonly pageSize: number
  }["search"]
  readonly label?: {
    readonly spaceId?: string | undefined
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | undefined
    readonly includeDone?: boolean | undefined
    readonly priority?: ("low" | "medium" | "high") | undefined
    readonly agentId?: string | undefined
    readonly ownerId?: string | undefined
    readonly search?: string | undefined
    readonly label?: string | undefined
    readonly humanReview?: boolean | undefined
    readonly linkedTo?: string | undefined
    readonly parentId?: string | "none" | undefined
    readonly page: number
    readonly pageSize: number
  }["label"]
  readonly humanReview?: {
    readonly spaceId?: string | undefined
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | undefined
    readonly includeDone?: boolean | undefined
    readonly priority?: ("low" | "medium" | "high") | undefined
    readonly agentId?: string | undefined
    readonly ownerId?: string | undefined
    readonly search?: string | undefined
    readonly label?: string | undefined
    readonly humanReview?: boolean | undefined
    readonly linkedTo?: string | undefined
    readonly parentId?: string | "none" | undefined
    readonly page: number
    readonly pageSize: number
  }["humanReview"]
  readonly linkedTo?: {
    readonly spaceId?: string | undefined
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | undefined
    readonly includeDone?: boolean | undefined
    readonly priority?: ("low" | "medium" | "high") | undefined
    readonly agentId?: string | undefined
    readonly ownerId?: string | undefined
    readonly search?: string | undefined
    readonly label?: string | undefined
    readonly humanReview?: boolean | undefined
    readonly linkedTo?: string | undefined
    readonly parentId?: string | "none" | undefined
    readonly page: number
    readonly pageSize: number
  }["linkedTo"]
  readonly parentId?: {
    readonly spaceId?: string | undefined
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | undefined
    readonly includeDone?: boolean | undefined
    readonly priority?: ("low" | "medium" | "high") | undefined
    readonly agentId?: string | undefined
    readonly ownerId?: string | undefined
    readonly search?: string | undefined
    readonly label?: string | undefined
    readonly humanReview?: boolean | undefined
    readonly linkedTo?: string | undefined
    readonly parentId?: string | "none" | undefined
    readonly page: number
    readonly pageSize: number
  }["parentId"]
  readonly page: {
    readonly spaceId?: string | undefined
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | undefined
    readonly includeDone?: boolean | undefined
    readonly priority?: ("low" | "medium" | "high") | undefined
    readonly agentId?: string | undefined
    readonly ownerId?: string | undefined
    readonly search?: string | undefined
    readonly label?: string | undefined
    readonly humanReview?: boolean | undefined
    readonly linkedTo?: string | undefined
    readonly parentId?: string | "none" | undefined
    readonly page: number
    readonly pageSize: number
  }["page"]
  readonly pageSize: {
    readonly spaceId?: string | undefined
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | undefined
    readonly includeDone?: boolean | undefined
    readonly priority?: ("low" | "medium" | "high") | undefined
    readonly agentId?: string | undefined
    readonly ownerId?: string | undefined
    readonly search?: string | undefined
    readonly label?: string | undefined
    readonly humanReview?: boolean | undefined
    readonly linkedTo?: string | undefined
    readonly parentId?: string | "none" | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type TaskListOutput = TaskPage

export type TaskGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type TaskGetOutput = TaskInfo

export type TaskCreateInput = {
  readonly spaceId: {
    readonly spaceId: string
    readonly title: string
    readonly description?: string | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null
    readonly labels?: ReadonlyArray<string> | null
    readonly links?: ReadonlyArray<string> | null
    readonly dueAt?: string | null
    readonly agentId?: string | null
    readonly ownerId?: string | null
    readonly parentId?: string | null
  }["spaceId"]
  readonly title: {
    readonly spaceId: string
    readonly title: string
    readonly description?: string | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null
    readonly labels?: ReadonlyArray<string> | null
    readonly links?: ReadonlyArray<string> | null
    readonly dueAt?: string | null
    readonly agentId?: string | null
    readonly ownerId?: string | null
    readonly parentId?: string | null
  }["title"]
  readonly description?: {
    readonly spaceId: string
    readonly title: string
    readonly description?: string | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null
    readonly labels?: ReadonlyArray<string> | null
    readonly links?: ReadonlyArray<string> | null
    readonly dueAt?: string | null
    readonly agentId?: string | null
    readonly ownerId?: string | null
    readonly parentId?: string | null
  }["description"]
  readonly status?: {
    readonly spaceId: string
    readonly title: string
    readonly description?: string | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null
    readonly labels?: ReadonlyArray<string> | null
    readonly links?: ReadonlyArray<string> | null
    readonly dueAt?: string | null
    readonly agentId?: string | null
    readonly ownerId?: string | null
    readonly parentId?: string | null
  }["status"]
  readonly priority?: {
    readonly spaceId: string
    readonly title: string
    readonly description?: string | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null
    readonly labels?: ReadonlyArray<string> | null
    readonly links?: ReadonlyArray<string> | null
    readonly dueAt?: string | null
    readonly agentId?: string | null
    readonly ownerId?: string | null
    readonly parentId?: string | null
  }["priority"]
  readonly labels?: {
    readonly spaceId: string
    readonly title: string
    readonly description?: string | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null
    readonly labels?: ReadonlyArray<string> | null
    readonly links?: ReadonlyArray<string> | null
    readonly dueAt?: string | null
    readonly agentId?: string | null
    readonly ownerId?: string | null
    readonly parentId?: string | null
  }["labels"]
  readonly links?: {
    readonly spaceId: string
    readonly title: string
    readonly description?: string | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null
    readonly labels?: ReadonlyArray<string> | null
    readonly links?: ReadonlyArray<string> | null
    readonly dueAt?: string | null
    readonly agentId?: string | null
    readonly ownerId?: string | null
    readonly parentId?: string | null
  }["links"]
  readonly dueAt?: {
    readonly spaceId: string
    readonly title: string
    readonly description?: string | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null
    readonly labels?: ReadonlyArray<string> | null
    readonly links?: ReadonlyArray<string> | null
    readonly dueAt?: string | null
    readonly agentId?: string | null
    readonly ownerId?: string | null
    readonly parentId?: string | null
  }["dueAt"]
  readonly agentId?: {
    readonly spaceId: string
    readonly title: string
    readonly description?: string | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null
    readonly labels?: ReadonlyArray<string> | null
    readonly links?: ReadonlyArray<string> | null
    readonly dueAt?: string | null
    readonly agentId?: string | null
    readonly ownerId?: string | null
    readonly parentId?: string | null
  }["agentId"]
  readonly ownerId?: {
    readonly spaceId: string
    readonly title: string
    readonly description?: string | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null
    readonly labels?: ReadonlyArray<string> | null
    readonly links?: ReadonlyArray<string> | null
    readonly dueAt?: string | null
    readonly agentId?: string | null
    readonly ownerId?: string | null
    readonly parentId?: string | null
  }["ownerId"]
  readonly parentId?: {
    readonly spaceId: string
    readonly title: string
    readonly description?: string | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null
    readonly labels?: ReadonlyArray<string> | null
    readonly links?: ReadonlyArray<string> | null
    readonly dueAt?: string | null
    readonly agentId?: string | null
    readonly ownerId?: string | null
    readonly parentId?: string | null
  }["parentId"]
}

export type TaskCreateOutput = TaskInfo

export type TaskUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly title?: {
    readonly title?: string | null
    readonly description?: string | null | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null | null
    readonly labels?: ReadonlyArray<string> | null
    readonly dueAt?: string | null | null
    readonly addLinks?: ReadonlyArray<string> | null
    readonly removeLinks?: ReadonlyArray<string | string> | null
    readonly parentId?: string | null | null
  }["title"]
  readonly description?: {
    readonly title?: string | null
    readonly description?: string | null | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null | null
    readonly labels?: ReadonlyArray<string> | null
    readonly dueAt?: string | null | null
    readonly addLinks?: ReadonlyArray<string> | null
    readonly removeLinks?: ReadonlyArray<string | string> | null
    readonly parentId?: string | null | null
  }["description"]
  readonly status?: {
    readonly title?: string | null
    readonly description?: string | null | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null | null
    readonly labels?: ReadonlyArray<string> | null
    readonly dueAt?: string | null | null
    readonly addLinks?: ReadonlyArray<string> | null
    readonly removeLinks?: ReadonlyArray<string | string> | null
    readonly parentId?: string | null | null
  }["status"]
  readonly priority?: {
    readonly title?: string | null
    readonly description?: string | null | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null | null
    readonly labels?: ReadonlyArray<string> | null
    readonly dueAt?: string | null | null
    readonly addLinks?: ReadonlyArray<string> | null
    readonly removeLinks?: ReadonlyArray<string | string> | null
    readonly parentId?: string | null | null
  }["priority"]
  readonly labels?: {
    readonly title?: string | null
    readonly description?: string | null | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null | null
    readonly labels?: ReadonlyArray<string> | null
    readonly dueAt?: string | null | null
    readonly addLinks?: ReadonlyArray<string> | null
    readonly removeLinks?: ReadonlyArray<string | string> | null
    readonly parentId?: string | null | null
  }["labels"]
  readonly dueAt?: {
    readonly title?: string | null
    readonly description?: string | null | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null | null
    readonly labels?: ReadonlyArray<string> | null
    readonly dueAt?: string | null | null
    readonly addLinks?: ReadonlyArray<string> | null
    readonly removeLinks?: ReadonlyArray<string | string> | null
    readonly parentId?: string | null | null
  }["dueAt"]
  readonly addLinks?: {
    readonly title?: string | null
    readonly description?: string | null | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null | null
    readonly labels?: ReadonlyArray<string> | null
    readonly dueAt?: string | null | null
    readonly addLinks?: ReadonlyArray<string> | null
    readonly removeLinks?: ReadonlyArray<string | string> | null
    readonly parentId?: string | null | null
  }["addLinks"]
  readonly removeLinks?: {
    readonly title?: string | null
    readonly description?: string | null | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null | null
    readonly labels?: ReadonlyArray<string> | null
    readonly dueAt?: string | null | null
    readonly addLinks?: ReadonlyArray<string> | null
    readonly removeLinks?: ReadonlyArray<string | string> | null
    readonly parentId?: string | null | null
  }["removeLinks"]
  readonly parentId?: {
    readonly title?: string | null
    readonly description?: string | null | null
    readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
    readonly priority?: ("low" | "medium" | "high") | null | null
    readonly labels?: ReadonlyArray<string> | null
    readonly dueAt?: string | null | null
    readonly addLinks?: ReadonlyArray<string> | null
    readonly removeLinks?: ReadonlyArray<string | string> | null
    readonly parentId?: string | null | null
  }["parentId"]
}

export type TaskUpdateOutput = TaskInfo

export type TaskArchiveInput = { readonly id: { readonly id: string }["id"] }

export type TaskArchiveOutput = TaskInfo

export type TaskAssignInput = {
  readonly id: { readonly id: string }["id"]
  readonly agentId?: {
    readonly agentId?: string | null | null
    readonly ownerId?: string | null | null
    readonly spaceId?: string | null
    readonly note?: string | null
    readonly start?: "new" | "continue" | "none" | null
  }["agentId"]
  readonly ownerId?: {
    readonly agentId?: string | null | null
    readonly ownerId?: string | null | null
    readonly spaceId?: string | null
    readonly note?: string | null
    readonly start?: "new" | "continue" | "none" | null
  }["ownerId"]
  readonly spaceId?: {
    readonly agentId?: string | null | null
    readonly ownerId?: string | null | null
    readonly spaceId?: string | null
    readonly note?: string | null
    readonly start?: "new" | "continue" | "none" | null
  }["spaceId"]
  readonly note?: {
    readonly agentId?: string | null | null
    readonly ownerId?: string | null | null
    readonly spaceId?: string | null
    readonly note?: string | null
    readonly start?: "new" | "continue" | "none" | null
  }["note"]
  readonly start?: {
    readonly agentId?: string | null | null
    readonly ownerId?: string | null | null
    readonly spaceId?: string | null
    readonly note?: string | null
    readonly start?: "new" | "continue" | "none" | null
  }["start"]
}

export type TaskAssignOutput = TaskInfo

export type TaskStartInput = {
  readonly id: { readonly id: string }["id"]
  readonly mode: { readonly mode: "new" | "continue" }["mode"]
}

export type TaskStartOutput = TaskInfo

export type TaskReviewInput = {
  readonly id: { readonly id: string }["id"]
  readonly payload:
    | { readonly humanReview: true; readonly reason: string }
    | {
        readonly humanReview: false
        readonly decision: "approved" | "changes_requested"
        readonly comment?: string | null
        readonly start?: "continue" | "none" | null
      }
}

export type TaskReviewOutput = TaskInfo

export type TaskFinishInput = {
  readonly id: { readonly id: string }["id"]
  readonly note?: { readonly note?: string | undefined }["note"]
}

export type TaskFinishOutput = TaskInfo

export type TaskCommentCreateInput = {
  readonly taskId: { readonly taskId: string; readonly body: string }["taskId"]
  readonly body: { readonly taskId: string; readonly body: string }["body"]
}

export type TaskCommentCreateOutput = TaskCommentInfo

export type TaskCommentUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly body: { readonly body: string }["body"]
}

export type TaskCommentUpdateOutput = TaskCommentInfo

export type TaskCommentArchiveInput = { readonly id: { readonly id: string }["id"] }

export type TaskCommentArchiveOutput = TaskCommentInfo

export type TemplateCatalogListOutput = Array<TemplateSummary>

export type TemplateCatalogGetInput = { readonly slug: { readonly slug: string }["slug"] }

export type TemplateCatalogGetOutput = TemplateDetail

export type TemplateInstallPreviewInput = {
  readonly slug: {
    readonly slug: string
    readonly destination:
      | { readonly kind: "existing"; readonly spaceId: string }
      | { readonly kind: "new"; readonly name: string; readonly slug: string }
    readonly agents?: ReadonlyArray<string> | undefined
    readonly names?: { readonly [x: string]: string } | undefined
    readonly bindings?:
      | { readonly [x: string]: { readonly installId: string; readonly places: readonly [string, ...Array<string>] } }
      | undefined
    readonly chatOnly?: boolean | undefined
    readonly start?:
      | { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> }
      | undefined
  }["slug"]
  readonly destination: {
    readonly slug: string
    readonly destination:
      | { readonly kind: "existing"; readonly spaceId: string }
      | { readonly kind: "new"; readonly name: string; readonly slug: string }
    readonly agents?: ReadonlyArray<string> | undefined
    readonly names?: { readonly [x: string]: string } | undefined
    readonly bindings?:
      | { readonly [x: string]: { readonly installId: string; readonly places: readonly [string, ...Array<string>] } }
      | undefined
    readonly chatOnly?: boolean | undefined
    readonly start?:
      | { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> }
      | undefined
  }["destination"]
  readonly agents?: {
    readonly slug: string
    readonly destination:
      | { readonly kind: "existing"; readonly spaceId: string }
      | { readonly kind: "new"; readonly name: string; readonly slug: string }
    readonly agents?: ReadonlyArray<string> | undefined
    readonly names?: { readonly [x: string]: string } | undefined
    readonly bindings?:
      | { readonly [x: string]: { readonly installId: string; readonly places: readonly [string, ...Array<string>] } }
      | undefined
    readonly chatOnly?: boolean | undefined
    readonly start?:
      | { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> }
      | undefined
  }["agents"]
  readonly names?: {
    readonly slug: string
    readonly destination:
      | { readonly kind: "existing"; readonly spaceId: string }
      | { readonly kind: "new"; readonly name: string; readonly slug: string }
    readonly agents?: ReadonlyArray<string> | undefined
    readonly names?: { readonly [x: string]: string } | undefined
    readonly bindings?:
      | { readonly [x: string]: { readonly installId: string; readonly places: readonly [string, ...Array<string>] } }
      | undefined
    readonly chatOnly?: boolean | undefined
    readonly start?:
      | { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> }
      | undefined
  }["names"]
  readonly bindings?: {
    readonly slug: string
    readonly destination:
      | { readonly kind: "existing"; readonly spaceId: string }
      | { readonly kind: "new"; readonly name: string; readonly slug: string }
    readonly agents?: ReadonlyArray<string> | undefined
    readonly names?: { readonly [x: string]: string } | undefined
    readonly bindings?:
      | { readonly [x: string]: { readonly installId: string; readonly places: readonly [string, ...Array<string>] } }
      | undefined
    readonly chatOnly?: boolean | undefined
    readonly start?:
      | { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> }
      | undefined
  }["bindings"]
  readonly chatOnly?: {
    readonly slug: string
    readonly destination:
      | { readonly kind: "existing"; readonly spaceId: string }
      | { readonly kind: "new"; readonly name: string; readonly slug: string }
    readonly agents?: ReadonlyArray<string> | undefined
    readonly names?: { readonly [x: string]: string } | undefined
    readonly bindings?:
      | { readonly [x: string]: { readonly installId: string; readonly places: readonly [string, ...Array<string>] } }
      | undefined
    readonly chatOnly?: boolean | undefined
    readonly start?:
      | { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> }
      | undefined
  }["chatOnly"]
  readonly start?: {
    readonly slug: string
    readonly destination:
      | { readonly kind: "existing"; readonly spaceId: string }
      | { readonly kind: "new"; readonly name: string; readonly slug: string }
    readonly agents?: ReadonlyArray<string> | undefined
    readonly names?: { readonly [x: string]: string } | undefined
    readonly bindings?:
      | { readonly [x: string]: { readonly installId: string; readonly places: readonly [string, ...Array<string>] } }
      | undefined
    readonly chatOnly?: boolean | undefined
    readonly start?:
      | { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> }
      | undefined
  }["start"]
}

export type TemplateInstallPreviewOutput = TemplateInstallPreview

export type TemplateInstallApplyInput = {
  readonly slug: {
    readonly slug: string
    readonly destination:
      | { readonly kind: "existing"; readonly spaceId: string }
      | { readonly kind: "new"; readonly name: string; readonly slug: string }
    readonly agents?: ReadonlyArray<string> | undefined
    readonly names?: { readonly [x: string]: string } | undefined
    readonly bindings?:
      | { readonly [x: string]: { readonly installId: string; readonly places: readonly [string, ...Array<string>] } }
      | undefined
    readonly chatOnly?: boolean | undefined
    readonly start?:
      | { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> }
      | undefined
    readonly digest: string
  }["slug"]
  readonly destination: {
    readonly slug: string
    readonly destination:
      | { readonly kind: "existing"; readonly spaceId: string }
      | { readonly kind: "new"; readonly name: string; readonly slug: string }
    readonly agents?: ReadonlyArray<string> | undefined
    readonly names?: { readonly [x: string]: string } | undefined
    readonly bindings?:
      | { readonly [x: string]: { readonly installId: string; readonly places: readonly [string, ...Array<string>] } }
      | undefined
    readonly chatOnly?: boolean | undefined
    readonly start?:
      | { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> }
      | undefined
    readonly digest: string
  }["destination"]
  readonly agents?: {
    readonly slug: string
    readonly destination:
      | { readonly kind: "existing"; readonly spaceId: string }
      | { readonly kind: "new"; readonly name: string; readonly slug: string }
    readonly agents?: ReadonlyArray<string> | undefined
    readonly names?: { readonly [x: string]: string } | undefined
    readonly bindings?:
      | { readonly [x: string]: { readonly installId: string; readonly places: readonly [string, ...Array<string>] } }
      | undefined
    readonly chatOnly?: boolean | undefined
    readonly start?:
      | { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> }
      | undefined
    readonly digest: string
  }["agents"]
  readonly names?: {
    readonly slug: string
    readonly destination:
      | { readonly kind: "existing"; readonly spaceId: string }
      | { readonly kind: "new"; readonly name: string; readonly slug: string }
    readonly agents?: ReadonlyArray<string> | undefined
    readonly names?: { readonly [x: string]: string } | undefined
    readonly bindings?:
      | { readonly [x: string]: { readonly installId: string; readonly places: readonly [string, ...Array<string>] } }
      | undefined
    readonly chatOnly?: boolean | undefined
    readonly start?:
      | { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> }
      | undefined
    readonly digest: string
  }["names"]
  readonly bindings?: {
    readonly slug: string
    readonly destination:
      | { readonly kind: "existing"; readonly spaceId: string }
      | { readonly kind: "new"; readonly name: string; readonly slug: string }
    readonly agents?: ReadonlyArray<string> | undefined
    readonly names?: { readonly [x: string]: string } | undefined
    readonly bindings?:
      | { readonly [x: string]: { readonly installId: string; readonly places: readonly [string, ...Array<string>] } }
      | undefined
    readonly chatOnly?: boolean | undefined
    readonly start?:
      | { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> }
      | undefined
    readonly digest: string
  }["bindings"]
  readonly chatOnly?: {
    readonly slug: string
    readonly destination:
      | { readonly kind: "existing"; readonly spaceId: string }
      | { readonly kind: "new"; readonly name: string; readonly slug: string }
    readonly agents?: ReadonlyArray<string> | undefined
    readonly names?: { readonly [x: string]: string } | undefined
    readonly bindings?:
      | { readonly [x: string]: { readonly installId: string; readonly places: readonly [string, ...Array<string>] } }
      | undefined
    readonly chatOnly?: boolean | undefined
    readonly start?:
      | { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> }
      | undefined
    readonly digest: string
  }["chatOnly"]
  readonly start?: {
    readonly slug: string
    readonly destination:
      | { readonly kind: "existing"; readonly spaceId: string }
      | { readonly kind: "new"; readonly name: string; readonly slug: string }
    readonly agents?: ReadonlyArray<string> | undefined
    readonly names?: { readonly [x: string]: string } | undefined
    readonly bindings?:
      | { readonly [x: string]: { readonly installId: string; readonly places: readonly [string, ...Array<string>] } }
      | undefined
    readonly chatOnly?: boolean | undefined
    readonly start?:
      | { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> }
      | undefined
    readonly digest: string
  }["start"]
  readonly digest: {
    readonly slug: string
    readonly destination:
      | { readonly kind: "existing"; readonly spaceId: string }
      | { readonly kind: "new"; readonly name: string; readonly slug: string }
    readonly agents?: ReadonlyArray<string> | undefined
    readonly names?: { readonly [x: string]: string } | undefined
    readonly bindings?:
      | { readonly [x: string]: { readonly installId: string; readonly places: readonly [string, ...Array<string>] } }
      | undefined
    readonly chatOnly?: boolean | undefined
    readonly start?:
      | { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> }
      | undefined
    readonly digest: string
  }["digest"]
}

export type TemplateInstallApplyOutput = TemplateInstallReceipt

export type TaskActivityListInput = {
  readonly taskId: { readonly taskId: string; readonly page: number; readonly pageSize: number }["taskId"]
  readonly page: { readonly taskId: string; readonly page: number; readonly pageSize: number }["page"]
  readonly pageSize: { readonly taskId: string; readonly page: number; readonly pageSize: number }["pageSize"]
}

export type TaskActivityListOutput = TaskActivityPage

export type LinkSessionLinksInput = { readonly id: { readonly id: string }["id"] }

export type LinkSessionLinksOutput = SessionLinksInfo

export type LinkSessionUsageInput = { readonly id: { readonly id: string }["id"] }

export type LinkSessionUsageOutput = SessionUsageInfo

export type LinkSessionPullRequestsInput = { readonly id: { readonly id: string }["id"] }

export type LinkSessionPullRequestsOutput = Array<PullRequestInfo>

export type LinkTaskPullRequestsInput = { readonly id: { readonly id: string }["id"] }

export type LinkTaskPullRequestsOutput = Array<PullRequestInfo>

export type LabelListInput = {
  readonly spaceId?: {
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["spaceId"]
  readonly page: { readonly spaceId?: string | undefined; readonly page: number; readonly pageSize: number }["page"]
  readonly pageSize: {
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type LabelListOutput = LabelPage

export type LabelCreateInput = {
  readonly spaceId?: {
    readonly spaceId?: string | null
    readonly name: string
    readonly color?: string | null | null
  }["spaceId"]
  readonly name: {
    readonly spaceId?: string | null
    readonly name: string
    readonly color?: string | null | null
  }["name"]
  readonly color?: {
    readonly spaceId?: string | null
    readonly name: string
    readonly color?: string | null | null
  }["color"]
}

export type LabelCreateOutput = LabelInfo

export type LabelUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly name?: { readonly name?: string | null; readonly color?: string | null | null }["name"]
  readonly color?: { readonly name?: string | null; readonly color?: string | null | null }["color"]
}

export type LabelUpdateOutput = LabelInfo

export type LabelArchiveInput = { readonly id: { readonly id: string }["id"] }

export type LabelArchiveOutput = LabelInfo

export type ViewListInput = {
  readonly type?: {
    readonly type?: "task" | undefined
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["type"]
  readonly spaceId?: {
    readonly type?: "task" | undefined
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["spaceId"]
  readonly page: {
    readonly type?: "task" | undefined
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["page"]
  readonly pageSize: {
    readonly type?: "task" | undefined
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type ViewListOutput = ViewPage

export type ViewCreateInput = {
  readonly type: {
    readonly type: "task"
    readonly spaceId?: string | null
    readonly name: string
    readonly shared?: boolean | null
    readonly filters: { readonly [x: string]: ReadonlyArray<string> }
    readonly display?: {
      readonly layout: "list" | "board"
      readonly groupBy: string
      readonly orderBy: string
      readonly direction: "asc" | "desc"
      readonly showEmpty: boolean
      readonly properties: ReadonlyArray<string>
    } | null | null
  }["type"]
  readonly spaceId?: {
    readonly type: "task"
    readonly spaceId?: string | null
    readonly name: string
    readonly shared?: boolean | null
    readonly filters: { readonly [x: string]: ReadonlyArray<string> }
    readonly display?: {
      readonly layout: "list" | "board"
      readonly groupBy: string
      readonly orderBy: string
      readonly direction: "asc" | "desc"
      readonly showEmpty: boolean
      readonly properties: ReadonlyArray<string>
    } | null | null
  }["spaceId"]
  readonly name: {
    readonly type: "task"
    readonly spaceId?: string | null
    readonly name: string
    readonly shared?: boolean | null
    readonly filters: { readonly [x: string]: ReadonlyArray<string> }
    readonly display?: {
      readonly layout: "list" | "board"
      readonly groupBy: string
      readonly orderBy: string
      readonly direction: "asc" | "desc"
      readonly showEmpty: boolean
      readonly properties: ReadonlyArray<string>
    } | null | null
  }["name"]
  readonly shared?: {
    readonly type: "task"
    readonly spaceId?: string | null
    readonly name: string
    readonly shared?: boolean | null
    readonly filters: { readonly [x: string]: ReadonlyArray<string> }
    readonly display?: {
      readonly layout: "list" | "board"
      readonly groupBy: string
      readonly orderBy: string
      readonly direction: "asc" | "desc"
      readonly showEmpty: boolean
      readonly properties: ReadonlyArray<string>
    } | null | null
  }["shared"]
  readonly filters: {
    readonly type: "task"
    readonly spaceId?: string | null
    readonly name: string
    readonly shared?: boolean | null
    readonly filters: { readonly [x: string]: ReadonlyArray<string> }
    readonly display?: {
      readonly layout: "list" | "board"
      readonly groupBy: string
      readonly orderBy: string
      readonly direction: "asc" | "desc"
      readonly showEmpty: boolean
      readonly properties: ReadonlyArray<string>
    } | null | null
  }["filters"]
  readonly display?: {
    readonly type: "task"
    readonly spaceId?: string | null
    readonly name: string
    readonly shared?: boolean | null
    readonly filters: { readonly [x: string]: ReadonlyArray<string> }
    readonly display?: {
      readonly layout: "list" | "board"
      readonly groupBy: string
      readonly orderBy: string
      readonly direction: "asc" | "desc"
      readonly showEmpty: boolean
      readonly properties: ReadonlyArray<string>
    } | null | null
  }["display"]
}

export type ViewCreateOutput = ViewInfo

export type ViewUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly name?: {
    readonly name?: string | null
    readonly shared?: boolean | null
    readonly filters?: { readonly [x: string]: ReadonlyArray<string> } | null
    readonly display?: {
      readonly layout: "list" | "board"
      readonly groupBy: string
      readonly orderBy: string
      readonly direction: "asc" | "desc"
      readonly showEmpty: boolean
      readonly properties: ReadonlyArray<string>
    } | null | null
  }["name"]
  readonly shared?: {
    readonly name?: string | null
    readonly shared?: boolean | null
    readonly filters?: { readonly [x: string]: ReadonlyArray<string> } | null
    readonly display?: {
      readonly layout: "list" | "board"
      readonly groupBy: string
      readonly orderBy: string
      readonly direction: "asc" | "desc"
      readonly showEmpty: boolean
      readonly properties: ReadonlyArray<string>
    } | null | null
  }["shared"]
  readonly filters?: {
    readonly name?: string | null
    readonly shared?: boolean | null
    readonly filters?: { readonly [x: string]: ReadonlyArray<string> } | null
    readonly display?: {
      readonly layout: "list" | "board"
      readonly groupBy: string
      readonly orderBy: string
      readonly direction: "asc" | "desc"
      readonly showEmpty: boolean
      readonly properties: ReadonlyArray<string>
    } | null | null
  }["filters"]
  readonly display?: {
    readonly name?: string | null
    readonly shared?: boolean | null
    readonly filters?: { readonly [x: string]: ReadonlyArray<string> } | null
    readonly display?: {
      readonly layout: "list" | "board"
      readonly groupBy: string
      readonly orderBy: string
      readonly direction: "asc" | "desc"
      readonly showEmpty: boolean
      readonly properties: ReadonlyArray<string>
    } | null | null
  }["display"]
}

export type ViewUpdateOutput = ViewInfo

export type ViewArchiveInput = { readonly id: { readonly id: string }["id"] }

export type ViewArchiveOutput = ViewInfo

export type ScheduleListInput = {
  readonly spaceId?: {
    readonly spaceId?: string | undefined
    readonly status?: ("active" | "paused" | "ended") | undefined
    readonly search?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["spaceId"]
  readonly status?: {
    readonly spaceId?: string | undefined
    readonly status?: ("active" | "paused" | "ended") | undefined
    readonly search?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["status"]
  readonly search?: {
    readonly spaceId?: string | undefined
    readonly status?: ("active" | "paused" | "ended") | undefined
    readonly search?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["search"]
  readonly page: {
    readonly spaceId?: string | undefined
    readonly status?: ("active" | "paused" | "ended") | undefined
    readonly search?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["page"]
  readonly pageSize: {
    readonly spaceId?: string | undefined
    readonly status?: ("active" | "paused" | "ended") | undefined
    readonly search?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type ScheduleListOutput = SchedulePage

export type ScheduleGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type ScheduleGetOutput = ScheduleInfo

export type ScheduleCreateInput = {
  readonly spaceId: {
    readonly spaceId: string
    readonly name: string
    readonly slug?: string | null
    readonly message: string
    readonly when:
      | { readonly cron: string; readonly timeZone?: string; readonly until?: string }
      | { readonly at: string }
      | { readonly in: string }
    readonly target?: ("new-chat" | "this-chat" | { readonly sessionId: string }) | null
    readonly agentId?: string | null
  }["spaceId"]
  readonly name: {
    readonly spaceId: string
    readonly name: string
    readonly slug?: string | null
    readonly message: string
    readonly when:
      | { readonly cron: string; readonly timeZone?: string; readonly until?: string }
      | { readonly at: string }
      | { readonly in: string }
    readonly target?: ("new-chat" | "this-chat" | { readonly sessionId: string }) | null
    readonly agentId?: string | null
  }["name"]
  readonly slug?: {
    readonly spaceId: string
    readonly name: string
    readonly slug?: string | null
    readonly message: string
    readonly when:
      | { readonly cron: string; readonly timeZone?: string; readonly until?: string }
      | { readonly at: string }
      | { readonly in: string }
    readonly target?: ("new-chat" | "this-chat" | { readonly sessionId: string }) | null
    readonly agentId?: string | null
  }["slug"]
  readonly message: {
    readonly spaceId: string
    readonly name: string
    readonly slug?: string | null
    readonly message: string
    readonly when:
      | { readonly cron: string; readonly timeZone?: string; readonly until?: string }
      | { readonly at: string }
      | { readonly in: string }
    readonly target?: ("new-chat" | "this-chat" | { readonly sessionId: string }) | null
    readonly agentId?: string | null
  }["message"]
  readonly when: {
    readonly spaceId: string
    readonly name: string
    readonly slug?: string | null
    readonly message: string
    readonly when:
      | { readonly cron: string; readonly timeZone?: string; readonly until?: string }
      | { readonly at: string }
      | { readonly in: string }
    readonly target?: ("new-chat" | "this-chat" | { readonly sessionId: string }) | null
    readonly agentId?: string | null
  }["when"]
  readonly target?: {
    readonly spaceId: string
    readonly name: string
    readonly slug?: string | null
    readonly message: string
    readonly when:
      | { readonly cron: string; readonly timeZone?: string; readonly until?: string }
      | { readonly at: string }
      | { readonly in: string }
    readonly target?: ("new-chat" | "this-chat" | { readonly sessionId: string }) | null
    readonly agentId?: string | null
  }["target"]
  readonly agentId?: {
    readonly spaceId: string
    readonly name: string
    readonly slug?: string | null
    readonly message: string
    readonly when:
      | { readonly cron: string; readonly timeZone?: string; readonly until?: string }
      | { readonly at: string }
      | { readonly in: string }
    readonly target?: ("new-chat" | "this-chat" | { readonly sessionId: string }) | null
    readonly agentId?: string | null
  }["agentId"]
}

export type ScheduleCreateOutput = ScheduleInfo

export type ScheduleUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly name?: {
    readonly name?: string | null
    readonly message?: string | null
    readonly when?:
      | (
          | { readonly cron: string; readonly timeZone?: string; readonly until?: string }
          | { readonly at: string }
          | { readonly in: string }
        )
      | null
    readonly target?: ("new-chat" | "this-chat" | { readonly sessionId: string }) | null
    readonly agentId?: string | null | null
  }["name"]
  readonly message?: {
    readonly name?: string | null
    readonly message?: string | null
    readonly when?:
      | (
          | { readonly cron: string; readonly timeZone?: string; readonly until?: string }
          | { readonly at: string }
          | { readonly in: string }
        )
      | null
    readonly target?: ("new-chat" | "this-chat" | { readonly sessionId: string }) | null
    readonly agentId?: string | null | null
  }["message"]
  readonly when?: {
    readonly name?: string | null
    readonly message?: string | null
    readonly when?:
      | (
          | { readonly cron: string; readonly timeZone?: string; readonly until?: string }
          | { readonly at: string }
          | { readonly in: string }
        )
      | null
    readonly target?: ("new-chat" | "this-chat" | { readonly sessionId: string }) | null
    readonly agentId?: string | null | null
  }["when"]
  readonly target?: {
    readonly name?: string | null
    readonly message?: string | null
    readonly when?:
      | (
          | { readonly cron: string; readonly timeZone?: string; readonly until?: string }
          | { readonly at: string }
          | { readonly in: string }
        )
      | null
    readonly target?: ("new-chat" | "this-chat" | { readonly sessionId: string }) | null
    readonly agentId?: string | null | null
  }["target"]
  readonly agentId?: {
    readonly name?: string | null
    readonly message?: string | null
    readonly when?:
      | (
          | { readonly cron: string; readonly timeZone?: string; readonly until?: string }
          | { readonly at: string }
          | { readonly in: string }
        )
      | null
    readonly target?: ("new-chat" | "this-chat" | { readonly sessionId: string }) | null
    readonly agentId?: string | null | null
  }["agentId"]
}

export type ScheduleUpdateOutput = ScheduleInfo

export type ScheduleArchiveInput = { readonly id: { readonly id: string }["id"] }

export type ScheduleArchiveOutput = ScheduleInfo

export type SchedulePauseInput = { readonly id: { readonly id: string }["id"] }

export type SchedulePauseOutput = ScheduleInfo

export type ScheduleResumeInput = { readonly id: { readonly id: string }["id"] }

export type ScheduleResumeOutput = ScheduleInfo

export type ScheduleRunInput = { readonly id: { readonly id: string }["id"] }

export type ScheduleRunOutput = ScheduleInfo

export type ScheduleRunListInput = {
  readonly scheduleId: {
    readonly scheduleId: string
    readonly status?: ("pending" | "started" | "skipped" | "failed") | undefined
    readonly page: number
    readonly pageSize: number
  }["scheduleId"]
  readonly status?: {
    readonly scheduleId: string
    readonly status?: ("pending" | "started" | "skipped" | "failed") | undefined
    readonly page: number
    readonly pageSize: number
  }["status"]
  readonly page: {
    readonly scheduleId: string
    readonly status?: ("pending" | "started" | "skipped" | "failed") | undefined
    readonly page: number
    readonly pageSize: number
  }["page"]
  readonly pageSize: {
    readonly scheduleId: string
    readonly status?: ("pending" | "started" | "skipped" | "failed") | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type ScheduleRunListOutput = ScheduleRunPage

export type WebhookListInput = {
  readonly spaceId?: {
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["spaceId"]
  readonly page: { readonly spaceId?: string | undefined; readonly page: number; readonly pageSize: number }["page"]
  readonly pageSize: {
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type WebhookListOutput = WebhookPage

export type WebhookGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type WebhookGetOutput = WebhookInfo

export type WebhookCreateInput = {
  readonly spaceId: {
    readonly spaceId: string
    readonly source:
      | {
          readonly _tag: "custom"
          readonly name: string
          readonly message: string
          readonly parser?: {
            readonly signature?:
              | { readonly kind: "none" }
              | { readonly kind: "header"; readonly header: string }
              | {
                  readonly kind: "hmac"
                  readonly header: string
                  readonly encoding: "hex" | "base64"
                  readonly prefix?: string
                }
              | { readonly kind: "standard" }
              | { readonly kind: "stripe" }
            readonly handshake?: string
            readonly signedHandshake?: string
            readonly filter?: string
            readonly eventId?: string
            readonly threadKey?: string
            readonly title?: string
          }
        }
      | { readonly _tag: "preset"; readonly appId: string; readonly preset: string }
    readonly slug?: string | null
    readonly agentId?: string | null
  }["spaceId"]
  readonly source: {
    readonly spaceId: string
    readonly source:
      | {
          readonly _tag: "custom"
          readonly name: string
          readonly message: string
          readonly parser?: {
            readonly signature?:
              | { readonly kind: "none" }
              | { readonly kind: "header"; readonly header: string }
              | {
                  readonly kind: "hmac"
                  readonly header: string
                  readonly encoding: "hex" | "base64"
                  readonly prefix?: string
                }
              | { readonly kind: "standard" }
              | { readonly kind: "stripe" }
            readonly handshake?: string
            readonly signedHandshake?: string
            readonly filter?: string
            readonly eventId?: string
            readonly threadKey?: string
            readonly title?: string
          }
        }
      | { readonly _tag: "preset"; readonly appId: string; readonly preset: string }
    readonly slug?: string | null
    readonly agentId?: string | null
  }["source"]
  readonly slug?: {
    readonly spaceId: string
    readonly source:
      | {
          readonly _tag: "custom"
          readonly name: string
          readonly message: string
          readonly parser?: {
            readonly signature?:
              | { readonly kind: "none" }
              | { readonly kind: "header"; readonly header: string }
              | {
                  readonly kind: "hmac"
                  readonly header: string
                  readonly encoding: "hex" | "base64"
                  readonly prefix?: string
                }
              | { readonly kind: "standard" }
              | { readonly kind: "stripe" }
            readonly handshake?: string
            readonly signedHandshake?: string
            readonly filter?: string
            readonly eventId?: string
            readonly threadKey?: string
            readonly title?: string
          }
        }
      | { readonly _tag: "preset"; readonly appId: string; readonly preset: string }
    readonly slug?: string | null
    readonly agentId?: string | null
  }["slug"]
  readonly agentId?: {
    readonly spaceId: string
    readonly source:
      | {
          readonly _tag: "custom"
          readonly name: string
          readonly message: string
          readonly parser?: {
            readonly signature?:
              | { readonly kind: "none" }
              | { readonly kind: "header"; readonly header: string }
              | {
                  readonly kind: "hmac"
                  readonly header: string
                  readonly encoding: "hex" | "base64"
                  readonly prefix?: string
                }
              | { readonly kind: "standard" }
              | { readonly kind: "stripe" }
            readonly handshake?: string
            readonly signedHandshake?: string
            readonly filter?: string
            readonly eventId?: string
            readonly threadKey?: string
            readonly title?: string
          }
        }
      | { readonly _tag: "preset"; readonly appId: string; readonly preset: string }
    readonly slug?: string | null
    readonly agentId?: string | null
  }["agentId"]
}

export type WebhookCreateOutput = WebhookInfo

export type WebhookUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly name?: {
    readonly name?: string | null
    readonly message?: string | null
    readonly parser?: {
      readonly signature?:
        | { readonly kind: "none" }
        | { readonly kind: "header"; readonly header: string }
        | {
            readonly kind: "hmac"
            readonly header: string
            readonly encoding: "hex" | "base64"
            readonly prefix?: string
          }
        | { readonly kind: "standard" }
        | { readonly kind: "stripe" }
      readonly handshake?: string
      readonly signedHandshake?: string
      readonly filter?: string
      readonly eventId?: string
      readonly threadKey?: string
      readonly title?: string
    } | null
    readonly agentId?: string | null | null
    readonly fallbackUserId?: string | null | null
    readonly mode?: ("listening" | "live") | null
  }["name"]
  readonly message?: {
    readonly name?: string | null
    readonly message?: string | null
    readonly parser?: {
      readonly signature?:
        | { readonly kind: "none" }
        | { readonly kind: "header"; readonly header: string }
        | {
            readonly kind: "hmac"
            readonly header: string
            readonly encoding: "hex" | "base64"
            readonly prefix?: string
          }
        | { readonly kind: "standard" }
        | { readonly kind: "stripe" }
      readonly handshake?: string
      readonly signedHandshake?: string
      readonly filter?: string
      readonly eventId?: string
      readonly threadKey?: string
      readonly title?: string
    } | null
    readonly agentId?: string | null | null
    readonly fallbackUserId?: string | null | null
    readonly mode?: ("listening" | "live") | null
  }["message"]
  readonly parser?: {
    readonly name?: string | null
    readonly message?: string | null
    readonly parser?: {
      readonly signature?:
        | { readonly kind: "none" }
        | { readonly kind: "header"; readonly header: string }
        | {
            readonly kind: "hmac"
            readonly header: string
            readonly encoding: "hex" | "base64"
            readonly prefix?: string
          }
        | { readonly kind: "standard" }
        | { readonly kind: "stripe" }
      readonly handshake?: string
      readonly signedHandshake?: string
      readonly filter?: string
      readonly eventId?: string
      readonly threadKey?: string
      readonly title?: string
    } | null
    readonly agentId?: string | null | null
    readonly fallbackUserId?: string | null | null
    readonly mode?: ("listening" | "live") | null
  }["parser"]
  readonly agentId?: {
    readonly name?: string | null
    readonly message?: string | null
    readonly parser?: {
      readonly signature?:
        | { readonly kind: "none" }
        | { readonly kind: "header"; readonly header: string }
        | {
            readonly kind: "hmac"
            readonly header: string
            readonly encoding: "hex" | "base64"
            readonly prefix?: string
          }
        | { readonly kind: "standard" }
        | { readonly kind: "stripe" }
      readonly handshake?: string
      readonly signedHandshake?: string
      readonly filter?: string
      readonly eventId?: string
      readonly threadKey?: string
      readonly title?: string
    } | null
    readonly agentId?: string | null | null
    readonly fallbackUserId?: string | null | null
    readonly mode?: ("listening" | "live") | null
  }["agentId"]
  readonly fallbackUserId?: {
    readonly name?: string | null
    readonly message?: string | null
    readonly parser?: {
      readonly signature?:
        | { readonly kind: "none" }
        | { readonly kind: "header"; readonly header: string }
        | {
            readonly kind: "hmac"
            readonly header: string
            readonly encoding: "hex" | "base64"
            readonly prefix?: string
          }
        | { readonly kind: "standard" }
        | { readonly kind: "stripe" }
      readonly handshake?: string
      readonly signedHandshake?: string
      readonly filter?: string
      readonly eventId?: string
      readonly threadKey?: string
      readonly title?: string
    } | null
    readonly agentId?: string | null | null
    readonly fallbackUserId?: string | null | null
    readonly mode?: ("listening" | "live") | null
  }["fallbackUserId"]
  readonly mode?: {
    readonly name?: string | null
    readonly message?: string | null
    readonly parser?: {
      readonly signature?:
        | { readonly kind: "none" }
        | { readonly kind: "header"; readonly header: string }
        | {
            readonly kind: "hmac"
            readonly header: string
            readonly encoding: "hex" | "base64"
            readonly prefix?: string
          }
        | { readonly kind: "standard" }
        | { readonly kind: "stripe" }
      readonly handshake?: string
      readonly signedHandshake?: string
      readonly filter?: string
      readonly eventId?: string
      readonly threadKey?: string
      readonly title?: string
    } | null
    readonly agentId?: string | null | null
    readonly fallbackUserId?: string | null | null
    readonly mode?: ("listening" | "live") | null
  }["mode"]
}

export type WebhookUpdateOutput = WebhookInfo

export type WebhookArchiveInput = { readonly id: { readonly id: string }["id"] }

export type WebhookArchiveOutput = WebhookInfo

export type WebhookRotateUrlInput = { readonly id: { readonly id: string }["id"] }

export type WebhookRotateUrlOutput = WebhookInfo

export type WebhookSetSigningSecretInput = {
  readonly id: { readonly id: string }["id"]
  readonly secret?: { readonly secret?: string | undefined }["secret"]
}

export type WebhookSetSigningSecretOutput = WebhookSecret

export type WebhookRevealSigningSecretInput = { readonly id: { readonly id: string }["id"] }

export type WebhookRevealSigningSecretOutput = WebhookSecret

export type WebhookTestInput = {
  readonly id: { readonly id: string }["id"]
  readonly parser?: {
    readonly parser?: {
      readonly signature?:
        | { readonly kind: "none" }
        | { readonly kind: "header"; readonly header: string }
        | {
            readonly kind: "hmac"
            readonly header: string
            readonly encoding: "hex" | "base64"
            readonly prefix?: string
          }
        | { readonly kind: "standard" }
        | { readonly kind: "stripe" }
      readonly handshake?: string
      readonly signedHandshake?: string
      readonly filter?: string
      readonly eventId?: string
      readonly threadKey?: string
      readonly title?: string
    } | null
    readonly requestIds?: ReadonlyArray<string> | null
  }["parser"]
  readonly requestIds?: {
    readonly parser?: {
      readonly signature?:
        | { readonly kind: "none" }
        | { readonly kind: "header"; readonly header: string }
        | {
            readonly kind: "hmac"
            readonly header: string
            readonly encoding: "hex" | "base64"
            readonly prefix?: string
          }
        | { readonly kind: "standard" }
        | { readonly kind: "stripe" }
      readonly handshake?: string
      readonly signedHandshake?: string
      readonly filter?: string
      readonly eventId?: string
      readonly threadKey?: string
      readonly title?: string
    } | null
    readonly requestIds?: ReadonlyArray<string> | null
  }["requestIds"]
}

export type WebhookTestOutput = WebhookTestResult

export type WebhookReplayInput = { readonly id: { readonly id: string }["id"] }

export type WebhookReplayOutput = WebhookReplayed

export type WebhookRequestSetupInput = { readonly id: { readonly id: string }["id"] }

export type WebhookRequestSetupOutput = WebhookSetupRequest

export type WebhookRequestListInput = {
  readonly webhookId: {
    readonly webhookId: string
    readonly outcome?:
      | (
          | "queued"
          | "started"
          | "continued"
          | "failed"
          | "recorded"
          | "throttled"
          | "answered"
          | "rejected"
          | "ignored"
          | "duplicate"
        )
      | undefined
    readonly page: number
    readonly pageSize: number
  }["webhookId"]
  readonly outcome?: {
    readonly webhookId: string
    readonly outcome?:
      | (
          | "queued"
          | "started"
          | "continued"
          | "failed"
          | "recorded"
          | "throttled"
          | "answered"
          | "rejected"
          | "ignored"
          | "duplicate"
        )
      | undefined
    readonly page: number
    readonly pageSize: number
  }["outcome"]
  readonly page: {
    readonly webhookId: string
    readonly outcome?:
      | (
          | "queued"
          | "started"
          | "continued"
          | "failed"
          | "recorded"
          | "throttled"
          | "answered"
          | "rejected"
          | "ignored"
          | "duplicate"
        )
      | undefined
    readonly page: number
    readonly pageSize: number
  }["page"]
  readonly pageSize: {
    readonly webhookId: string
    readonly outcome?:
      | (
          | "queued"
          | "started"
          | "continued"
          | "failed"
          | "recorded"
          | "throttled"
          | "answered"
          | "rejected"
          | "ignored"
          | "duplicate"
        )
      | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type WebhookRequestListOutput = WebhookRequestPage

export type WebhookRequestGetInput = { readonly id: { readonly id: string }["id"] }

export type WebhookRequestGetOutput = WebhookRequestDetail

export type ArtifactListInput = {
  readonly spaceId?: {
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["spaceId"]
  readonly page: { readonly spaceId?: string | undefined; readonly page: number; readonly pageSize: number }["page"]
  readonly pageSize: {
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type ArtifactListOutput = ArtifactPage

export type ArtifactGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type ArtifactGetOutput = ArtifactInfo

export type ArtifactUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly title?: { readonly title?: string | null; readonly name?: string | null | null }["title"]
  readonly name?: { readonly title?: string | null; readonly name?: string | null | null }["name"]
}

export type ArtifactUpdateOutput = ArtifactInfo

export type ArtifactArchiveInput = { readonly id: { readonly id: string }["id"] }

export type ArtifactArchiveOutput = ArtifactInfo

export type CredentialListInput = {
  readonly owner?: {
    readonly owner?: ("org" | "space" | "person" | "profile") | undefined
    readonly spaceId?: string | undefined
    readonly type?: ("key" | "basic" | "oauth" | "fields" | "route" | "client_credentials") | undefined
    readonly search?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["owner"]
  readonly spaceId?: {
    readonly owner?: ("org" | "space" | "person" | "profile") | undefined
    readonly spaceId?: string | undefined
    readonly type?: ("key" | "basic" | "oauth" | "fields" | "route" | "client_credentials") | undefined
    readonly search?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["spaceId"]
  readonly type?: {
    readonly owner?: ("org" | "space" | "person" | "profile") | undefined
    readonly spaceId?: string | undefined
    readonly type?: ("key" | "basic" | "oauth" | "fields" | "route" | "client_credentials") | undefined
    readonly search?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["type"]
  readonly search?: {
    readonly owner?: ("org" | "space" | "person" | "profile") | undefined
    readonly spaceId?: string | undefined
    readonly type?: ("key" | "basic" | "oauth" | "fields" | "route" | "client_credentials") | undefined
    readonly search?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["search"]
  readonly page: {
    readonly owner?: ("org" | "space" | "person" | "profile") | undefined
    readonly spaceId?: string | undefined
    readonly type?: ("key" | "basic" | "oauth" | "fields" | "route" | "client_credentials") | undefined
    readonly search?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["page"]
  readonly pageSize: {
    readonly owner?: ("org" | "space" | "person" | "profile") | undefined
    readonly spaceId?: string | undefined
    readonly type?: ("key" | "basic" | "oauth" | "fields" | "route" | "client_credentials") | undefined
    readonly search?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type CredentialListOutput = CredentialPage

export type CredentialGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type CredentialGetOutput = CredentialInfo

export type CredentialCreateInput = {
  readonly payload:
    | {
        readonly owner:
          | { readonly kind: "org" }
          | { readonly kind: "space"; readonly spaceId: string }
          | { readonly kind: "person"; readonly userId: string }
        readonly label: string
        readonly name?: string | null
        readonly hosts: ReadonlyArray<"*" | (string & {})>
        readonly inject?:
          | (
              | {
                  readonly op: "replace"
                  readonly in: readonly ["header" | "query" | "path", ...Array<"header" | "query" | "path">]
                }
              | {
                  readonly op: "setHeader"
                  readonly name: string
                  readonly format: "Bearer {value}" | "Basic {basic}" | "{value}"
                }
              | { readonly op: "route" }
            )
          | null
        readonly delivery?: ("egress" | "delivered") | null
        readonly value:
          | { readonly type: "key"; readonly value: string }
          | { readonly type: "basic"; readonly username: string; readonly password: string }
          | { readonly type: "fields"; readonly fields: { readonly [x: string]: string } }
          | {
              readonly type: "client_credentials"
              readonly clientId: string
              readonly clientSecret: string
              readonly tokenEndpoint: string
              readonly tokenEndpointAuth?: "client_secret_post" | "client_secret_basic" | null
              readonly scopes?: ReadonlyArray<string> | null
            }
          | {
              readonly type: "oauth"
              readonly accessToken: string
              readonly refreshToken: string
              readonly expiresAt: string
              readonly tokenEndpoint: string
              readonly clientId: string
              readonly requestFormat?: "form" | "json" | null
              readonly resource?: string | null
            }
      }
    | {
        readonly owner: { readonly kind: "profile"; readonly profileId: string }
        readonly item: { readonly mcp: string } | { readonly env: string }
        readonly hosts: ReadonlyArray<"*" | (string & {})>
        readonly value:
          | { readonly type: "key"; readonly value: string }
          | { readonly type: "basic"; readonly username: string; readonly password: string }
          | { readonly type: "fields"; readonly fields: { readonly [x: string]: string } }
          | {
              readonly type: "client_credentials"
              readonly clientId: string
              readonly clientSecret: string
              readonly tokenEndpoint: string
              readonly tokenEndpointAuth?: "client_secret_post" | "client_secret_basic" | null
              readonly scopes?: ReadonlyArray<string> | null
            }
          | {
              readonly type: "oauth"
              readonly accessToken: string
              readonly refreshToken: string
              readonly expiresAt: string
              readonly tokenEndpoint: string
              readonly clientId: string
              readonly requestFormat?: "form" | "json" | null
              readonly resource?: string | null
            }
      }
}

export type CredentialCreateOutput = CredentialInfo

export type CredentialUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly name?: {
    readonly name?: string | null | null
    readonly hosts?: ReadonlyArray<"*" | (string & {})> | null
    readonly delivery?: ("egress" | "delivered") | null
  }["name"]
  readonly hosts?: {
    readonly name?: string | null | null
    readonly hosts?: ReadonlyArray<"*" | (string & {})> | null
    readonly delivery?: ("egress" | "delivered") | null
  }["hosts"]
  readonly delivery?: {
    readonly name?: string | null | null
    readonly hosts?: ReadonlyArray<"*" | (string & {})> | null
    readonly delivery?: ("egress" | "delivered") | null
  }["delivery"]
}

export type CredentialUpdateOutput = CredentialInfo

export type CredentialRotateInput = {
  readonly id: { readonly id: string }["id"]
  readonly value: {
    readonly value:
      | { readonly type: "key"; readonly value: string }
      | { readonly type: "basic"; readonly username: string; readonly password: string }
      | { readonly type: "fields"; readonly fields: { readonly [x: string]: string } }
      | {
          readonly type: "client_credentials"
          readonly clientId: string
          readonly clientSecret: string
          readonly tokenEndpoint: string
          readonly tokenEndpointAuth?: "client_secret_post" | "client_secret_basic" | null
          readonly scopes?: ReadonlyArray<string> | null
        }
      | {
          readonly type: "oauth"
          readonly accessToken: string
          readonly refreshToken: string
          readonly expiresAt: string
          readonly tokenEndpoint: string
          readonly clientId: string
          readonly requestFormat?: "form" | "json" | null
          readonly resource?: string | null
        }
  }["value"]
}

export type CredentialRotateOutput = CredentialInfo

export type CredentialMoveInput = {
  readonly id: { readonly id: string }["id"]
  readonly owner: {
    readonly owner:
      | { readonly kind: "org" }
      | { readonly kind: "space"; readonly spaceId: string }
      | { readonly kind: "person"; readonly userId: string }
  }["owner"]
}

export type CredentialMoveOutput = CredentialInfo

export type CredentialCopyInput = {
  readonly id: { readonly id: string }["id"]
  readonly owner: {
    readonly owner:
      | { readonly kind: "org" }
      | { readonly kind: "space"; readonly spaceId: string }
      | { readonly kind: "person"; readonly userId: string }
  }["owner"]
}

export type CredentialCopyOutput = CredentialInfo

export type CredentialRemoveInput = { readonly id: { readonly id: string }["id"] }

export type CredentialRemoveOutput = CredentialInfo

export type CredentialConnectCredentialConnectInput = {
  readonly profileId: {
    readonly profileId: string
    readonly item: { readonly mcp: string }
    readonly reconnect?: boolean | null
    readonly returnTo?: string | null
  }["profileId"]
  readonly item: {
    readonly profileId: string
    readonly item: { readonly mcp: string }
    readonly reconnect?: boolean | null
    readonly returnTo?: string | null
  }["item"]
  readonly reconnect?: {
    readonly profileId: string
    readonly item: { readonly mcp: string }
    readonly reconnect?: boolean | null
    readonly returnTo?: string | null
  }["reconnect"]
  readonly returnTo?: {
    readonly profileId: string
    readonly item: { readonly mcp: string }
    readonly reconnect?: boolean | null
    readonly returnTo?: string | null
  }["returnTo"]
}

export type CredentialConnectCredentialConnectOutput = WriteResultRedirect | CredentialInfo

export type OauthSessionGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type OauthSessionGetOutput = OAuthSessionInfo

export type OauthAppListInput = {
  readonly page: { readonly page: number; readonly pageSize: number }["page"]
  readonly pageSize: { readonly page: number; readonly pageSize: number }["pageSize"]
}

export type OauthAppListOutput = OAuthAppPage

export type OauthAppGetInput = { readonly idOrSlug: { readonly idOrSlug: string }["idOrSlug"] }

export type OauthAppGetOutput = OAuthAppInfo

export type OauthAppCreateInput = {
  readonly name: {
    readonly name: string
    readonly clientId: string
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["name"]
  readonly clientId: {
    readonly name: string
    readonly clientId: string
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["clientId"]
  readonly clientSecret?: {
    readonly name: string
    readonly clientId: string
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["clientSecret"]
  readonly scopes?: {
    readonly name: string
    readonly clientId: string
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["scopes"]
  readonly discovery?: {
    readonly name: string
    readonly clientId: string
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["discovery"]
  readonly authorizationEndpoint?: {
    readonly name: string
    readonly clientId: string
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["authorizationEndpoint"]
  readonly tokenEndpoint?: {
    readonly name: string
    readonly clientId: string
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["tokenEndpoint"]
  readonly tokenEndpointAuth?: {
    readonly name: string
    readonly clientId: string
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["tokenEndpointAuth"]
  readonly resource?: {
    readonly name: string
    readonly clientId: string
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["resource"]
  readonly authorizeParams?: {
    readonly name: string
    readonly clientId: string
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["authorizeParams"]
}

export type OauthAppCreateOutput = OAuthAppInfo

export type OauthAppUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly name?: {
    readonly name?: string | null
    readonly clientId?: string | null
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["name"]
  readonly clientId?: {
    readonly name?: string | null
    readonly clientId?: string | null
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["clientId"]
  readonly clientSecret?: {
    readonly name?: string | null
    readonly clientId?: string | null
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["clientSecret"]
  readonly scopes?: {
    readonly name?: string | null
    readonly clientId?: string | null
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["scopes"]
  readonly discovery?: {
    readonly name?: string | null
    readonly clientId?: string | null
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["discovery"]
  readonly authorizationEndpoint?: {
    readonly name?: string | null
    readonly clientId?: string | null
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["authorizationEndpoint"]
  readonly tokenEndpoint?: {
    readonly name?: string | null
    readonly clientId?: string | null
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["tokenEndpoint"]
  readonly tokenEndpointAuth?: {
    readonly name?: string | null
    readonly clientId?: string | null
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["tokenEndpointAuth"]
  readonly resource?: {
    readonly name?: string | null
    readonly clientId?: string | null
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["resource"]
  readonly authorizeParams?: {
    readonly name?: string | null
    readonly clientId?: string | null
    readonly clientSecret?: string | null
    readonly scopes?: ReadonlyArray<string> | null
    readonly discovery?: ("live" | "static") | null
    readonly authorizationEndpoint?: string | null
    readonly tokenEndpoint?: string | null
    readonly tokenEndpointAuth?: ("none" | "client_secret_basic" | "client_secret_post") | null
    readonly resource?: string | null
    readonly authorizeParams?: { readonly [x: string]: string } | null
  }["authorizeParams"]
}

export type OauthAppUpdateOutput = OAuthAppInfo

export type OauthAppArchiveInput = { readonly id: { readonly id: string }["id"] }

export type OauthAppArchiveOutput = OAuthAppInfo

export type RenInferenceSignInStartInput = { readonly provider: { readonly provider: string }["provider"] }

export type RenInferenceSignInStartOutput = RenInferenceSignIn

export type RenInferenceSignInCompleteInput = {
  readonly id: { readonly id: string }["id"]
  readonly provider: { readonly provider: string; readonly code: string }["provider"]
  readonly code: { readonly provider: string; readonly code: string }["code"]
}

export type RenInferenceSignInCompleteOutput = void

export type RenInferenceConnectionListOutput = Array<RenInferenceConnection>

export type RenInferenceConnectionRenameInput = {
  readonly id: { readonly id: string }["id"]
  readonly label: { readonly label: string }["label"]
}

export type RenInferenceConnectionRenameOutput = RenInferenceConnection

export type RenInferenceConnectionRemoveInput = { readonly id: { readonly id: string }["id"] }

export type RenInferenceConnectionRemoveOutput = void

export type RenInferenceKeyListOutput = RenInferenceKeyList

export type RenInferenceKeyUsageInput = { readonly period: { readonly period: "7d" | "30d" | "90d" }["period"] }

export type RenInferenceKeyUsageOutput = Array<RenInferenceKeyUsage>

export type RenInferenceKeyCreateInput = {
  readonly name: { readonly name: string; readonly expiresIn: "7d" | "30d" | "1y" | "never" }["name"]
  readonly expiresIn: { readonly name: string; readonly expiresIn: "7d" | "30d" | "1y" | "never" }["expiresIn"]
}

export type RenInferenceKeyCreateOutput = RenInferenceCreatedKey

export type RenInferenceKeyRevokeInput = { readonly id: { readonly id: string }["id"] }

export type RenInferenceKeyRevokeOutput = void

export type RenInferenceKeySecretInput = { readonly id: { readonly id: string }["id"] }

export type RenInferenceKeySecretOutput = RenInferenceKeySecret

export type RenInferenceHarnessPlanInput = {
  readonly harnessId: {
    readonly harnessId: "claude-code" | "opencode" | "codex" | "pi" | "hermes"
    readonly keyEnvVar?: string | undefined
    readonly withOptional?: boolean | undefined
    readonly schemaVersions: ReadonlyArray<number>
    readonly supportedMutationKinds: ReadonlyArray<string>
  }["harnessId"]
  readonly keyEnvVar?: {
    readonly harnessId: "claude-code" | "opencode" | "codex" | "pi" | "hermes"
    readonly keyEnvVar?: string | undefined
    readonly withOptional?: boolean | undefined
    readonly schemaVersions: ReadonlyArray<number>
    readonly supportedMutationKinds: ReadonlyArray<string>
  }["keyEnvVar"]
  readonly withOptional?: {
    readonly harnessId: "claude-code" | "opencode" | "codex" | "pi" | "hermes"
    readonly keyEnvVar?: string | undefined
    readonly withOptional?: boolean | undefined
    readonly schemaVersions: ReadonlyArray<number>
    readonly supportedMutationKinds: ReadonlyArray<string>
  }["withOptional"]
  readonly schemaVersions: {
    readonly harnessId: "claude-code" | "opencode" | "codex" | "pi" | "hermes"
    readonly keyEnvVar?: string | undefined
    readonly withOptional?: boolean | undefined
    readonly schemaVersions: ReadonlyArray<number>
    readonly supportedMutationKinds: ReadonlyArray<string>
  }["schemaVersions"]
  readonly supportedMutationKinds: {
    readonly harnessId: "claude-code" | "opencode" | "codex" | "pi" | "hermes"
    readonly keyEnvVar?: string | undefined
    readonly withOptional?: boolean | undefined
    readonly schemaVersions: ReadonlyArray<number>
    readonly supportedMutationKinds: ReadonlyArray<string>
  }["supportedMutationKinds"]
}

export type RenInferenceHarnessPlanOutput = RenInferenceHarnessPlan

export type ProviderListOutput = ProviderPage

export type ProviderUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly enabled?: {
    readonly enabled?: boolean | undefined
    readonly method?: ("key" | "subscription") | undefined
  }["enabled"]
  readonly method?: {
    readonly enabled?: boolean | undefined
    readonly method?: ("key" | "subscription") | undefined
  }["method"]
}

export type ProviderUpdateOutput = void

export type ProviderKeySaveInput = {
  readonly id: { readonly id: string }["id"]
  readonly fields: { readonly fields: { readonly [x: string]: string } }["fields"]
}

export type ProviderKeySaveOutput = void

export type ProviderKeyRemoveInput = { readonly id: { readonly id: string }["id"] }

export type ProviderKeyRemoveOutput = void

export type ProviderModelsListInput = {
  readonly id: { readonly id: string }["id"]
  readonly method?: { readonly method?: ("key" | "subscription") | undefined }["method"]
}

export type ProviderModelsListOutput = ProviderModelList

export type ProviderChoicesInput = {
  readonly operation: {
    readonly operation:
      | "image_generation"
      | "image_edit"
      | "video_generation"
      | "video_edit"
      | "audio_speech"
      | "audio_transcription"
      | "decisions"
      | "realtime"
  }["operation"]
}

export type ProviderChoicesOutput = ProviderChoices

export type ProviderDefaultsListOutput = ProviderDefaults

export type ProviderDefaultsSetInput = {
  readonly operation: {
    readonly operation:
      | "image_generation"
      | "image_edit"
      | "video_generation"
      | "video_edit"
      | "audio_speech"
      | "audio_transcription"
      | "decisions"
      | "realtime"
  }["operation"]
  readonly model: { readonly model: { readonly providerId: string; readonly modelId: string } | null }["model"]
}

export type ProviderDefaultsSetOutput = void

export type ProviderModelsUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly models: { readonly models: ReadonlyArray<{ readonly id: string; readonly enabled: boolean }> }["models"]
}

export type ProviderModelsUpdateOutput = void

export type LimitsGetInput = { readonly id: { readonly id: string }["id"] }

export type LimitsGetOutput = LimitsInfo

export type BillingGetOutput = BillingSummary

export type BillingPlanListOutput = Array<BillingPlan>

export type BillingInvoiceListInput = {
  readonly page: { readonly page: number; readonly perPage: number }["page"]
  readonly perPage: { readonly page: number; readonly perPage: number }["perPage"]
}

export type BillingInvoiceListOutput = BillingInvoicePage

export type BillingInvoiceUrlInput = { readonly id: { readonly id: string }["id"] }

export type BillingInvoiceUrlOutput = BillingLink

export type BillingSubscribeInput = { readonly plan: { readonly plan: string }["plan"] }

export type BillingSubscribeOutput = BillingCheckout

export type BillingChangePlanInput = { readonly plan: { readonly plan: string }["plan"] }

export type BillingChangePlanOutput = void

export type BillingCancelOutput = void

export type BillingPortalOutput = BillingLink

export type OnboardingGetOutput = OnboardingInfo

export type OnboardingCompleteInput = { readonly step: { readonly step: "github.starred" | "memory.imported" }["step"] }

export type OnboardingCompleteOutput = OnboardingInfo

export type OnboardingDismissInput = {
  readonly checklist: { readonly checklist: "organization" | "personal" }["checklist"]
}

export type OnboardingDismissOutput = OnboardingInfo

export type ChannelInstallListInput = {
  readonly page: { readonly page: number; readonly pageSize: number }["page"]
  readonly pageSize: { readonly page: number; readonly pageSize: number }["pageSize"]
}

export type ChannelInstallListOutput = ChannelInstallPage

export type ChannelInstallUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly defaultSpaceId: { readonly defaultSpaceId: string | null }["defaultSpaceId"]
}

export type ChannelInstallUpdateOutput = ChannelInstallInfo

export type ChannelInstallRemoveInput = { readonly id: { readonly id: string }["id"] }

export type ChannelInstallRemoveOutput = ChannelInstallInfo

export type ChannelMappingListInput = {
  readonly installId?: {
    readonly installId?: string | undefined
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["installId"]
  readonly spaceId?: {
    readonly installId?: string | undefined
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["spaceId"]
  readonly page: {
    readonly installId?: string | undefined
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["page"]
  readonly pageSize: {
    readonly installId?: string | undefined
    readonly spaceId?: string | undefined
    readonly page: number
    readonly pageSize: number
  }["pageSize"]
}

export type ChannelMappingListOutput = ChannelMappingPage

export type ChannelMappingCreateInput = {
  readonly installId: {
    readonly installId: string
    readonly place: string
    readonly spaceId: string
    readonly agentId?: string | undefined
    readonly fallback?: boolean | undefined
    readonly fallbackUserId?: string | undefined
    readonly triggers?: ReadonlyArray<{ readonly id: string; readonly prompt?: string }> | undefined
  }["installId"]
  readonly place: {
    readonly installId: string
    readonly place: string
    readonly spaceId: string
    readonly agentId?: string | undefined
    readonly fallback?: boolean | undefined
    readonly fallbackUserId?: string | undefined
    readonly triggers?: ReadonlyArray<{ readonly id: string; readonly prompt?: string }> | undefined
  }["place"]
  readonly spaceId: {
    readonly installId: string
    readonly place: string
    readonly spaceId: string
    readonly agentId?: string | undefined
    readonly fallback?: boolean | undefined
    readonly fallbackUserId?: string | undefined
    readonly triggers?: ReadonlyArray<{ readonly id: string; readonly prompt?: string }> | undefined
  }["spaceId"]
  readonly agentId?: {
    readonly installId: string
    readonly place: string
    readonly spaceId: string
    readonly agentId?: string | undefined
    readonly fallback?: boolean | undefined
    readonly fallbackUserId?: string | undefined
    readonly triggers?: ReadonlyArray<{ readonly id: string; readonly prompt?: string }> | undefined
  }["agentId"]
  readonly fallback?: {
    readonly installId: string
    readonly place: string
    readonly spaceId: string
    readonly agentId?: string | undefined
    readonly fallback?: boolean | undefined
    readonly fallbackUserId?: string | undefined
    readonly triggers?: ReadonlyArray<{ readonly id: string; readonly prompt?: string }> | undefined
  }["fallback"]
  readonly fallbackUserId?: {
    readonly installId: string
    readonly place: string
    readonly spaceId: string
    readonly agentId?: string | undefined
    readonly fallback?: boolean | undefined
    readonly fallbackUserId?: string | undefined
    readonly triggers?: ReadonlyArray<{ readonly id: string; readonly prompt?: string }> | undefined
  }["fallbackUserId"]
  readonly triggers?: {
    readonly installId: string
    readonly place: string
    readonly spaceId: string
    readonly agentId?: string | undefined
    readonly fallback?: boolean | undefined
    readonly fallbackUserId?: string | undefined
    readonly triggers?: ReadonlyArray<{ readonly id: string; readonly prompt?: string }> | undefined
  }["triggers"]
}

export type ChannelMappingCreateOutput = ChannelMappingInfo

export type ChannelMappingRemoveInput = { readonly id: { readonly id: string }["id"] }

export type ChannelMappingRemoveOutput = ChannelMappingInfo

export type ChannelConnectChannelProviderListOutput = ChannelInstallProviderInfos

export type ChannelConnectChannelInstallStartInput = {
  readonly provider: {
    readonly provider: "slack" | "linear" | "github"
    readonly existing?: boolean | undefined
    readonly workspace?: string | undefined
  }["provider"]
  readonly existing?: {
    readonly provider: "slack" | "linear" | "github"
    readonly existing?: boolean | undefined
    readonly workspace?: string | undefined
  }["existing"]
  readonly workspace?: {
    readonly provider: "slack" | "linear" | "github"
    readonly existing?: boolean | undefined
    readonly workspace?: string | undefined
  }["workspace"]
}

export type ChannelConnectChannelInstallStartOutput = WriteResultRedirect

export type ChannelConnectChannelInstallRequestConnectInput = {
  readonly provider: {
    readonly provider: "slack" | "linear" | "github"
    readonly agentId?: string | undefined
    readonly triggers?: ReadonlyArray<{ readonly id: string; readonly prompt?: string }> | undefined
  }["provider"]
  readonly agentId?: {
    readonly provider: "slack" | "linear" | "github"
    readonly agentId?: string | undefined
    readonly triggers?: ReadonlyArray<{ readonly id: string; readonly prompt?: string }> | undefined
  }["agentId"]
  readonly triggers?: {
    readonly provider: "slack" | "linear" | "github"
    readonly agentId?: string | undefined
    readonly triggers?: ReadonlyArray<{ readonly id: string; readonly prompt?: string }> | undefined
  }["triggers"]
}

export type ChannelConnectChannelInstallRequestConnectOutput = ChannelInstallConnectRequest

export type ChannelConnectChannelPlaceListInput = {
  readonly installId: { readonly installId: string; readonly page: number; readonly pageSize: number }["installId"]
  readonly page: { readonly installId: string; readonly page: number; readonly pageSize: number }["page"]
  readonly pageSize: { readonly installId: string; readonly page: number; readonly pageSize: number }["pageSize"]
}

export type ChannelConnectChannelPlaceListOutput = ChannelPlacePage

export type GithubAccountGetOutput = GitHubAccountStatus

export type GithubAccountUnlinkOutput = void

export type GithubMemberListInput = {
  readonly page: { readonly page: number; readonly pageSize: number }["page"]
  readonly pageSize: { readonly page: number; readonly pageSize: number }["pageSize"]
}

export type GithubMemberListOutput = GitHubAccountMemberPage

export type RepositoryListOutput = Array<GitHostListing>

export type SignInSignInProviderListOutput = AuthSignInProviders

export type InfraPullInput = {
  readonly spec?: {
    readonly spec?: {
      readonly org: {
        readonly settings: {
          readonly instructions?: string
          readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
          readonly defaultModels?: {
            readonly image_generation?: { readonly providerId: string; readonly modelId: string }
            readonly image_edit?: { readonly providerId: string; readonly modelId: string }
            readonly video_generation?: { readonly providerId: string; readonly modelId: string }
            readonly video_edit?: { readonly providerId: string; readonly modelId: string }
            readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
            readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
            readonly decisions?: { readonly providerId: string; readonly modelId: string }
            readonly realtime?: { readonly providerId: string; readonly modelId: string }
          }
          readonly steps?: number
          readonly timezone?: string
          readonly permissions?: ReadonlyArray<{
            readonly action: string
            readonly resource: string
            readonly effect: "ask" | "deny"
          }>
          readonly references?: ReadonlyArray<{
            readonly alias: string
            readonly repository: string
            readonly branch?: string
            readonly description: string
          }>
        }
      }
      readonly memory?: { readonly [x: string]: string }
      readonly machines?: {
        readonly [x: string]: {
          readonly description?: string
          readonly provider: string
          readonly config: JsonValue
          readonly networking?:
            | { readonly type: "unrestricted" }
            | {
                readonly type: "limited"
                readonly allowPackageManagers: boolean
                readonly allowMcpServers: boolean
                readonly allowedHosts: ReadonlyArray<string>
              }
          readonly chatsPerMachine?: number
          readonly sessionsPerEnvironment?: never
        }
      }
      readonly spaces: {
        readonly [x: string]: {
          readonly name: string
          readonly description?: string
          readonly brainScope?: "session" | "space"
          readonly brain?: { readonly provider?: string; readonly machine?: string; readonly environment?: never }
          readonly hand?:
            | { readonly placement: "colocated" }
            | { readonly placement: "remote"; readonly machine: string; readonly environment?: never }
            | { readonly placement: "standard" }
            | { readonly placement: "none" }
          readonly renamedFrom?: ReadonlyArray<string>
          readonly settings?: {
            readonly instructions?: string
            readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
            readonly defaultModels?: {
              readonly image_generation?: { readonly providerId: string; readonly modelId: string }
              readonly image_edit?: { readonly providerId: string; readonly modelId: string }
              readonly video_generation?: { readonly providerId: string; readonly modelId: string }
              readonly video_edit?: { readonly providerId: string; readonly modelId: string }
              readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
              readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
              readonly decisions?: { readonly providerId: string; readonly modelId: string }
              readonly realtime?: { readonly providerId: string; readonly modelId: string }
            }
            readonly steps?: number
            readonly timezone?: string
            readonly permissions?: ReadonlyArray<{
              readonly action: string
              readonly resource: string
              readonly effect: "ask" | "deny"
            }>
            readonly references?: ReadonlyArray<{
              readonly alias: string
              readonly repository: string
              readonly branch?: string
              readonly description: string
            }>
          }
          readonly agents?: {
            readonly [x: string]: {
              readonly description?: string
              readonly isSubagent?: boolean
              readonly settings?: {
                readonly instructions?: string
                readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
                readonly defaultModels?: {
                  readonly image_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly image_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly video_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly video_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
                  readonly decisions?: { readonly providerId: string; readonly modelId: string }
                  readonly realtime?: { readonly providerId: string; readonly modelId: string }
                }
                readonly steps?: number
                readonly timezone?: string
                readonly permissions?: ReadonlyArray<{
                  readonly action: string
                  readonly resource: string
                  readonly effect: "ask" | "deny"
                }>
                readonly references?: ReadonlyArray<{
                  readonly alias: string
                  readonly repository: string
                  readonly branch?: string
                  readonly description: string
                }>
              }
              readonly renamedFrom?: ReadonlyArray<string>
            }
          }
          readonly apps?: {
            readonly [x: string]: {
              readonly name: string
              readonly description: string
              readonly icon?: string
              readonly requiredCredentials?: ReadonlyArray<
                | {
                    readonly kind: "env"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "secret"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "oauth_app"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "text"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly placeholder?: string
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
                | {
                    readonly kind: "select"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly options: readonly [
                      { readonly label: string; readonly value: string; readonly hint?: string },
                      ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                    ]
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
              >
              readonly environment?: {
                readonly packages?: {
                  readonly apt?: ReadonlyArray<string>
                  readonly npm?: ReadonlyArray<string>
                  readonly pip?: ReadonlyArray<string>
                  readonly go?: ReadonlyArray<string>
                }
                readonly buildCommands?: ReadonlyArray<string>
              }
              readonly skills?: {
                readonly [x: string]:
                  | {
                      readonly type: "content"
                      readonly description: string
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly instructions: string
                      readonly files?: { readonly [x: string]: string }
                    }
                  | {
                      readonly type: "upstream"
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
                    }
              }
              readonly mcps?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly transport:
                    | { readonly type: "remote"; readonly url: string }
                    | {
                        readonly type: "local"
                        readonly command: readonly [string, ...Array<string>]
                        readonly cwd?: string
                        readonly env?: { readonly [x: string]: string }
                      }
                    | { readonly type: "provider"; readonly provider: string; readonly integration: string }
                    | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
                  readonly auth:
                    | { readonly type: "none" }
                    | {
                        readonly type: "oauth"
                        readonly authorizationEndpoint?: string
                        readonly tokenEndpoint?: string
                        readonly scopes?: ReadonlyArray<string>
                        readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
                        readonly client?: {
                          readonly clientId: string
                          readonly resource?: string
                          readonly redirectUri?: string
                        }
                      }
                    | { readonly type: "bearer"; readonly credential: string | string }
                    | { readonly type: "header"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "query"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
                  readonly timeouts?: {
                    readonly startup?: number
                    readonly catalog?: number
                    readonly execution?: number
                  }
                  readonly requiredCredentials?: ReadonlyArray<
                    | {
                        readonly kind: "env"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "secret"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "oauth_app"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "text"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly placeholder?: string
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                    | {
                        readonly kind: "select"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly options: readonly [
                          { readonly label: string; readonly value: string; readonly hint?: string },
                          ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                        ]
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                  >
                }
              }
              readonly dependsOn?: ReadonlyArray<string>
              readonly webhooks?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly secret: "ren" | "provider"
                  readonly setup: string
                }
              }
            }
          }
          readonly schedules?: {
            readonly [x: string]: {
              readonly name?: string
              readonly agent?: string
              readonly cron: string
              readonly timeZone: string
              readonly message: string
              readonly until?: string
              readonly enabled?: boolean
            }
          }
          readonly webhooks?: {
            readonly [x: string]:
              | {
                  readonly app: string
                  readonly preset: string
                  readonly agent?: string
                  readonly mode?: "listening" | "live"
                }
              | {
                  readonly name?: string
                  readonly agent?: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly mode?: "listening" | "live"
                }
          }
          readonly channels?: {
            readonly [x: string]:
              | {
                  readonly kind: "slack"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
              | {
                  readonly kind: "github"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
          }
          readonly memory?: { readonly [x: string]: string }
          readonly factory?: {
            readonly maxHandoffs?: number
            readonly agents: ReadonlyArray<{
              readonly agent: string
              readonly maxRuns?: number
              readonly finish?: true
              readonly to?: ReadonlyArray<{
                readonly agent: string
                readonly max?: number
                readonly else?: string
                readonly start?: "new" | "continue"
              }>
            }>
          }
          readonly uses?: { readonly apps?: ReadonlyArray<string>; readonly agents?: ReadonlyArray<string> }
        }
      }
    } | null
    readonly bindings?: {
      readonly organization: string
      readonly profiles?: {
        readonly [x: string]: { readonly [x: string]: { readonly name: string; readonly allSpaces?: boolean } }
      }
      readonly spaces?: {
        readonly [x: string]: {
          readonly channels?: {
            readonly [x: string]:
              | { readonly kind: "slack"; readonly channelId: string }
              | { readonly kind: "github"; readonly repository: string }
          }
          readonly profiles?: { readonly [x: string]: ReadonlyArray<string> }
          readonly hand?: { readonly device: string; readonly owner: string }
        }
      }
    } | null
    readonly lock?: { readonly organization: string; readonly resources: { readonly [x: string]: string } } | null
  }["spec"]
  readonly bindings?: {
    readonly spec?: {
      readonly org: {
        readonly settings: {
          readonly instructions?: string
          readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
          readonly defaultModels?: {
            readonly image_generation?: { readonly providerId: string; readonly modelId: string }
            readonly image_edit?: { readonly providerId: string; readonly modelId: string }
            readonly video_generation?: { readonly providerId: string; readonly modelId: string }
            readonly video_edit?: { readonly providerId: string; readonly modelId: string }
            readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
            readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
            readonly decisions?: { readonly providerId: string; readonly modelId: string }
            readonly realtime?: { readonly providerId: string; readonly modelId: string }
          }
          readonly steps?: number
          readonly timezone?: string
          readonly permissions?: ReadonlyArray<{
            readonly action: string
            readonly resource: string
            readonly effect: "ask" | "deny"
          }>
          readonly references?: ReadonlyArray<{
            readonly alias: string
            readonly repository: string
            readonly branch?: string
            readonly description: string
          }>
        }
      }
      readonly memory?: { readonly [x: string]: string }
      readonly machines?: {
        readonly [x: string]: {
          readonly description?: string
          readonly provider: string
          readonly config: JsonValue
          readonly networking?:
            | { readonly type: "unrestricted" }
            | {
                readonly type: "limited"
                readonly allowPackageManagers: boolean
                readonly allowMcpServers: boolean
                readonly allowedHosts: ReadonlyArray<string>
              }
          readonly chatsPerMachine?: number
          readonly sessionsPerEnvironment?: never
        }
      }
      readonly spaces: {
        readonly [x: string]: {
          readonly name: string
          readonly description?: string
          readonly brainScope?: "session" | "space"
          readonly brain?: { readonly provider?: string; readonly machine?: string; readonly environment?: never }
          readonly hand?:
            | { readonly placement: "colocated" }
            | { readonly placement: "remote"; readonly machine: string; readonly environment?: never }
            | { readonly placement: "standard" }
            | { readonly placement: "none" }
          readonly renamedFrom?: ReadonlyArray<string>
          readonly settings?: {
            readonly instructions?: string
            readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
            readonly defaultModels?: {
              readonly image_generation?: { readonly providerId: string; readonly modelId: string }
              readonly image_edit?: { readonly providerId: string; readonly modelId: string }
              readonly video_generation?: { readonly providerId: string; readonly modelId: string }
              readonly video_edit?: { readonly providerId: string; readonly modelId: string }
              readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
              readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
              readonly decisions?: { readonly providerId: string; readonly modelId: string }
              readonly realtime?: { readonly providerId: string; readonly modelId: string }
            }
            readonly steps?: number
            readonly timezone?: string
            readonly permissions?: ReadonlyArray<{
              readonly action: string
              readonly resource: string
              readonly effect: "ask" | "deny"
            }>
            readonly references?: ReadonlyArray<{
              readonly alias: string
              readonly repository: string
              readonly branch?: string
              readonly description: string
            }>
          }
          readonly agents?: {
            readonly [x: string]: {
              readonly description?: string
              readonly isSubagent?: boolean
              readonly settings?: {
                readonly instructions?: string
                readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
                readonly defaultModels?: {
                  readonly image_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly image_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly video_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly video_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
                  readonly decisions?: { readonly providerId: string; readonly modelId: string }
                  readonly realtime?: { readonly providerId: string; readonly modelId: string }
                }
                readonly steps?: number
                readonly timezone?: string
                readonly permissions?: ReadonlyArray<{
                  readonly action: string
                  readonly resource: string
                  readonly effect: "ask" | "deny"
                }>
                readonly references?: ReadonlyArray<{
                  readonly alias: string
                  readonly repository: string
                  readonly branch?: string
                  readonly description: string
                }>
              }
              readonly renamedFrom?: ReadonlyArray<string>
            }
          }
          readonly apps?: {
            readonly [x: string]: {
              readonly name: string
              readonly description: string
              readonly icon?: string
              readonly requiredCredentials?: ReadonlyArray<
                | {
                    readonly kind: "env"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "secret"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "oauth_app"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "text"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly placeholder?: string
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
                | {
                    readonly kind: "select"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly options: readonly [
                      { readonly label: string; readonly value: string; readonly hint?: string },
                      ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                    ]
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
              >
              readonly environment?: {
                readonly packages?: {
                  readonly apt?: ReadonlyArray<string>
                  readonly npm?: ReadonlyArray<string>
                  readonly pip?: ReadonlyArray<string>
                  readonly go?: ReadonlyArray<string>
                }
                readonly buildCommands?: ReadonlyArray<string>
              }
              readonly skills?: {
                readonly [x: string]:
                  | {
                      readonly type: "content"
                      readonly description: string
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly instructions: string
                      readonly files?: { readonly [x: string]: string }
                    }
                  | {
                      readonly type: "upstream"
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
                    }
              }
              readonly mcps?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly transport:
                    | { readonly type: "remote"; readonly url: string }
                    | {
                        readonly type: "local"
                        readonly command: readonly [string, ...Array<string>]
                        readonly cwd?: string
                        readonly env?: { readonly [x: string]: string }
                      }
                    | { readonly type: "provider"; readonly provider: string; readonly integration: string }
                    | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
                  readonly auth:
                    | { readonly type: "none" }
                    | {
                        readonly type: "oauth"
                        readonly authorizationEndpoint?: string
                        readonly tokenEndpoint?: string
                        readonly scopes?: ReadonlyArray<string>
                        readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
                        readonly client?: {
                          readonly clientId: string
                          readonly resource?: string
                          readonly redirectUri?: string
                        }
                      }
                    | { readonly type: "bearer"; readonly credential: string | string }
                    | { readonly type: "header"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "query"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
                  readonly timeouts?: {
                    readonly startup?: number
                    readonly catalog?: number
                    readonly execution?: number
                  }
                  readonly requiredCredentials?: ReadonlyArray<
                    | {
                        readonly kind: "env"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "secret"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "oauth_app"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "text"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly placeholder?: string
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                    | {
                        readonly kind: "select"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly options: readonly [
                          { readonly label: string; readonly value: string; readonly hint?: string },
                          ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                        ]
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                  >
                }
              }
              readonly dependsOn?: ReadonlyArray<string>
              readonly webhooks?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly secret: "ren" | "provider"
                  readonly setup: string
                }
              }
            }
          }
          readonly schedules?: {
            readonly [x: string]: {
              readonly name?: string
              readonly agent?: string
              readonly cron: string
              readonly timeZone: string
              readonly message: string
              readonly until?: string
              readonly enabled?: boolean
            }
          }
          readonly webhooks?: {
            readonly [x: string]:
              | {
                  readonly app: string
                  readonly preset: string
                  readonly agent?: string
                  readonly mode?: "listening" | "live"
                }
              | {
                  readonly name?: string
                  readonly agent?: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly mode?: "listening" | "live"
                }
          }
          readonly channels?: {
            readonly [x: string]:
              | {
                  readonly kind: "slack"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
              | {
                  readonly kind: "github"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
          }
          readonly memory?: { readonly [x: string]: string }
          readonly factory?: {
            readonly maxHandoffs?: number
            readonly agents: ReadonlyArray<{
              readonly agent: string
              readonly maxRuns?: number
              readonly finish?: true
              readonly to?: ReadonlyArray<{
                readonly agent: string
                readonly max?: number
                readonly else?: string
                readonly start?: "new" | "continue"
              }>
            }>
          }
          readonly uses?: { readonly apps?: ReadonlyArray<string>; readonly agents?: ReadonlyArray<string> }
        }
      }
    } | null
    readonly bindings?: {
      readonly organization: string
      readonly profiles?: {
        readonly [x: string]: { readonly [x: string]: { readonly name: string; readonly allSpaces?: boolean } }
      }
      readonly spaces?: {
        readonly [x: string]: {
          readonly channels?: {
            readonly [x: string]:
              | { readonly kind: "slack"; readonly channelId: string }
              | { readonly kind: "github"; readonly repository: string }
          }
          readonly profiles?: { readonly [x: string]: ReadonlyArray<string> }
          readonly hand?: { readonly device: string; readonly owner: string }
        }
      }
    } | null
    readonly lock?: { readonly organization: string; readonly resources: { readonly [x: string]: string } } | null
  }["bindings"]
  readonly lock?: {
    readonly spec?: {
      readonly org: {
        readonly settings: {
          readonly instructions?: string
          readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
          readonly defaultModels?: {
            readonly image_generation?: { readonly providerId: string; readonly modelId: string }
            readonly image_edit?: { readonly providerId: string; readonly modelId: string }
            readonly video_generation?: { readonly providerId: string; readonly modelId: string }
            readonly video_edit?: { readonly providerId: string; readonly modelId: string }
            readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
            readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
            readonly decisions?: { readonly providerId: string; readonly modelId: string }
            readonly realtime?: { readonly providerId: string; readonly modelId: string }
          }
          readonly steps?: number
          readonly timezone?: string
          readonly permissions?: ReadonlyArray<{
            readonly action: string
            readonly resource: string
            readonly effect: "ask" | "deny"
          }>
          readonly references?: ReadonlyArray<{
            readonly alias: string
            readonly repository: string
            readonly branch?: string
            readonly description: string
          }>
        }
      }
      readonly memory?: { readonly [x: string]: string }
      readonly machines?: {
        readonly [x: string]: {
          readonly description?: string
          readonly provider: string
          readonly config: JsonValue
          readonly networking?:
            | { readonly type: "unrestricted" }
            | {
                readonly type: "limited"
                readonly allowPackageManagers: boolean
                readonly allowMcpServers: boolean
                readonly allowedHosts: ReadonlyArray<string>
              }
          readonly chatsPerMachine?: number
          readonly sessionsPerEnvironment?: never
        }
      }
      readonly spaces: {
        readonly [x: string]: {
          readonly name: string
          readonly description?: string
          readonly brainScope?: "session" | "space"
          readonly brain?: { readonly provider?: string; readonly machine?: string; readonly environment?: never }
          readonly hand?:
            | { readonly placement: "colocated" }
            | { readonly placement: "remote"; readonly machine: string; readonly environment?: never }
            | { readonly placement: "standard" }
            | { readonly placement: "none" }
          readonly renamedFrom?: ReadonlyArray<string>
          readonly settings?: {
            readonly instructions?: string
            readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
            readonly defaultModels?: {
              readonly image_generation?: { readonly providerId: string; readonly modelId: string }
              readonly image_edit?: { readonly providerId: string; readonly modelId: string }
              readonly video_generation?: { readonly providerId: string; readonly modelId: string }
              readonly video_edit?: { readonly providerId: string; readonly modelId: string }
              readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
              readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
              readonly decisions?: { readonly providerId: string; readonly modelId: string }
              readonly realtime?: { readonly providerId: string; readonly modelId: string }
            }
            readonly steps?: number
            readonly timezone?: string
            readonly permissions?: ReadonlyArray<{
              readonly action: string
              readonly resource: string
              readonly effect: "ask" | "deny"
            }>
            readonly references?: ReadonlyArray<{
              readonly alias: string
              readonly repository: string
              readonly branch?: string
              readonly description: string
            }>
          }
          readonly agents?: {
            readonly [x: string]: {
              readonly description?: string
              readonly isSubagent?: boolean
              readonly settings?: {
                readonly instructions?: string
                readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
                readonly defaultModels?: {
                  readonly image_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly image_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly video_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly video_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
                  readonly decisions?: { readonly providerId: string; readonly modelId: string }
                  readonly realtime?: { readonly providerId: string; readonly modelId: string }
                }
                readonly steps?: number
                readonly timezone?: string
                readonly permissions?: ReadonlyArray<{
                  readonly action: string
                  readonly resource: string
                  readonly effect: "ask" | "deny"
                }>
                readonly references?: ReadonlyArray<{
                  readonly alias: string
                  readonly repository: string
                  readonly branch?: string
                  readonly description: string
                }>
              }
              readonly renamedFrom?: ReadonlyArray<string>
            }
          }
          readonly apps?: {
            readonly [x: string]: {
              readonly name: string
              readonly description: string
              readonly icon?: string
              readonly requiredCredentials?: ReadonlyArray<
                | {
                    readonly kind: "env"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "secret"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "oauth_app"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "text"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly placeholder?: string
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
                | {
                    readonly kind: "select"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly options: readonly [
                      { readonly label: string; readonly value: string; readonly hint?: string },
                      ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                    ]
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
              >
              readonly environment?: {
                readonly packages?: {
                  readonly apt?: ReadonlyArray<string>
                  readonly npm?: ReadonlyArray<string>
                  readonly pip?: ReadonlyArray<string>
                  readonly go?: ReadonlyArray<string>
                }
                readonly buildCommands?: ReadonlyArray<string>
              }
              readonly skills?: {
                readonly [x: string]:
                  | {
                      readonly type: "content"
                      readonly description: string
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly instructions: string
                      readonly files?: { readonly [x: string]: string }
                    }
                  | {
                      readonly type: "upstream"
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
                    }
              }
              readonly mcps?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly transport:
                    | { readonly type: "remote"; readonly url: string }
                    | {
                        readonly type: "local"
                        readonly command: readonly [string, ...Array<string>]
                        readonly cwd?: string
                        readonly env?: { readonly [x: string]: string }
                      }
                    | { readonly type: "provider"; readonly provider: string; readonly integration: string }
                    | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
                  readonly auth:
                    | { readonly type: "none" }
                    | {
                        readonly type: "oauth"
                        readonly authorizationEndpoint?: string
                        readonly tokenEndpoint?: string
                        readonly scopes?: ReadonlyArray<string>
                        readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
                        readonly client?: {
                          readonly clientId: string
                          readonly resource?: string
                          readonly redirectUri?: string
                        }
                      }
                    | { readonly type: "bearer"; readonly credential: string | string }
                    | { readonly type: "header"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "query"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
                  readonly timeouts?: {
                    readonly startup?: number
                    readonly catalog?: number
                    readonly execution?: number
                  }
                  readonly requiredCredentials?: ReadonlyArray<
                    | {
                        readonly kind: "env"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "secret"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "oauth_app"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "text"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly placeholder?: string
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                    | {
                        readonly kind: "select"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly options: readonly [
                          { readonly label: string; readonly value: string; readonly hint?: string },
                          ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                        ]
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                  >
                }
              }
              readonly dependsOn?: ReadonlyArray<string>
              readonly webhooks?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly secret: "ren" | "provider"
                  readonly setup: string
                }
              }
            }
          }
          readonly schedules?: {
            readonly [x: string]: {
              readonly name?: string
              readonly agent?: string
              readonly cron: string
              readonly timeZone: string
              readonly message: string
              readonly until?: string
              readonly enabled?: boolean
            }
          }
          readonly webhooks?: {
            readonly [x: string]:
              | {
                  readonly app: string
                  readonly preset: string
                  readonly agent?: string
                  readonly mode?: "listening" | "live"
                }
              | {
                  readonly name?: string
                  readonly agent?: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly mode?: "listening" | "live"
                }
          }
          readonly channels?: {
            readonly [x: string]:
              | {
                  readonly kind: "slack"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
              | {
                  readonly kind: "github"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
          }
          readonly memory?: { readonly [x: string]: string }
          readonly factory?: {
            readonly maxHandoffs?: number
            readonly agents: ReadonlyArray<{
              readonly agent: string
              readonly maxRuns?: number
              readonly finish?: true
              readonly to?: ReadonlyArray<{
                readonly agent: string
                readonly max?: number
                readonly else?: string
                readonly start?: "new" | "continue"
              }>
            }>
          }
          readonly uses?: { readonly apps?: ReadonlyArray<string>; readonly agents?: ReadonlyArray<string> }
        }
      }
    } | null
    readonly bindings?: {
      readonly organization: string
      readonly profiles?: {
        readonly [x: string]: { readonly [x: string]: { readonly name: string; readonly allSpaces?: boolean } }
      }
      readonly spaces?: {
        readonly [x: string]: {
          readonly channels?: {
            readonly [x: string]:
              | { readonly kind: "slack"; readonly channelId: string }
              | { readonly kind: "github"; readonly repository: string }
          }
          readonly profiles?: { readonly [x: string]: ReadonlyArray<string> }
          readonly hand?: { readonly device: string; readonly owner: string }
        }
      }
    } | null
    readonly lock?: { readonly organization: string; readonly resources: { readonly [x: string]: string } } | null
  }["lock"]
}

export type InfraPullOutput = InfraPulled

export type InfraPlanInput = {
  readonly spec: {
    readonly spec: {
      readonly org: {
        readonly settings: {
          readonly instructions?: string
          readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
          readonly defaultModels?: {
            readonly image_generation?: { readonly providerId: string; readonly modelId: string }
            readonly image_edit?: { readonly providerId: string; readonly modelId: string }
            readonly video_generation?: { readonly providerId: string; readonly modelId: string }
            readonly video_edit?: { readonly providerId: string; readonly modelId: string }
            readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
            readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
            readonly decisions?: { readonly providerId: string; readonly modelId: string }
            readonly realtime?: { readonly providerId: string; readonly modelId: string }
          }
          readonly steps?: number
          readonly timezone?: string
          readonly permissions?: ReadonlyArray<{
            readonly action: string
            readonly resource: string
            readonly effect: "ask" | "deny"
          }>
          readonly references?: ReadonlyArray<{
            readonly alias: string
            readonly repository: string
            readonly branch?: string
            readonly description: string
          }>
        }
      }
      readonly memory?: { readonly [x: string]: string }
      readonly machines?: {
        readonly [x: string]: {
          readonly description?: string
          readonly provider: string
          readonly config: JsonValue
          readonly networking?:
            | { readonly type: "unrestricted" }
            | {
                readonly type: "limited"
                readonly allowPackageManagers: boolean
                readonly allowMcpServers: boolean
                readonly allowedHosts: ReadonlyArray<string>
              }
          readonly chatsPerMachine?: number
          readonly sessionsPerEnvironment?: never
        }
      }
      readonly spaces: {
        readonly [x: string]: {
          readonly name: string
          readonly description?: string
          readonly brainScope?: "session" | "space"
          readonly brain?: { readonly provider?: string; readonly machine?: string; readonly environment?: never }
          readonly hand?:
            | { readonly placement: "colocated" }
            | { readonly placement: "remote"; readonly machine: string; readonly environment?: never }
            | { readonly placement: "standard" }
            | { readonly placement: "none" }
          readonly renamedFrom?: ReadonlyArray<string>
          readonly settings?: {
            readonly instructions?: string
            readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
            readonly defaultModels?: {
              readonly image_generation?: { readonly providerId: string; readonly modelId: string }
              readonly image_edit?: { readonly providerId: string; readonly modelId: string }
              readonly video_generation?: { readonly providerId: string; readonly modelId: string }
              readonly video_edit?: { readonly providerId: string; readonly modelId: string }
              readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
              readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
              readonly decisions?: { readonly providerId: string; readonly modelId: string }
              readonly realtime?: { readonly providerId: string; readonly modelId: string }
            }
            readonly steps?: number
            readonly timezone?: string
            readonly permissions?: ReadonlyArray<{
              readonly action: string
              readonly resource: string
              readonly effect: "ask" | "deny"
            }>
            readonly references?: ReadonlyArray<{
              readonly alias: string
              readonly repository: string
              readonly branch?: string
              readonly description: string
            }>
          }
          readonly agents?: {
            readonly [x: string]: {
              readonly description?: string
              readonly isSubagent?: boolean
              readonly settings?: {
                readonly instructions?: string
                readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
                readonly defaultModels?: {
                  readonly image_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly image_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly video_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly video_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
                  readonly decisions?: { readonly providerId: string; readonly modelId: string }
                  readonly realtime?: { readonly providerId: string; readonly modelId: string }
                }
                readonly steps?: number
                readonly timezone?: string
                readonly permissions?: ReadonlyArray<{
                  readonly action: string
                  readonly resource: string
                  readonly effect: "ask" | "deny"
                }>
                readonly references?: ReadonlyArray<{
                  readonly alias: string
                  readonly repository: string
                  readonly branch?: string
                  readonly description: string
                }>
              }
              readonly renamedFrom?: ReadonlyArray<string>
            }
          }
          readonly apps?: {
            readonly [x: string]: {
              readonly name: string
              readonly description: string
              readonly icon?: string
              readonly requiredCredentials?: ReadonlyArray<
                | {
                    readonly kind: "env"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "secret"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "oauth_app"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "text"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly placeholder?: string
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
                | {
                    readonly kind: "select"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly options: readonly [
                      { readonly label: string; readonly value: string; readonly hint?: string },
                      ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                    ]
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
              >
              readonly environment?: {
                readonly packages?: {
                  readonly apt?: ReadonlyArray<string>
                  readonly npm?: ReadonlyArray<string>
                  readonly pip?: ReadonlyArray<string>
                  readonly go?: ReadonlyArray<string>
                }
                readonly buildCommands?: ReadonlyArray<string>
              }
              readonly skills?: {
                readonly [x: string]:
                  | {
                      readonly type: "content"
                      readonly description: string
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly instructions: string
                      readonly files?: { readonly [x: string]: string }
                    }
                  | {
                      readonly type: "upstream"
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
                    }
              }
              readonly mcps?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly transport:
                    | { readonly type: "remote"; readonly url: string }
                    | {
                        readonly type: "local"
                        readonly command: readonly [string, ...Array<string>]
                        readonly cwd?: string
                        readonly env?: { readonly [x: string]: string }
                      }
                    | { readonly type: "provider"; readonly provider: string; readonly integration: string }
                    | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
                  readonly auth:
                    | { readonly type: "none" }
                    | {
                        readonly type: "oauth"
                        readonly authorizationEndpoint?: string
                        readonly tokenEndpoint?: string
                        readonly scopes?: ReadonlyArray<string>
                        readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
                        readonly client?: {
                          readonly clientId: string
                          readonly resource?: string
                          readonly redirectUri?: string
                        }
                      }
                    | { readonly type: "bearer"; readonly credential: string | string }
                    | { readonly type: "header"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "query"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
                  readonly timeouts?: {
                    readonly startup?: number
                    readonly catalog?: number
                    readonly execution?: number
                  }
                  readonly requiredCredentials?: ReadonlyArray<
                    | {
                        readonly kind: "env"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "secret"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "oauth_app"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "text"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly placeholder?: string
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                    | {
                        readonly kind: "select"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly options: readonly [
                          { readonly label: string; readonly value: string; readonly hint?: string },
                          ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                        ]
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                  >
                }
              }
              readonly dependsOn?: ReadonlyArray<string>
              readonly webhooks?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly secret: "ren" | "provider"
                  readonly setup: string
                }
              }
            }
          }
          readonly schedules?: {
            readonly [x: string]: {
              readonly name?: string
              readonly agent?: string
              readonly cron: string
              readonly timeZone: string
              readonly message: string
              readonly until?: string
              readonly enabled?: boolean
            }
          }
          readonly webhooks?: {
            readonly [x: string]:
              | {
                  readonly app: string
                  readonly preset: string
                  readonly agent?: string
                  readonly mode?: "listening" | "live"
                }
              | {
                  readonly name?: string
                  readonly agent?: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly mode?: "listening" | "live"
                }
          }
          readonly channels?: {
            readonly [x: string]:
              | {
                  readonly kind: "slack"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
              | {
                  readonly kind: "github"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
          }
          readonly memory?: { readonly [x: string]: string }
          readonly factory?: {
            readonly maxHandoffs?: number
            readonly agents: ReadonlyArray<{
              readonly agent: string
              readonly maxRuns?: number
              readonly finish?: true
              readonly to?: ReadonlyArray<{
                readonly agent: string
                readonly max?: number
                readonly else?: string
                readonly start?: "new" | "continue"
              }>
            }>
          }
          readonly uses?: { readonly apps?: ReadonlyArray<string>; readonly agents?: ReadonlyArray<string> }
        }
      }
    }
    readonly bindings: {
      readonly organization: string
      readonly profiles?: {
        readonly [x: string]: { readonly [x: string]: { readonly name: string; readonly allSpaces?: boolean } }
      }
      readonly spaces?: {
        readonly [x: string]: {
          readonly channels?: {
            readonly [x: string]:
              | { readonly kind: "slack"; readonly channelId: string }
              | { readonly kind: "github"; readonly repository: string }
          }
          readonly profiles?: { readonly [x: string]: ReadonlyArray<string> }
          readonly hand?: { readonly device: string; readonly owner: string }
        }
      }
    }
    readonly lock?: { readonly organization: string; readonly resources: { readonly [x: string]: string } } | null
  }["spec"]
  readonly bindings: {
    readonly spec: {
      readonly org: {
        readonly settings: {
          readonly instructions?: string
          readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
          readonly defaultModels?: {
            readonly image_generation?: { readonly providerId: string; readonly modelId: string }
            readonly image_edit?: { readonly providerId: string; readonly modelId: string }
            readonly video_generation?: { readonly providerId: string; readonly modelId: string }
            readonly video_edit?: { readonly providerId: string; readonly modelId: string }
            readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
            readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
            readonly decisions?: { readonly providerId: string; readonly modelId: string }
            readonly realtime?: { readonly providerId: string; readonly modelId: string }
          }
          readonly steps?: number
          readonly timezone?: string
          readonly permissions?: ReadonlyArray<{
            readonly action: string
            readonly resource: string
            readonly effect: "ask" | "deny"
          }>
          readonly references?: ReadonlyArray<{
            readonly alias: string
            readonly repository: string
            readonly branch?: string
            readonly description: string
          }>
        }
      }
      readonly memory?: { readonly [x: string]: string }
      readonly machines?: {
        readonly [x: string]: {
          readonly description?: string
          readonly provider: string
          readonly config: JsonValue
          readonly networking?:
            | { readonly type: "unrestricted" }
            | {
                readonly type: "limited"
                readonly allowPackageManagers: boolean
                readonly allowMcpServers: boolean
                readonly allowedHosts: ReadonlyArray<string>
              }
          readonly chatsPerMachine?: number
          readonly sessionsPerEnvironment?: never
        }
      }
      readonly spaces: {
        readonly [x: string]: {
          readonly name: string
          readonly description?: string
          readonly brainScope?: "session" | "space"
          readonly brain?: { readonly provider?: string; readonly machine?: string; readonly environment?: never }
          readonly hand?:
            | { readonly placement: "colocated" }
            | { readonly placement: "remote"; readonly machine: string; readonly environment?: never }
            | { readonly placement: "standard" }
            | { readonly placement: "none" }
          readonly renamedFrom?: ReadonlyArray<string>
          readonly settings?: {
            readonly instructions?: string
            readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
            readonly defaultModels?: {
              readonly image_generation?: { readonly providerId: string; readonly modelId: string }
              readonly image_edit?: { readonly providerId: string; readonly modelId: string }
              readonly video_generation?: { readonly providerId: string; readonly modelId: string }
              readonly video_edit?: { readonly providerId: string; readonly modelId: string }
              readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
              readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
              readonly decisions?: { readonly providerId: string; readonly modelId: string }
              readonly realtime?: { readonly providerId: string; readonly modelId: string }
            }
            readonly steps?: number
            readonly timezone?: string
            readonly permissions?: ReadonlyArray<{
              readonly action: string
              readonly resource: string
              readonly effect: "ask" | "deny"
            }>
            readonly references?: ReadonlyArray<{
              readonly alias: string
              readonly repository: string
              readonly branch?: string
              readonly description: string
            }>
          }
          readonly agents?: {
            readonly [x: string]: {
              readonly description?: string
              readonly isSubagent?: boolean
              readonly settings?: {
                readonly instructions?: string
                readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
                readonly defaultModels?: {
                  readonly image_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly image_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly video_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly video_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
                  readonly decisions?: { readonly providerId: string; readonly modelId: string }
                  readonly realtime?: { readonly providerId: string; readonly modelId: string }
                }
                readonly steps?: number
                readonly timezone?: string
                readonly permissions?: ReadonlyArray<{
                  readonly action: string
                  readonly resource: string
                  readonly effect: "ask" | "deny"
                }>
                readonly references?: ReadonlyArray<{
                  readonly alias: string
                  readonly repository: string
                  readonly branch?: string
                  readonly description: string
                }>
              }
              readonly renamedFrom?: ReadonlyArray<string>
            }
          }
          readonly apps?: {
            readonly [x: string]: {
              readonly name: string
              readonly description: string
              readonly icon?: string
              readonly requiredCredentials?: ReadonlyArray<
                | {
                    readonly kind: "env"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "secret"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "oauth_app"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "text"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly placeholder?: string
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
                | {
                    readonly kind: "select"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly options: readonly [
                      { readonly label: string; readonly value: string; readonly hint?: string },
                      ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                    ]
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
              >
              readonly environment?: {
                readonly packages?: {
                  readonly apt?: ReadonlyArray<string>
                  readonly npm?: ReadonlyArray<string>
                  readonly pip?: ReadonlyArray<string>
                  readonly go?: ReadonlyArray<string>
                }
                readonly buildCommands?: ReadonlyArray<string>
              }
              readonly skills?: {
                readonly [x: string]:
                  | {
                      readonly type: "content"
                      readonly description: string
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly instructions: string
                      readonly files?: { readonly [x: string]: string }
                    }
                  | {
                      readonly type: "upstream"
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
                    }
              }
              readonly mcps?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly transport:
                    | { readonly type: "remote"; readonly url: string }
                    | {
                        readonly type: "local"
                        readonly command: readonly [string, ...Array<string>]
                        readonly cwd?: string
                        readonly env?: { readonly [x: string]: string }
                      }
                    | { readonly type: "provider"; readonly provider: string; readonly integration: string }
                    | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
                  readonly auth:
                    | { readonly type: "none" }
                    | {
                        readonly type: "oauth"
                        readonly authorizationEndpoint?: string
                        readonly tokenEndpoint?: string
                        readonly scopes?: ReadonlyArray<string>
                        readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
                        readonly client?: {
                          readonly clientId: string
                          readonly resource?: string
                          readonly redirectUri?: string
                        }
                      }
                    | { readonly type: "bearer"; readonly credential: string | string }
                    | { readonly type: "header"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "query"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
                  readonly timeouts?: {
                    readonly startup?: number
                    readonly catalog?: number
                    readonly execution?: number
                  }
                  readonly requiredCredentials?: ReadonlyArray<
                    | {
                        readonly kind: "env"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "secret"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "oauth_app"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "text"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly placeholder?: string
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                    | {
                        readonly kind: "select"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly options: readonly [
                          { readonly label: string; readonly value: string; readonly hint?: string },
                          ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                        ]
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                  >
                }
              }
              readonly dependsOn?: ReadonlyArray<string>
              readonly webhooks?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly secret: "ren" | "provider"
                  readonly setup: string
                }
              }
            }
          }
          readonly schedules?: {
            readonly [x: string]: {
              readonly name?: string
              readonly agent?: string
              readonly cron: string
              readonly timeZone: string
              readonly message: string
              readonly until?: string
              readonly enabled?: boolean
            }
          }
          readonly webhooks?: {
            readonly [x: string]:
              | {
                  readonly app: string
                  readonly preset: string
                  readonly agent?: string
                  readonly mode?: "listening" | "live"
                }
              | {
                  readonly name?: string
                  readonly agent?: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly mode?: "listening" | "live"
                }
          }
          readonly channels?: {
            readonly [x: string]:
              | {
                  readonly kind: "slack"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
              | {
                  readonly kind: "github"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
          }
          readonly memory?: { readonly [x: string]: string }
          readonly factory?: {
            readonly maxHandoffs?: number
            readonly agents: ReadonlyArray<{
              readonly agent: string
              readonly maxRuns?: number
              readonly finish?: true
              readonly to?: ReadonlyArray<{
                readonly agent: string
                readonly max?: number
                readonly else?: string
                readonly start?: "new" | "continue"
              }>
            }>
          }
          readonly uses?: { readonly apps?: ReadonlyArray<string>; readonly agents?: ReadonlyArray<string> }
        }
      }
    }
    readonly bindings: {
      readonly organization: string
      readonly profiles?: {
        readonly [x: string]: { readonly [x: string]: { readonly name: string; readonly allSpaces?: boolean } }
      }
      readonly spaces?: {
        readonly [x: string]: {
          readonly channels?: {
            readonly [x: string]:
              | { readonly kind: "slack"; readonly channelId: string }
              | { readonly kind: "github"; readonly repository: string }
          }
          readonly profiles?: { readonly [x: string]: ReadonlyArray<string> }
          readonly hand?: { readonly device: string; readonly owner: string }
        }
      }
    }
    readonly lock?: { readonly organization: string; readonly resources: { readonly [x: string]: string } } | null
  }["bindings"]
  readonly lock?: {
    readonly spec: {
      readonly org: {
        readonly settings: {
          readonly instructions?: string
          readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
          readonly defaultModels?: {
            readonly image_generation?: { readonly providerId: string; readonly modelId: string }
            readonly image_edit?: { readonly providerId: string; readonly modelId: string }
            readonly video_generation?: { readonly providerId: string; readonly modelId: string }
            readonly video_edit?: { readonly providerId: string; readonly modelId: string }
            readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
            readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
            readonly decisions?: { readonly providerId: string; readonly modelId: string }
            readonly realtime?: { readonly providerId: string; readonly modelId: string }
          }
          readonly steps?: number
          readonly timezone?: string
          readonly permissions?: ReadonlyArray<{
            readonly action: string
            readonly resource: string
            readonly effect: "ask" | "deny"
          }>
          readonly references?: ReadonlyArray<{
            readonly alias: string
            readonly repository: string
            readonly branch?: string
            readonly description: string
          }>
        }
      }
      readonly memory?: { readonly [x: string]: string }
      readonly machines?: {
        readonly [x: string]: {
          readonly description?: string
          readonly provider: string
          readonly config: JsonValue
          readonly networking?:
            | { readonly type: "unrestricted" }
            | {
                readonly type: "limited"
                readonly allowPackageManagers: boolean
                readonly allowMcpServers: boolean
                readonly allowedHosts: ReadonlyArray<string>
              }
          readonly chatsPerMachine?: number
          readonly sessionsPerEnvironment?: never
        }
      }
      readonly spaces: {
        readonly [x: string]: {
          readonly name: string
          readonly description?: string
          readonly brainScope?: "session" | "space"
          readonly brain?: { readonly provider?: string; readonly machine?: string; readonly environment?: never }
          readonly hand?:
            | { readonly placement: "colocated" }
            | { readonly placement: "remote"; readonly machine: string; readonly environment?: never }
            | { readonly placement: "standard" }
            | { readonly placement: "none" }
          readonly renamedFrom?: ReadonlyArray<string>
          readonly settings?: {
            readonly instructions?: string
            readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
            readonly defaultModels?: {
              readonly image_generation?: { readonly providerId: string; readonly modelId: string }
              readonly image_edit?: { readonly providerId: string; readonly modelId: string }
              readonly video_generation?: { readonly providerId: string; readonly modelId: string }
              readonly video_edit?: { readonly providerId: string; readonly modelId: string }
              readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
              readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
              readonly decisions?: { readonly providerId: string; readonly modelId: string }
              readonly realtime?: { readonly providerId: string; readonly modelId: string }
            }
            readonly steps?: number
            readonly timezone?: string
            readonly permissions?: ReadonlyArray<{
              readonly action: string
              readonly resource: string
              readonly effect: "ask" | "deny"
            }>
            readonly references?: ReadonlyArray<{
              readonly alias: string
              readonly repository: string
              readonly branch?: string
              readonly description: string
            }>
          }
          readonly agents?: {
            readonly [x: string]: {
              readonly description?: string
              readonly isSubagent?: boolean
              readonly settings?: {
                readonly instructions?: string
                readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
                readonly defaultModels?: {
                  readonly image_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly image_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly video_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly video_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
                  readonly decisions?: { readonly providerId: string; readonly modelId: string }
                  readonly realtime?: { readonly providerId: string; readonly modelId: string }
                }
                readonly steps?: number
                readonly timezone?: string
                readonly permissions?: ReadonlyArray<{
                  readonly action: string
                  readonly resource: string
                  readonly effect: "ask" | "deny"
                }>
                readonly references?: ReadonlyArray<{
                  readonly alias: string
                  readonly repository: string
                  readonly branch?: string
                  readonly description: string
                }>
              }
              readonly renamedFrom?: ReadonlyArray<string>
            }
          }
          readonly apps?: {
            readonly [x: string]: {
              readonly name: string
              readonly description: string
              readonly icon?: string
              readonly requiredCredentials?: ReadonlyArray<
                | {
                    readonly kind: "env"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "secret"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "oauth_app"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "text"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly placeholder?: string
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
                | {
                    readonly kind: "select"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly options: readonly [
                      { readonly label: string; readonly value: string; readonly hint?: string },
                      ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                    ]
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
              >
              readonly environment?: {
                readonly packages?: {
                  readonly apt?: ReadonlyArray<string>
                  readonly npm?: ReadonlyArray<string>
                  readonly pip?: ReadonlyArray<string>
                  readonly go?: ReadonlyArray<string>
                }
                readonly buildCommands?: ReadonlyArray<string>
              }
              readonly skills?: {
                readonly [x: string]:
                  | {
                      readonly type: "content"
                      readonly description: string
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly instructions: string
                      readonly files?: { readonly [x: string]: string }
                    }
                  | {
                      readonly type: "upstream"
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
                    }
              }
              readonly mcps?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly transport:
                    | { readonly type: "remote"; readonly url: string }
                    | {
                        readonly type: "local"
                        readonly command: readonly [string, ...Array<string>]
                        readonly cwd?: string
                        readonly env?: { readonly [x: string]: string }
                      }
                    | { readonly type: "provider"; readonly provider: string; readonly integration: string }
                    | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
                  readonly auth:
                    | { readonly type: "none" }
                    | {
                        readonly type: "oauth"
                        readonly authorizationEndpoint?: string
                        readonly tokenEndpoint?: string
                        readonly scopes?: ReadonlyArray<string>
                        readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
                        readonly client?: {
                          readonly clientId: string
                          readonly resource?: string
                          readonly redirectUri?: string
                        }
                      }
                    | { readonly type: "bearer"; readonly credential: string | string }
                    | { readonly type: "header"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "query"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
                  readonly timeouts?: {
                    readonly startup?: number
                    readonly catalog?: number
                    readonly execution?: number
                  }
                  readonly requiredCredentials?: ReadonlyArray<
                    | {
                        readonly kind: "env"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "secret"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "oauth_app"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "text"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly placeholder?: string
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                    | {
                        readonly kind: "select"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly options: readonly [
                          { readonly label: string; readonly value: string; readonly hint?: string },
                          ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                        ]
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                  >
                }
              }
              readonly dependsOn?: ReadonlyArray<string>
              readonly webhooks?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly secret: "ren" | "provider"
                  readonly setup: string
                }
              }
            }
          }
          readonly schedules?: {
            readonly [x: string]: {
              readonly name?: string
              readonly agent?: string
              readonly cron: string
              readonly timeZone: string
              readonly message: string
              readonly until?: string
              readonly enabled?: boolean
            }
          }
          readonly webhooks?: {
            readonly [x: string]:
              | {
                  readonly app: string
                  readonly preset: string
                  readonly agent?: string
                  readonly mode?: "listening" | "live"
                }
              | {
                  readonly name?: string
                  readonly agent?: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly mode?: "listening" | "live"
                }
          }
          readonly channels?: {
            readonly [x: string]:
              | {
                  readonly kind: "slack"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
              | {
                  readonly kind: "github"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
          }
          readonly memory?: { readonly [x: string]: string }
          readonly factory?: {
            readonly maxHandoffs?: number
            readonly agents: ReadonlyArray<{
              readonly agent: string
              readonly maxRuns?: number
              readonly finish?: true
              readonly to?: ReadonlyArray<{
                readonly agent: string
                readonly max?: number
                readonly else?: string
                readonly start?: "new" | "continue"
              }>
            }>
          }
          readonly uses?: { readonly apps?: ReadonlyArray<string>; readonly agents?: ReadonlyArray<string> }
        }
      }
    }
    readonly bindings: {
      readonly organization: string
      readonly profiles?: {
        readonly [x: string]: { readonly [x: string]: { readonly name: string; readonly allSpaces?: boolean } }
      }
      readonly spaces?: {
        readonly [x: string]: {
          readonly channels?: {
            readonly [x: string]:
              | { readonly kind: "slack"; readonly channelId: string }
              | { readonly kind: "github"; readonly repository: string }
          }
          readonly profiles?: { readonly [x: string]: ReadonlyArray<string> }
          readonly hand?: { readonly device: string; readonly owner: string }
        }
      }
    }
    readonly lock?: { readonly organization: string; readonly resources: { readonly [x: string]: string } } | null
  }["lock"]
}

export type InfraPlanOutput = InfraPlan

export type InfraApplyInput = {
  readonly spec: {
    readonly spec: {
      readonly org: {
        readonly settings: {
          readonly instructions?: string
          readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
          readonly defaultModels?: {
            readonly image_generation?: { readonly providerId: string; readonly modelId: string }
            readonly image_edit?: { readonly providerId: string; readonly modelId: string }
            readonly video_generation?: { readonly providerId: string; readonly modelId: string }
            readonly video_edit?: { readonly providerId: string; readonly modelId: string }
            readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
            readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
            readonly decisions?: { readonly providerId: string; readonly modelId: string }
            readonly realtime?: { readonly providerId: string; readonly modelId: string }
          }
          readonly steps?: number
          readonly timezone?: string
          readonly permissions?: ReadonlyArray<{
            readonly action: string
            readonly resource: string
            readonly effect: "ask" | "deny"
          }>
          readonly references?: ReadonlyArray<{
            readonly alias: string
            readonly repository: string
            readonly branch?: string
            readonly description: string
          }>
        }
      }
      readonly memory?: { readonly [x: string]: string }
      readonly machines?: {
        readonly [x: string]: {
          readonly description?: string
          readonly provider: string
          readonly config: JsonValue
          readonly networking?:
            | { readonly type: "unrestricted" }
            | {
                readonly type: "limited"
                readonly allowPackageManagers: boolean
                readonly allowMcpServers: boolean
                readonly allowedHosts: ReadonlyArray<string>
              }
          readonly chatsPerMachine?: number
          readonly sessionsPerEnvironment?: never
        }
      }
      readonly spaces: {
        readonly [x: string]: {
          readonly name: string
          readonly description?: string
          readonly brainScope?: "session" | "space"
          readonly brain?: { readonly provider?: string; readonly machine?: string; readonly environment?: never }
          readonly hand?:
            | { readonly placement: "colocated" }
            | { readonly placement: "remote"; readonly machine: string; readonly environment?: never }
            | { readonly placement: "standard" }
            | { readonly placement: "none" }
          readonly renamedFrom?: ReadonlyArray<string>
          readonly settings?: {
            readonly instructions?: string
            readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
            readonly defaultModels?: {
              readonly image_generation?: { readonly providerId: string; readonly modelId: string }
              readonly image_edit?: { readonly providerId: string; readonly modelId: string }
              readonly video_generation?: { readonly providerId: string; readonly modelId: string }
              readonly video_edit?: { readonly providerId: string; readonly modelId: string }
              readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
              readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
              readonly decisions?: { readonly providerId: string; readonly modelId: string }
              readonly realtime?: { readonly providerId: string; readonly modelId: string }
            }
            readonly steps?: number
            readonly timezone?: string
            readonly permissions?: ReadonlyArray<{
              readonly action: string
              readonly resource: string
              readonly effect: "ask" | "deny"
            }>
            readonly references?: ReadonlyArray<{
              readonly alias: string
              readonly repository: string
              readonly branch?: string
              readonly description: string
            }>
          }
          readonly agents?: {
            readonly [x: string]: {
              readonly description?: string
              readonly isSubagent?: boolean
              readonly settings?: {
                readonly instructions?: string
                readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
                readonly defaultModels?: {
                  readonly image_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly image_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly video_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly video_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
                  readonly decisions?: { readonly providerId: string; readonly modelId: string }
                  readonly realtime?: { readonly providerId: string; readonly modelId: string }
                }
                readonly steps?: number
                readonly timezone?: string
                readonly permissions?: ReadonlyArray<{
                  readonly action: string
                  readonly resource: string
                  readonly effect: "ask" | "deny"
                }>
                readonly references?: ReadonlyArray<{
                  readonly alias: string
                  readonly repository: string
                  readonly branch?: string
                  readonly description: string
                }>
              }
              readonly renamedFrom?: ReadonlyArray<string>
            }
          }
          readonly apps?: {
            readonly [x: string]: {
              readonly name: string
              readonly description: string
              readonly icon?: string
              readonly requiredCredentials?: ReadonlyArray<
                | {
                    readonly kind: "env"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "secret"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "oauth_app"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "text"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly placeholder?: string
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
                | {
                    readonly kind: "select"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly options: readonly [
                      { readonly label: string; readonly value: string; readonly hint?: string },
                      ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                    ]
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
              >
              readonly environment?: {
                readonly packages?: {
                  readonly apt?: ReadonlyArray<string>
                  readonly npm?: ReadonlyArray<string>
                  readonly pip?: ReadonlyArray<string>
                  readonly go?: ReadonlyArray<string>
                }
                readonly buildCommands?: ReadonlyArray<string>
              }
              readonly skills?: {
                readonly [x: string]:
                  | {
                      readonly type: "content"
                      readonly description: string
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly instructions: string
                      readonly files?: { readonly [x: string]: string }
                    }
                  | {
                      readonly type: "upstream"
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
                    }
              }
              readonly mcps?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly transport:
                    | { readonly type: "remote"; readonly url: string }
                    | {
                        readonly type: "local"
                        readonly command: readonly [string, ...Array<string>]
                        readonly cwd?: string
                        readonly env?: { readonly [x: string]: string }
                      }
                    | { readonly type: "provider"; readonly provider: string; readonly integration: string }
                    | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
                  readonly auth:
                    | { readonly type: "none" }
                    | {
                        readonly type: "oauth"
                        readonly authorizationEndpoint?: string
                        readonly tokenEndpoint?: string
                        readonly scopes?: ReadonlyArray<string>
                        readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
                        readonly client?: {
                          readonly clientId: string
                          readonly resource?: string
                          readonly redirectUri?: string
                        }
                      }
                    | { readonly type: "bearer"; readonly credential: string | string }
                    | { readonly type: "header"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "query"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
                  readonly timeouts?: {
                    readonly startup?: number
                    readonly catalog?: number
                    readonly execution?: number
                  }
                  readonly requiredCredentials?: ReadonlyArray<
                    | {
                        readonly kind: "env"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "secret"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "oauth_app"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "text"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly placeholder?: string
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                    | {
                        readonly kind: "select"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly options: readonly [
                          { readonly label: string; readonly value: string; readonly hint?: string },
                          ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                        ]
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                  >
                }
              }
              readonly dependsOn?: ReadonlyArray<string>
              readonly webhooks?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly secret: "ren" | "provider"
                  readonly setup: string
                }
              }
            }
          }
          readonly schedules?: {
            readonly [x: string]: {
              readonly name?: string
              readonly agent?: string
              readonly cron: string
              readonly timeZone: string
              readonly message: string
              readonly until?: string
              readonly enabled?: boolean
            }
          }
          readonly webhooks?: {
            readonly [x: string]:
              | {
                  readonly app: string
                  readonly preset: string
                  readonly agent?: string
                  readonly mode?: "listening" | "live"
                }
              | {
                  readonly name?: string
                  readonly agent?: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly mode?: "listening" | "live"
                }
          }
          readonly channels?: {
            readonly [x: string]:
              | {
                  readonly kind: "slack"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
              | {
                  readonly kind: "github"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
          }
          readonly memory?: { readonly [x: string]: string }
          readonly factory?: {
            readonly maxHandoffs?: number
            readonly agents: ReadonlyArray<{
              readonly agent: string
              readonly maxRuns?: number
              readonly finish?: true
              readonly to?: ReadonlyArray<{
                readonly agent: string
                readonly max?: number
                readonly else?: string
                readonly start?: "new" | "continue"
              }>
            }>
          }
          readonly uses?: { readonly apps?: ReadonlyArray<string>; readonly agents?: ReadonlyArray<string> }
        }
      }
    }
    readonly bindings: {
      readonly organization: string
      readonly profiles?: {
        readonly [x: string]: { readonly [x: string]: { readonly name: string; readonly allSpaces?: boolean } }
      }
      readonly spaces?: {
        readonly [x: string]: {
          readonly channels?: {
            readonly [x: string]:
              | { readonly kind: "slack"; readonly channelId: string }
              | { readonly kind: "github"; readonly repository: string }
          }
          readonly profiles?: { readonly [x: string]: ReadonlyArray<string> }
          readonly hand?: { readonly device: string; readonly owner: string }
        }
      }
    }
    readonly lock?: { readonly organization: string; readonly resources: { readonly [x: string]: string } } | null
    readonly digest: string
    readonly force?: boolean | null
  }["spec"]
  readonly bindings: {
    readonly spec: {
      readonly org: {
        readonly settings: {
          readonly instructions?: string
          readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
          readonly defaultModels?: {
            readonly image_generation?: { readonly providerId: string; readonly modelId: string }
            readonly image_edit?: { readonly providerId: string; readonly modelId: string }
            readonly video_generation?: { readonly providerId: string; readonly modelId: string }
            readonly video_edit?: { readonly providerId: string; readonly modelId: string }
            readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
            readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
            readonly decisions?: { readonly providerId: string; readonly modelId: string }
            readonly realtime?: { readonly providerId: string; readonly modelId: string }
          }
          readonly steps?: number
          readonly timezone?: string
          readonly permissions?: ReadonlyArray<{
            readonly action: string
            readonly resource: string
            readonly effect: "ask" | "deny"
          }>
          readonly references?: ReadonlyArray<{
            readonly alias: string
            readonly repository: string
            readonly branch?: string
            readonly description: string
          }>
        }
      }
      readonly memory?: { readonly [x: string]: string }
      readonly machines?: {
        readonly [x: string]: {
          readonly description?: string
          readonly provider: string
          readonly config: JsonValue
          readonly networking?:
            | { readonly type: "unrestricted" }
            | {
                readonly type: "limited"
                readonly allowPackageManagers: boolean
                readonly allowMcpServers: boolean
                readonly allowedHosts: ReadonlyArray<string>
              }
          readonly chatsPerMachine?: number
          readonly sessionsPerEnvironment?: never
        }
      }
      readonly spaces: {
        readonly [x: string]: {
          readonly name: string
          readonly description?: string
          readonly brainScope?: "session" | "space"
          readonly brain?: { readonly provider?: string; readonly machine?: string; readonly environment?: never }
          readonly hand?:
            | { readonly placement: "colocated" }
            | { readonly placement: "remote"; readonly machine: string; readonly environment?: never }
            | { readonly placement: "standard" }
            | { readonly placement: "none" }
          readonly renamedFrom?: ReadonlyArray<string>
          readonly settings?: {
            readonly instructions?: string
            readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
            readonly defaultModels?: {
              readonly image_generation?: { readonly providerId: string; readonly modelId: string }
              readonly image_edit?: { readonly providerId: string; readonly modelId: string }
              readonly video_generation?: { readonly providerId: string; readonly modelId: string }
              readonly video_edit?: { readonly providerId: string; readonly modelId: string }
              readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
              readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
              readonly decisions?: { readonly providerId: string; readonly modelId: string }
              readonly realtime?: { readonly providerId: string; readonly modelId: string }
            }
            readonly steps?: number
            readonly timezone?: string
            readonly permissions?: ReadonlyArray<{
              readonly action: string
              readonly resource: string
              readonly effect: "ask" | "deny"
            }>
            readonly references?: ReadonlyArray<{
              readonly alias: string
              readonly repository: string
              readonly branch?: string
              readonly description: string
            }>
          }
          readonly agents?: {
            readonly [x: string]: {
              readonly description?: string
              readonly isSubagent?: boolean
              readonly settings?: {
                readonly instructions?: string
                readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
                readonly defaultModels?: {
                  readonly image_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly image_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly video_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly video_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
                  readonly decisions?: { readonly providerId: string; readonly modelId: string }
                  readonly realtime?: { readonly providerId: string; readonly modelId: string }
                }
                readonly steps?: number
                readonly timezone?: string
                readonly permissions?: ReadonlyArray<{
                  readonly action: string
                  readonly resource: string
                  readonly effect: "ask" | "deny"
                }>
                readonly references?: ReadonlyArray<{
                  readonly alias: string
                  readonly repository: string
                  readonly branch?: string
                  readonly description: string
                }>
              }
              readonly renamedFrom?: ReadonlyArray<string>
            }
          }
          readonly apps?: {
            readonly [x: string]: {
              readonly name: string
              readonly description: string
              readonly icon?: string
              readonly requiredCredentials?: ReadonlyArray<
                | {
                    readonly kind: "env"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "secret"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "oauth_app"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "text"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly placeholder?: string
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
                | {
                    readonly kind: "select"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly options: readonly [
                      { readonly label: string; readonly value: string; readonly hint?: string },
                      ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                    ]
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
              >
              readonly environment?: {
                readonly packages?: {
                  readonly apt?: ReadonlyArray<string>
                  readonly npm?: ReadonlyArray<string>
                  readonly pip?: ReadonlyArray<string>
                  readonly go?: ReadonlyArray<string>
                }
                readonly buildCommands?: ReadonlyArray<string>
              }
              readonly skills?: {
                readonly [x: string]:
                  | {
                      readonly type: "content"
                      readonly description: string
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly instructions: string
                      readonly files?: { readonly [x: string]: string }
                    }
                  | {
                      readonly type: "upstream"
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
                    }
              }
              readonly mcps?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly transport:
                    | { readonly type: "remote"; readonly url: string }
                    | {
                        readonly type: "local"
                        readonly command: readonly [string, ...Array<string>]
                        readonly cwd?: string
                        readonly env?: { readonly [x: string]: string }
                      }
                    | { readonly type: "provider"; readonly provider: string; readonly integration: string }
                    | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
                  readonly auth:
                    | { readonly type: "none" }
                    | {
                        readonly type: "oauth"
                        readonly authorizationEndpoint?: string
                        readonly tokenEndpoint?: string
                        readonly scopes?: ReadonlyArray<string>
                        readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
                        readonly client?: {
                          readonly clientId: string
                          readonly resource?: string
                          readonly redirectUri?: string
                        }
                      }
                    | { readonly type: "bearer"; readonly credential: string | string }
                    | { readonly type: "header"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "query"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
                  readonly timeouts?: {
                    readonly startup?: number
                    readonly catalog?: number
                    readonly execution?: number
                  }
                  readonly requiredCredentials?: ReadonlyArray<
                    | {
                        readonly kind: "env"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "secret"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "oauth_app"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "text"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly placeholder?: string
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                    | {
                        readonly kind: "select"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly options: readonly [
                          { readonly label: string; readonly value: string; readonly hint?: string },
                          ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                        ]
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                  >
                }
              }
              readonly dependsOn?: ReadonlyArray<string>
              readonly webhooks?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly secret: "ren" | "provider"
                  readonly setup: string
                }
              }
            }
          }
          readonly schedules?: {
            readonly [x: string]: {
              readonly name?: string
              readonly agent?: string
              readonly cron: string
              readonly timeZone: string
              readonly message: string
              readonly until?: string
              readonly enabled?: boolean
            }
          }
          readonly webhooks?: {
            readonly [x: string]:
              | {
                  readonly app: string
                  readonly preset: string
                  readonly agent?: string
                  readonly mode?: "listening" | "live"
                }
              | {
                  readonly name?: string
                  readonly agent?: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly mode?: "listening" | "live"
                }
          }
          readonly channels?: {
            readonly [x: string]:
              | {
                  readonly kind: "slack"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
              | {
                  readonly kind: "github"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
          }
          readonly memory?: { readonly [x: string]: string }
          readonly factory?: {
            readonly maxHandoffs?: number
            readonly agents: ReadonlyArray<{
              readonly agent: string
              readonly maxRuns?: number
              readonly finish?: true
              readonly to?: ReadonlyArray<{
                readonly agent: string
                readonly max?: number
                readonly else?: string
                readonly start?: "new" | "continue"
              }>
            }>
          }
          readonly uses?: { readonly apps?: ReadonlyArray<string>; readonly agents?: ReadonlyArray<string> }
        }
      }
    }
    readonly bindings: {
      readonly organization: string
      readonly profiles?: {
        readonly [x: string]: { readonly [x: string]: { readonly name: string; readonly allSpaces?: boolean } }
      }
      readonly spaces?: {
        readonly [x: string]: {
          readonly channels?: {
            readonly [x: string]:
              | { readonly kind: "slack"; readonly channelId: string }
              | { readonly kind: "github"; readonly repository: string }
          }
          readonly profiles?: { readonly [x: string]: ReadonlyArray<string> }
          readonly hand?: { readonly device: string; readonly owner: string }
        }
      }
    }
    readonly lock?: { readonly organization: string; readonly resources: { readonly [x: string]: string } } | null
    readonly digest: string
    readonly force?: boolean | null
  }["bindings"]
  readonly lock?: {
    readonly spec: {
      readonly org: {
        readonly settings: {
          readonly instructions?: string
          readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
          readonly defaultModels?: {
            readonly image_generation?: { readonly providerId: string; readonly modelId: string }
            readonly image_edit?: { readonly providerId: string; readonly modelId: string }
            readonly video_generation?: { readonly providerId: string; readonly modelId: string }
            readonly video_edit?: { readonly providerId: string; readonly modelId: string }
            readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
            readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
            readonly decisions?: { readonly providerId: string; readonly modelId: string }
            readonly realtime?: { readonly providerId: string; readonly modelId: string }
          }
          readonly steps?: number
          readonly timezone?: string
          readonly permissions?: ReadonlyArray<{
            readonly action: string
            readonly resource: string
            readonly effect: "ask" | "deny"
          }>
          readonly references?: ReadonlyArray<{
            readonly alias: string
            readonly repository: string
            readonly branch?: string
            readonly description: string
          }>
        }
      }
      readonly memory?: { readonly [x: string]: string }
      readonly machines?: {
        readonly [x: string]: {
          readonly description?: string
          readonly provider: string
          readonly config: JsonValue
          readonly networking?:
            | { readonly type: "unrestricted" }
            | {
                readonly type: "limited"
                readonly allowPackageManagers: boolean
                readonly allowMcpServers: boolean
                readonly allowedHosts: ReadonlyArray<string>
              }
          readonly chatsPerMachine?: number
          readonly sessionsPerEnvironment?: never
        }
      }
      readonly spaces: {
        readonly [x: string]: {
          readonly name: string
          readonly description?: string
          readonly brainScope?: "session" | "space"
          readonly brain?: { readonly provider?: string; readonly machine?: string; readonly environment?: never }
          readonly hand?:
            | { readonly placement: "colocated" }
            | { readonly placement: "remote"; readonly machine: string; readonly environment?: never }
            | { readonly placement: "standard" }
            | { readonly placement: "none" }
          readonly renamedFrom?: ReadonlyArray<string>
          readonly settings?: {
            readonly instructions?: string
            readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
            readonly defaultModels?: {
              readonly image_generation?: { readonly providerId: string; readonly modelId: string }
              readonly image_edit?: { readonly providerId: string; readonly modelId: string }
              readonly video_generation?: { readonly providerId: string; readonly modelId: string }
              readonly video_edit?: { readonly providerId: string; readonly modelId: string }
              readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
              readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
              readonly decisions?: { readonly providerId: string; readonly modelId: string }
              readonly realtime?: { readonly providerId: string; readonly modelId: string }
            }
            readonly steps?: number
            readonly timezone?: string
            readonly permissions?: ReadonlyArray<{
              readonly action: string
              readonly resource: string
              readonly effect: "ask" | "deny"
            }>
            readonly references?: ReadonlyArray<{
              readonly alias: string
              readonly repository: string
              readonly branch?: string
              readonly description: string
            }>
          }
          readonly agents?: {
            readonly [x: string]: {
              readonly description?: string
              readonly isSubagent?: boolean
              readonly settings?: {
                readonly instructions?: string
                readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
                readonly defaultModels?: {
                  readonly image_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly image_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly video_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly video_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
                  readonly decisions?: { readonly providerId: string; readonly modelId: string }
                  readonly realtime?: { readonly providerId: string; readonly modelId: string }
                }
                readonly steps?: number
                readonly timezone?: string
                readonly permissions?: ReadonlyArray<{
                  readonly action: string
                  readonly resource: string
                  readonly effect: "ask" | "deny"
                }>
                readonly references?: ReadonlyArray<{
                  readonly alias: string
                  readonly repository: string
                  readonly branch?: string
                  readonly description: string
                }>
              }
              readonly renamedFrom?: ReadonlyArray<string>
            }
          }
          readonly apps?: {
            readonly [x: string]: {
              readonly name: string
              readonly description: string
              readonly icon?: string
              readonly requiredCredentials?: ReadonlyArray<
                | {
                    readonly kind: "env"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "secret"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "oauth_app"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "text"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly placeholder?: string
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
                | {
                    readonly kind: "select"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly options: readonly [
                      { readonly label: string; readonly value: string; readonly hint?: string },
                      ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                    ]
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
              >
              readonly environment?: {
                readonly packages?: {
                  readonly apt?: ReadonlyArray<string>
                  readonly npm?: ReadonlyArray<string>
                  readonly pip?: ReadonlyArray<string>
                  readonly go?: ReadonlyArray<string>
                }
                readonly buildCommands?: ReadonlyArray<string>
              }
              readonly skills?: {
                readonly [x: string]:
                  | {
                      readonly type: "content"
                      readonly description: string
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly instructions: string
                      readonly files?: { readonly [x: string]: string }
                    }
                  | {
                      readonly type: "upstream"
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
                    }
              }
              readonly mcps?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly transport:
                    | { readonly type: "remote"; readonly url: string }
                    | {
                        readonly type: "local"
                        readonly command: readonly [string, ...Array<string>]
                        readonly cwd?: string
                        readonly env?: { readonly [x: string]: string }
                      }
                    | { readonly type: "provider"; readonly provider: string; readonly integration: string }
                    | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
                  readonly auth:
                    | { readonly type: "none" }
                    | {
                        readonly type: "oauth"
                        readonly authorizationEndpoint?: string
                        readonly tokenEndpoint?: string
                        readonly scopes?: ReadonlyArray<string>
                        readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
                        readonly client?: {
                          readonly clientId: string
                          readonly resource?: string
                          readonly redirectUri?: string
                        }
                      }
                    | { readonly type: "bearer"; readonly credential: string | string }
                    | { readonly type: "header"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "query"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
                  readonly timeouts?: {
                    readonly startup?: number
                    readonly catalog?: number
                    readonly execution?: number
                  }
                  readonly requiredCredentials?: ReadonlyArray<
                    | {
                        readonly kind: "env"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "secret"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "oauth_app"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "text"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly placeholder?: string
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                    | {
                        readonly kind: "select"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly options: readonly [
                          { readonly label: string; readonly value: string; readonly hint?: string },
                          ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                        ]
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                  >
                }
              }
              readonly dependsOn?: ReadonlyArray<string>
              readonly webhooks?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly secret: "ren" | "provider"
                  readonly setup: string
                }
              }
            }
          }
          readonly schedules?: {
            readonly [x: string]: {
              readonly name?: string
              readonly agent?: string
              readonly cron: string
              readonly timeZone: string
              readonly message: string
              readonly until?: string
              readonly enabled?: boolean
            }
          }
          readonly webhooks?: {
            readonly [x: string]:
              | {
                  readonly app: string
                  readonly preset: string
                  readonly agent?: string
                  readonly mode?: "listening" | "live"
                }
              | {
                  readonly name?: string
                  readonly agent?: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly mode?: "listening" | "live"
                }
          }
          readonly channels?: {
            readonly [x: string]:
              | {
                  readonly kind: "slack"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
              | {
                  readonly kind: "github"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
          }
          readonly memory?: { readonly [x: string]: string }
          readonly factory?: {
            readonly maxHandoffs?: number
            readonly agents: ReadonlyArray<{
              readonly agent: string
              readonly maxRuns?: number
              readonly finish?: true
              readonly to?: ReadonlyArray<{
                readonly agent: string
                readonly max?: number
                readonly else?: string
                readonly start?: "new" | "continue"
              }>
            }>
          }
          readonly uses?: { readonly apps?: ReadonlyArray<string>; readonly agents?: ReadonlyArray<string> }
        }
      }
    }
    readonly bindings: {
      readonly organization: string
      readonly profiles?: {
        readonly [x: string]: { readonly [x: string]: { readonly name: string; readonly allSpaces?: boolean } }
      }
      readonly spaces?: {
        readonly [x: string]: {
          readonly channels?: {
            readonly [x: string]:
              | { readonly kind: "slack"; readonly channelId: string }
              | { readonly kind: "github"; readonly repository: string }
          }
          readonly profiles?: { readonly [x: string]: ReadonlyArray<string> }
          readonly hand?: { readonly device: string; readonly owner: string }
        }
      }
    }
    readonly lock?: { readonly organization: string; readonly resources: { readonly [x: string]: string } } | null
    readonly digest: string
    readonly force?: boolean | null
  }["lock"]
  readonly digest: {
    readonly spec: {
      readonly org: {
        readonly settings: {
          readonly instructions?: string
          readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
          readonly defaultModels?: {
            readonly image_generation?: { readonly providerId: string; readonly modelId: string }
            readonly image_edit?: { readonly providerId: string; readonly modelId: string }
            readonly video_generation?: { readonly providerId: string; readonly modelId: string }
            readonly video_edit?: { readonly providerId: string; readonly modelId: string }
            readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
            readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
            readonly decisions?: { readonly providerId: string; readonly modelId: string }
            readonly realtime?: { readonly providerId: string; readonly modelId: string }
          }
          readonly steps?: number
          readonly timezone?: string
          readonly permissions?: ReadonlyArray<{
            readonly action: string
            readonly resource: string
            readonly effect: "ask" | "deny"
          }>
          readonly references?: ReadonlyArray<{
            readonly alias: string
            readonly repository: string
            readonly branch?: string
            readonly description: string
          }>
        }
      }
      readonly memory?: { readonly [x: string]: string }
      readonly machines?: {
        readonly [x: string]: {
          readonly description?: string
          readonly provider: string
          readonly config: JsonValue
          readonly networking?:
            | { readonly type: "unrestricted" }
            | {
                readonly type: "limited"
                readonly allowPackageManagers: boolean
                readonly allowMcpServers: boolean
                readonly allowedHosts: ReadonlyArray<string>
              }
          readonly chatsPerMachine?: number
          readonly sessionsPerEnvironment?: never
        }
      }
      readonly spaces: {
        readonly [x: string]: {
          readonly name: string
          readonly description?: string
          readonly brainScope?: "session" | "space"
          readonly brain?: { readonly provider?: string; readonly machine?: string; readonly environment?: never }
          readonly hand?:
            | { readonly placement: "colocated" }
            | { readonly placement: "remote"; readonly machine: string; readonly environment?: never }
            | { readonly placement: "standard" }
            | { readonly placement: "none" }
          readonly renamedFrom?: ReadonlyArray<string>
          readonly settings?: {
            readonly instructions?: string
            readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
            readonly defaultModels?: {
              readonly image_generation?: { readonly providerId: string; readonly modelId: string }
              readonly image_edit?: { readonly providerId: string; readonly modelId: string }
              readonly video_generation?: { readonly providerId: string; readonly modelId: string }
              readonly video_edit?: { readonly providerId: string; readonly modelId: string }
              readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
              readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
              readonly decisions?: { readonly providerId: string; readonly modelId: string }
              readonly realtime?: { readonly providerId: string; readonly modelId: string }
            }
            readonly steps?: number
            readonly timezone?: string
            readonly permissions?: ReadonlyArray<{
              readonly action: string
              readonly resource: string
              readonly effect: "ask" | "deny"
            }>
            readonly references?: ReadonlyArray<{
              readonly alias: string
              readonly repository: string
              readonly branch?: string
              readonly description: string
            }>
          }
          readonly agents?: {
            readonly [x: string]: {
              readonly description?: string
              readonly isSubagent?: boolean
              readonly settings?: {
                readonly instructions?: string
                readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
                readonly defaultModels?: {
                  readonly image_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly image_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly video_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly video_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
                  readonly decisions?: { readonly providerId: string; readonly modelId: string }
                  readonly realtime?: { readonly providerId: string; readonly modelId: string }
                }
                readonly steps?: number
                readonly timezone?: string
                readonly permissions?: ReadonlyArray<{
                  readonly action: string
                  readonly resource: string
                  readonly effect: "ask" | "deny"
                }>
                readonly references?: ReadonlyArray<{
                  readonly alias: string
                  readonly repository: string
                  readonly branch?: string
                  readonly description: string
                }>
              }
              readonly renamedFrom?: ReadonlyArray<string>
            }
          }
          readonly apps?: {
            readonly [x: string]: {
              readonly name: string
              readonly description: string
              readonly icon?: string
              readonly requiredCredentials?: ReadonlyArray<
                | {
                    readonly kind: "env"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "secret"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "oauth_app"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "text"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly placeholder?: string
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
                | {
                    readonly kind: "select"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly options: readonly [
                      { readonly label: string; readonly value: string; readonly hint?: string },
                      ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                    ]
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
              >
              readonly environment?: {
                readonly packages?: {
                  readonly apt?: ReadonlyArray<string>
                  readonly npm?: ReadonlyArray<string>
                  readonly pip?: ReadonlyArray<string>
                  readonly go?: ReadonlyArray<string>
                }
                readonly buildCommands?: ReadonlyArray<string>
              }
              readonly skills?: {
                readonly [x: string]:
                  | {
                      readonly type: "content"
                      readonly description: string
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly instructions: string
                      readonly files?: { readonly [x: string]: string }
                    }
                  | {
                      readonly type: "upstream"
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
                    }
              }
              readonly mcps?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly transport:
                    | { readonly type: "remote"; readonly url: string }
                    | {
                        readonly type: "local"
                        readonly command: readonly [string, ...Array<string>]
                        readonly cwd?: string
                        readonly env?: { readonly [x: string]: string }
                      }
                    | { readonly type: "provider"; readonly provider: string; readonly integration: string }
                    | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
                  readonly auth:
                    | { readonly type: "none" }
                    | {
                        readonly type: "oauth"
                        readonly authorizationEndpoint?: string
                        readonly tokenEndpoint?: string
                        readonly scopes?: ReadonlyArray<string>
                        readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
                        readonly client?: {
                          readonly clientId: string
                          readonly resource?: string
                          readonly redirectUri?: string
                        }
                      }
                    | { readonly type: "bearer"; readonly credential: string | string }
                    | { readonly type: "header"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "query"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
                  readonly timeouts?: {
                    readonly startup?: number
                    readonly catalog?: number
                    readonly execution?: number
                  }
                  readonly requiredCredentials?: ReadonlyArray<
                    | {
                        readonly kind: "env"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "secret"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "oauth_app"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "text"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly placeholder?: string
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                    | {
                        readonly kind: "select"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly options: readonly [
                          { readonly label: string; readonly value: string; readonly hint?: string },
                          ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                        ]
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                  >
                }
              }
              readonly dependsOn?: ReadonlyArray<string>
              readonly webhooks?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly secret: "ren" | "provider"
                  readonly setup: string
                }
              }
            }
          }
          readonly schedules?: {
            readonly [x: string]: {
              readonly name?: string
              readonly agent?: string
              readonly cron: string
              readonly timeZone: string
              readonly message: string
              readonly until?: string
              readonly enabled?: boolean
            }
          }
          readonly webhooks?: {
            readonly [x: string]:
              | {
                  readonly app: string
                  readonly preset: string
                  readonly agent?: string
                  readonly mode?: "listening" | "live"
                }
              | {
                  readonly name?: string
                  readonly agent?: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly mode?: "listening" | "live"
                }
          }
          readonly channels?: {
            readonly [x: string]:
              | {
                  readonly kind: "slack"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
              | {
                  readonly kind: "github"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
          }
          readonly memory?: { readonly [x: string]: string }
          readonly factory?: {
            readonly maxHandoffs?: number
            readonly agents: ReadonlyArray<{
              readonly agent: string
              readonly maxRuns?: number
              readonly finish?: true
              readonly to?: ReadonlyArray<{
                readonly agent: string
                readonly max?: number
                readonly else?: string
                readonly start?: "new" | "continue"
              }>
            }>
          }
          readonly uses?: { readonly apps?: ReadonlyArray<string>; readonly agents?: ReadonlyArray<string> }
        }
      }
    }
    readonly bindings: {
      readonly organization: string
      readonly profiles?: {
        readonly [x: string]: { readonly [x: string]: { readonly name: string; readonly allSpaces?: boolean } }
      }
      readonly spaces?: {
        readonly [x: string]: {
          readonly channels?: {
            readonly [x: string]:
              | { readonly kind: "slack"; readonly channelId: string }
              | { readonly kind: "github"; readonly repository: string }
          }
          readonly profiles?: { readonly [x: string]: ReadonlyArray<string> }
          readonly hand?: { readonly device: string; readonly owner: string }
        }
      }
    }
    readonly lock?: { readonly organization: string; readonly resources: { readonly [x: string]: string } } | null
    readonly digest: string
    readonly force?: boolean | null
  }["digest"]
  readonly force?: {
    readonly spec: {
      readonly org: {
        readonly settings: {
          readonly instructions?: string
          readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
          readonly defaultModels?: {
            readonly image_generation?: { readonly providerId: string; readonly modelId: string }
            readonly image_edit?: { readonly providerId: string; readonly modelId: string }
            readonly video_generation?: { readonly providerId: string; readonly modelId: string }
            readonly video_edit?: { readonly providerId: string; readonly modelId: string }
            readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
            readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
            readonly decisions?: { readonly providerId: string; readonly modelId: string }
            readonly realtime?: { readonly providerId: string; readonly modelId: string }
          }
          readonly steps?: number
          readonly timezone?: string
          readonly permissions?: ReadonlyArray<{
            readonly action: string
            readonly resource: string
            readonly effect: "ask" | "deny"
          }>
          readonly references?: ReadonlyArray<{
            readonly alias: string
            readonly repository: string
            readonly branch?: string
            readonly description: string
          }>
        }
      }
      readonly memory?: { readonly [x: string]: string }
      readonly machines?: {
        readonly [x: string]: {
          readonly description?: string
          readonly provider: string
          readonly config: JsonValue
          readonly networking?:
            | { readonly type: "unrestricted" }
            | {
                readonly type: "limited"
                readonly allowPackageManagers: boolean
                readonly allowMcpServers: boolean
                readonly allowedHosts: ReadonlyArray<string>
              }
          readonly chatsPerMachine?: number
          readonly sessionsPerEnvironment?: never
        }
      }
      readonly spaces: {
        readonly [x: string]: {
          readonly name: string
          readonly description?: string
          readonly brainScope?: "session" | "space"
          readonly brain?: { readonly provider?: string; readonly machine?: string; readonly environment?: never }
          readonly hand?:
            | { readonly placement: "colocated" }
            | { readonly placement: "remote"; readonly machine: string; readonly environment?: never }
            | { readonly placement: "standard" }
            | { readonly placement: "none" }
          readonly renamedFrom?: ReadonlyArray<string>
          readonly settings?: {
            readonly instructions?: string
            readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
            readonly defaultModels?: {
              readonly image_generation?: { readonly providerId: string; readonly modelId: string }
              readonly image_edit?: { readonly providerId: string; readonly modelId: string }
              readonly video_generation?: { readonly providerId: string; readonly modelId: string }
              readonly video_edit?: { readonly providerId: string; readonly modelId: string }
              readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
              readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
              readonly decisions?: { readonly providerId: string; readonly modelId: string }
              readonly realtime?: { readonly providerId: string; readonly modelId: string }
            }
            readonly steps?: number
            readonly timezone?: string
            readonly permissions?: ReadonlyArray<{
              readonly action: string
              readonly resource: string
              readonly effect: "ask" | "deny"
            }>
            readonly references?: ReadonlyArray<{
              readonly alias: string
              readonly repository: string
              readonly branch?: string
              readonly description: string
            }>
          }
          readonly agents?: {
            readonly [x: string]: {
              readonly description?: string
              readonly isSubagent?: boolean
              readonly settings?: {
                readonly instructions?: string
                readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
                readonly defaultModels?: {
                  readonly image_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly image_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly video_generation?: { readonly providerId: string; readonly modelId: string }
                  readonly video_edit?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
                  readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
                  readonly decisions?: { readonly providerId: string; readonly modelId: string }
                  readonly realtime?: { readonly providerId: string; readonly modelId: string }
                }
                readonly steps?: number
                readonly timezone?: string
                readonly permissions?: ReadonlyArray<{
                  readonly action: string
                  readonly resource: string
                  readonly effect: "ask" | "deny"
                }>
                readonly references?: ReadonlyArray<{
                  readonly alias: string
                  readonly repository: string
                  readonly branch?: string
                  readonly description: string
                }>
              }
              readonly renamedFrom?: ReadonlyArray<string>
            }
          }
          readonly apps?: {
            readonly [x: string]: {
              readonly name: string
              readonly description: string
              readonly icon?: string
              readonly requiredCredentials?: ReadonlyArray<
                | {
                    readonly kind: "env"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "secret"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "oauth_app"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                  }
                | {
                    readonly kind: "text"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly placeholder?: string
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
                | {
                    readonly kind: "select"
                    readonly name: string
                    readonly description?: string
                    readonly optional?: boolean
                    readonly message: string
                    readonly options: readonly [
                      { readonly label: string; readonly value: string; readonly hint?: string },
                      ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                    ]
                    readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                  }
              >
              readonly environment?: {
                readonly packages?: {
                  readonly apt?: ReadonlyArray<string>
                  readonly npm?: ReadonlyArray<string>
                  readonly pip?: ReadonlyArray<string>
                  readonly go?: ReadonlyArray<string>
                }
                readonly buildCommands?: ReadonlyArray<string>
              }
              readonly skills?: {
                readonly [x: string]:
                  | {
                      readonly type: "content"
                      readonly description: string
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly instructions: string
                      readonly files?: { readonly [x: string]: string }
                    }
                  | {
                      readonly type: "upstream"
                      readonly requiredCredentials?: ReadonlyArray<
                        | {
                            readonly kind: "env"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                        | {
                            readonly kind: "oauth_app"
                            readonly name: string
                            readonly description?: string
                            readonly optional?: boolean
                          }
                      >
                      readonly upstream: { readonly url: string; readonly ref?: string; readonly path: string }
                    }
              }
              readonly mcps?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly transport:
                    | { readonly type: "remote"; readonly url: string }
                    | {
                        readonly type: "local"
                        readonly command: readonly [string, ...Array<string>]
                        readonly cwd?: string
                        readonly env?: { readonly [x: string]: string }
                      }
                    | { readonly type: "provider"; readonly provider: string; readonly integration: string }
                    | { readonly type: "managed"; readonly server: string; readonly replaces?: string }
                  readonly auth:
                    | { readonly type: "none" }
                    | {
                        readonly type: "oauth"
                        readonly authorizationEndpoint?: string
                        readonly tokenEndpoint?: string
                        readonly scopes?: ReadonlyArray<string>
                        readonly tokenEndpointAuth: "client_secret_basic" | "client_secret_post" | "none"
                        readonly client?: {
                          readonly clientId: string
                          readonly resource?: string
                          readonly redirectUri?: string
                        }
                      }
                    | { readonly type: "bearer"; readonly credential: string | string }
                    | { readonly type: "header"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "query"; readonly name: string; readonly credential: string | string }
                    | { readonly type: "basic"; readonly username: string | string; readonly password: string | string }
                  readonly timeouts?: {
                    readonly startup?: number
                    readonly catalog?: number
                    readonly execution?: number
                  }
                  readonly requiredCredentials?: ReadonlyArray<
                    | {
                        readonly kind: "env"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "secret"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "oauth_app"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                      }
                    | {
                        readonly kind: "text"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly placeholder?: string
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                    | {
                        readonly kind: "select"
                        readonly name: string
                        readonly description?: string
                        readonly optional?: boolean
                        readonly message: string
                        readonly options: readonly [
                          { readonly label: string; readonly value: string; readonly hint?: string },
                          ...Array<{ readonly label: string; readonly value: string; readonly hint?: string }>,
                        ]
                        readonly when?: { readonly name: string; readonly op: "eq" | "neq"; readonly value: string }
                      }
                  >
                }
              }
              readonly dependsOn?: ReadonlyArray<string>
              readonly webhooks?: {
                readonly [x: string]: {
                  readonly name: string
                  readonly description: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly secret: "ren" | "provider"
                  readonly setup: string
                }
              }
            }
          }
          readonly schedules?: {
            readonly [x: string]: {
              readonly name?: string
              readonly agent?: string
              readonly cron: string
              readonly timeZone: string
              readonly message: string
              readonly until?: string
              readonly enabled?: boolean
            }
          }
          readonly webhooks?: {
            readonly [x: string]:
              | {
                  readonly app: string
                  readonly preset: string
                  readonly agent?: string
                  readonly mode?: "listening" | "live"
                }
              | {
                  readonly name?: string
                  readonly agent?: string
                  readonly message: string
                  readonly signature?:
                    | { readonly kind: "none" }
                    | { readonly kind: "header"; readonly header: string }
                    | {
                        readonly kind: "hmac"
                        readonly header: string
                        readonly encoding: "hex" | "base64"
                        readonly prefix?: string
                      }
                    | { readonly kind: "standard" }
                    | { readonly kind: "stripe" }
                  readonly handshake?: string
                  readonly signedHandshake?: string
                  readonly filter?: string
                  readonly eventId?: string
                  readonly threadKey?: string
                  readonly title?: string
                  readonly mode?: "listening" | "live"
                }
          }
          readonly channels?: {
            readonly [x: string]:
              | {
                  readonly kind: "slack"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
              | {
                  readonly kind: "github"
                  readonly purpose: string
                  readonly agent?: string
                  readonly fallback?: boolean
                  readonly triggers?: { readonly [x: string]: { readonly prompt?: string } }
                }
          }
          readonly memory?: { readonly [x: string]: string }
          readonly factory?: {
            readonly maxHandoffs?: number
            readonly agents: ReadonlyArray<{
              readonly agent: string
              readonly maxRuns?: number
              readonly finish?: true
              readonly to?: ReadonlyArray<{
                readonly agent: string
                readonly max?: number
                readonly else?: string
                readonly start?: "new" | "continue"
              }>
            }>
          }
          readonly uses?: { readonly apps?: ReadonlyArray<string>; readonly agents?: ReadonlyArray<string> }
        }
      }
    }
    readonly bindings: {
      readonly organization: string
      readonly profiles?: {
        readonly [x: string]: { readonly [x: string]: { readonly name: string; readonly allSpaces?: boolean } }
      }
      readonly spaces?: {
        readonly [x: string]: {
          readonly channels?: {
            readonly [x: string]:
              | { readonly kind: "slack"; readonly channelId: string }
              | { readonly kind: "github"; readonly repository: string }
          }
          readonly profiles?: { readonly [x: string]: ReadonlyArray<string> }
          readonly hand?: { readonly device: string; readonly owner: string }
        }
      }
    }
    readonly lock?: { readonly organization: string; readonly resources: { readonly [x: string]: string } } | null
    readonly digest: string
    readonly force?: boolean | null
  }["force"]
}

export type InfraApplyOutput = InfraApplied

export type InsightsQueryInput = {
  readonly spaceId?: {
    readonly spaceId?: string | undefined
    readonly from: string
    readonly to: string
    readonly timezone: string
    readonly groupBy: "none" | "hour" | "day" | "week" | "space" | "member" | "agent" | "model" | "provider"
    readonly userId?: ReadonlyArray<string> | undefined
    readonly agent?: ReadonlyArray<string> | undefined
    readonly model?: ReadonlyArray<string> | undefined
    readonly payer?: ("ren" | "customer") | undefined
    readonly kind?: ("primary" | "compaction" | "title" | "generate") | undefined
    readonly type?: ReadonlyArray<"model.call" | "sandbox.compute" | "api.call"> | undefined
    readonly orderBy: "cost" | "tokens" | "calls" | "sessions" | "tasksDone"
    readonly limit: number
  }["spaceId"]
  readonly from: {
    readonly spaceId?: string | undefined
    readonly from: string
    readonly to: string
    readonly timezone: string
    readonly groupBy: "none" | "hour" | "day" | "week" | "space" | "member" | "agent" | "model" | "provider"
    readonly userId?: ReadonlyArray<string> | undefined
    readonly agent?: ReadonlyArray<string> | undefined
    readonly model?: ReadonlyArray<string> | undefined
    readonly payer?: ("ren" | "customer") | undefined
    readonly kind?: ("primary" | "compaction" | "title" | "generate") | undefined
    readonly type?: ReadonlyArray<"model.call" | "sandbox.compute" | "api.call"> | undefined
    readonly orderBy: "cost" | "tokens" | "calls" | "sessions" | "tasksDone"
    readonly limit: number
  }["from"]
  readonly to: {
    readonly spaceId?: string | undefined
    readonly from: string
    readonly to: string
    readonly timezone: string
    readonly groupBy: "none" | "hour" | "day" | "week" | "space" | "member" | "agent" | "model" | "provider"
    readonly userId?: ReadonlyArray<string> | undefined
    readonly agent?: ReadonlyArray<string> | undefined
    readonly model?: ReadonlyArray<string> | undefined
    readonly payer?: ("ren" | "customer") | undefined
    readonly kind?: ("primary" | "compaction" | "title" | "generate") | undefined
    readonly type?: ReadonlyArray<"model.call" | "sandbox.compute" | "api.call"> | undefined
    readonly orderBy: "cost" | "tokens" | "calls" | "sessions" | "tasksDone"
    readonly limit: number
  }["to"]
  readonly timezone: {
    readonly spaceId?: string | undefined
    readonly from: string
    readonly to: string
    readonly timezone: string
    readonly groupBy: "none" | "hour" | "day" | "week" | "space" | "member" | "agent" | "model" | "provider"
    readonly userId?: ReadonlyArray<string> | undefined
    readonly agent?: ReadonlyArray<string> | undefined
    readonly model?: ReadonlyArray<string> | undefined
    readonly payer?: ("ren" | "customer") | undefined
    readonly kind?: ("primary" | "compaction" | "title" | "generate") | undefined
    readonly type?: ReadonlyArray<"model.call" | "sandbox.compute" | "api.call"> | undefined
    readonly orderBy: "cost" | "tokens" | "calls" | "sessions" | "tasksDone"
    readonly limit: number
  }["timezone"]
  readonly groupBy: {
    readonly spaceId?: string | undefined
    readonly from: string
    readonly to: string
    readonly timezone: string
    readonly groupBy: "none" | "hour" | "day" | "week" | "space" | "member" | "agent" | "model" | "provider"
    readonly userId?: ReadonlyArray<string> | undefined
    readonly agent?: ReadonlyArray<string> | undefined
    readonly model?: ReadonlyArray<string> | undefined
    readonly payer?: ("ren" | "customer") | undefined
    readonly kind?: ("primary" | "compaction" | "title" | "generate") | undefined
    readonly type?: ReadonlyArray<"model.call" | "sandbox.compute" | "api.call"> | undefined
    readonly orderBy: "cost" | "tokens" | "calls" | "sessions" | "tasksDone"
    readonly limit: number
  }["groupBy"]
  readonly userId?: {
    readonly spaceId?: string | undefined
    readonly from: string
    readonly to: string
    readonly timezone: string
    readonly groupBy: "none" | "hour" | "day" | "week" | "space" | "member" | "agent" | "model" | "provider"
    readonly userId?: ReadonlyArray<string> | undefined
    readonly agent?: ReadonlyArray<string> | undefined
    readonly model?: ReadonlyArray<string> | undefined
    readonly payer?: ("ren" | "customer") | undefined
    readonly kind?: ("primary" | "compaction" | "title" | "generate") | undefined
    readonly type?: ReadonlyArray<"model.call" | "sandbox.compute" | "api.call"> | undefined
    readonly orderBy: "cost" | "tokens" | "calls" | "sessions" | "tasksDone"
    readonly limit: number
  }["userId"]
  readonly agent?: {
    readonly spaceId?: string | undefined
    readonly from: string
    readonly to: string
    readonly timezone: string
    readonly groupBy: "none" | "hour" | "day" | "week" | "space" | "member" | "agent" | "model" | "provider"
    readonly userId?: ReadonlyArray<string> | undefined
    readonly agent?: ReadonlyArray<string> | undefined
    readonly model?: ReadonlyArray<string> | undefined
    readonly payer?: ("ren" | "customer") | undefined
    readonly kind?: ("primary" | "compaction" | "title" | "generate") | undefined
    readonly type?: ReadonlyArray<"model.call" | "sandbox.compute" | "api.call"> | undefined
    readonly orderBy: "cost" | "tokens" | "calls" | "sessions" | "tasksDone"
    readonly limit: number
  }["agent"]
  readonly model?: {
    readonly spaceId?: string | undefined
    readonly from: string
    readonly to: string
    readonly timezone: string
    readonly groupBy: "none" | "hour" | "day" | "week" | "space" | "member" | "agent" | "model" | "provider"
    readonly userId?: ReadonlyArray<string> | undefined
    readonly agent?: ReadonlyArray<string> | undefined
    readonly model?: ReadonlyArray<string> | undefined
    readonly payer?: ("ren" | "customer") | undefined
    readonly kind?: ("primary" | "compaction" | "title" | "generate") | undefined
    readonly type?: ReadonlyArray<"model.call" | "sandbox.compute" | "api.call"> | undefined
    readonly orderBy: "cost" | "tokens" | "calls" | "sessions" | "tasksDone"
    readonly limit: number
  }["model"]
  readonly payer?: {
    readonly spaceId?: string | undefined
    readonly from: string
    readonly to: string
    readonly timezone: string
    readonly groupBy: "none" | "hour" | "day" | "week" | "space" | "member" | "agent" | "model" | "provider"
    readonly userId?: ReadonlyArray<string> | undefined
    readonly agent?: ReadonlyArray<string> | undefined
    readonly model?: ReadonlyArray<string> | undefined
    readonly payer?: ("ren" | "customer") | undefined
    readonly kind?: ("primary" | "compaction" | "title" | "generate") | undefined
    readonly type?: ReadonlyArray<"model.call" | "sandbox.compute" | "api.call"> | undefined
    readonly orderBy: "cost" | "tokens" | "calls" | "sessions" | "tasksDone"
    readonly limit: number
  }["payer"]
  readonly kind?: {
    readonly spaceId?: string | undefined
    readonly from: string
    readonly to: string
    readonly timezone: string
    readonly groupBy: "none" | "hour" | "day" | "week" | "space" | "member" | "agent" | "model" | "provider"
    readonly userId?: ReadonlyArray<string> | undefined
    readonly agent?: ReadonlyArray<string> | undefined
    readonly model?: ReadonlyArray<string> | undefined
    readonly payer?: ("ren" | "customer") | undefined
    readonly kind?: ("primary" | "compaction" | "title" | "generate") | undefined
    readonly type?: ReadonlyArray<"model.call" | "sandbox.compute" | "api.call"> | undefined
    readonly orderBy: "cost" | "tokens" | "calls" | "sessions" | "tasksDone"
    readonly limit: number
  }["kind"]
  readonly type?: {
    readonly spaceId?: string | undefined
    readonly from: string
    readonly to: string
    readonly timezone: string
    readonly groupBy: "none" | "hour" | "day" | "week" | "space" | "member" | "agent" | "model" | "provider"
    readonly userId?: ReadonlyArray<string> | undefined
    readonly agent?: ReadonlyArray<string> | undefined
    readonly model?: ReadonlyArray<string> | undefined
    readonly payer?: ("ren" | "customer") | undefined
    readonly kind?: ("primary" | "compaction" | "title" | "generate") | undefined
    readonly type?: ReadonlyArray<"model.call" | "sandbox.compute" | "api.call"> | undefined
    readonly orderBy: "cost" | "tokens" | "calls" | "sessions" | "tasksDone"
    readonly limit: number
  }["type"]
  readonly orderBy: {
    readonly spaceId?: string | undefined
    readonly from: string
    readonly to: string
    readonly timezone: string
    readonly groupBy: "none" | "hour" | "day" | "week" | "space" | "member" | "agent" | "model" | "provider"
    readonly userId?: ReadonlyArray<string> | undefined
    readonly agent?: ReadonlyArray<string> | undefined
    readonly model?: ReadonlyArray<string> | undefined
    readonly payer?: ("ren" | "customer") | undefined
    readonly kind?: ("primary" | "compaction" | "title" | "generate") | undefined
    readonly type?: ReadonlyArray<"model.call" | "sandbox.compute" | "api.call"> | undefined
    readonly orderBy: "cost" | "tokens" | "calls" | "sessions" | "tasksDone"
    readonly limit: number
  }["orderBy"]
  readonly limit: {
    readonly spaceId?: string | undefined
    readonly from: string
    readonly to: string
    readonly timezone: string
    readonly groupBy: "none" | "hour" | "day" | "week" | "space" | "member" | "agent" | "model" | "provider"
    readonly userId?: ReadonlyArray<string> | undefined
    readonly agent?: ReadonlyArray<string> | undefined
    readonly model?: ReadonlyArray<string> | undefined
    readonly payer?: ("ren" | "customer") | undefined
    readonly kind?: ("primary" | "compaction" | "title" | "generate") | undefined
    readonly type?: ReadonlyArray<"model.call" | "sandbox.compute" | "api.call"> | undefined
    readonly orderBy: "cost" | "tokens" | "calls" | "sessions" | "tasksDone"
    readonly limit: number
  }["limit"]
}

export type InsightsQueryOutput = InsightsResult

export type FeedbackReportInput = { readonly message: { readonly message: string }["message"] }

export type FeedbackReportOutput = void
