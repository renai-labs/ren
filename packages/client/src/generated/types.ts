export type JsonValue = null | boolean | number | string | Array<JsonValue> | { [key: string]: JsonValue }

export type HealthStatus = "ok"

export type AuthUserID = string

export type AuthOrganizationID = string

export type InvitationState = "pending" | "expired" | "accepted" | "unavailable" | "invalid"

export type SpaceID = string

export type SpaceKind = "shared" | "private"

export type PrimitiveSlug = string

export type BrainScope = "session" | "space"

export type EnvironmentProviderID = string

export type EnvironmentTemplateID = string

export type SpaceShutdownReport = { finishedAt: string; problems: Array<string> }

export type SpaceMembershipID = string

export type FactoryStartMode = "new" | "continue"

export type SpaceJoinRequestID = string

export type SpaceAssignmentID = string

export type SpaceJoinRequestStatus = "pending" | "approved" | "declined" | "cancelled"

export type SpaceInviteLinkToken = string

export type SpaceInviteLinkState = "joinable" | "member" | "outside" | "invalid"

export type OrganizationInviteLinkID = string

export type OrganizationInviteLinkToken = string

export type OrganizationInviteLinkState = "pending" | "expired" | "revoked" | "invalid"

export type HostNamePattern = string

export type EnvironmentTemplateBuildStatus = "queued" | "building" | "ready" | "failed"

export type EnvironmentTemplateAffectedSpaces = { spaces: Array<{ id: string; name: string }> }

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

export type SessionID = string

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

export type SessionStartingAccess = { status: "starting"; phase: string }

export type SessionFailedAccess = { status: "failed"; reason: string }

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

export type SessionModelVariant = { id: string }

export type ModelsMethod = "key" | "subscription"

export type ModelsPrice = { input: number; output: number; cacheRead?: number; cacheWrite?: number }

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

export type ModelsType = "chat" | "image" | "transcription" | "decision" | "speech" | "realtime" | "video"

export type ModelsModality = "text" | "image" | "pdf" | "audio" | "video"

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

export type GitHostKind = "github"

export type AuthSignInProvider = "google" | "github" | "slack"

export type InfraProfileDeclaration = { name: string; allSpaces?: boolean }

export type ChannelTarget = { kind: "slack"; channelId: string } | { kind: "github"; repository: string }

export type MemoryFiles = { [x: string]: string }

export type InfraSpaceHand =
  | { placement: "colocated" }
  | { placement: "remote"; environment: string }
  | { placement: "none" }

export type InfraLock = { organization: string; resources: { [x: string]: string } }

export type InfraKind =
  | "organization"
  | "environment"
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

export type EnvironmentProviderInfo = {
  id: EnvironmentProviderID
  title: string
  description: string
  configSchema: JsonValue
  canLimitHosts: boolean
  canColocate: boolean
}

export type SpaceBrainMachine = {
  provider: EnvironmentProviderID | null
  environmentTemplateId: EnvironmentTemplateID | null
}

export type SpaceHand =
  | { placement: "colocated" }
  | { placement: "remote"; environmentTemplateId: EnvironmentTemplateID }
  | { placement: "none" }

export type SpaceCompute = { isPending: boolean; shutdown: "running" | null; lastShutdown: SpaceShutdownReport | null }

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

export type EnvironmentTemplateNetworking =
  | { type: "unrestricted" }
  | { type: "limited"; allowPackageManagers: boolean; allowMcpServers: boolean; allowedHosts: Array<HostNamePattern> }

export type ModelTypesDefaults = {
  image_generation?: ModelTypesModelRef
  audio_transcription?: ModelTypesModelRef
  decisions?: ModelTypesModelRef
  audio_speech?: ModelTypesModelRef
  realtime?: ModelTypesModelRef
  video_generation?: ModelTypesModelRef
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

export type TaskActor = { userId: AuthUserID | null; agentId: AgentID | null; sessionId: SessionID | null }

export type ScheduleTarget = "new-chat" | { sessionId: SessionID }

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

export type SessionClientAccess =
  | SessionReadyAccess
  | SessionStartingAccess
  | SessionFailedAccess
  | SessionStoppedAccess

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
  free?: boolean
  description?: string
  defaultEffort?: string
  rank?: number
  featured?: true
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
  free: boolean
  plans?: Array<string> | undefined
  description?: string | undefined
  enabled: boolean
}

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

export type GitHostRepository = { kind: GitHostKind; url: string; name: string; description?: string }

export type AuthSignInProviders = { items: Array<AuthSignInProvider> }

export type InfraPulledBindings = {
  channels?: { [x: PrimitiveSlug]: ChannelTarget }
  profiles?: { [x: PrimitiveSlug]: Array<AppProfileSlug> }
}

export type InfraSpaceBrain = { provider?: EnvironmentProviderID; environment?: string }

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
  image?: string
}

export type EnvironmentProviderInfos = Array<EnvironmentProviderInfo>

export type FactoryEntry = { agentId: string; maxRuns?: number; finish?: true; to?: Array<FactoryEdge> }

export type SpaceMemberInfo = SpaceMemberActive | SpaceMemberPending

export type SpaceJoinRequestPage = { items: Array<SpaceJoinRequestInfo>; page: number; pageSize: number; total: number }

export type OrganizationInviteLinkList = { items: Array<OrganizationInviteLinkInfo> }

export type EnvironmentTemplateInfo = {
  id: EnvironmentTemplateID
  organizationId: AuthOrganizationID
  name: string
  description: string | null
  provider: EnvironmentProviderID
  config: JsonValue
  sessionsPerEnvironment: number
  networking: EnvironmentTemplateNetworking
  buildStatus: EnvironmentTemplateBuildStatus
  image: string | null
  buildError: string | null
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export type EnvironmentTemplateDeclaration = {
  description?: string
  provider: EnvironmentProviderID
  config: JsonValue
  sessionsPerEnvironment?: number
  networking?: EnvironmentTemplateNetworking
}

export type PermissionRuleList = Array<PermissionRule>

export type ReferenceList = Array<ReferenceInfo>

export type FileSystemPage = {
  entries: Array<FileSystemEntry>
  cursor: string | null
  actions: Array<FileSystemAction>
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

export type SessionPage = { items: Array<SessionInfo>; page: number; pageSize: number; total: number }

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

export type FactoryInfo = { maxHandoffs?: number; agents: Array<FactoryEntry> }

export type SpaceMemberPage = { items: Array<SpaceMemberInfo>; page: number; pageSize: number; total: number }

export type EnvironmentTemplatePage = {
  items: Array<EnvironmentTemplateInfo>
  page: number
  pageSize: number
  total: number
}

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
  canManage: boolean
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
    environments: { [x: string]: EnvironmentTemplateDeclaration }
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

export type TooLargeError = { readonly _tag: "TooLargeError"; readonly message: string }
export const isTooLargeError = (value: unknown): value is TooLargeError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "TooLargeError"

export type HealthGetOutput = HealthInfo

export type MeGetOutput = AuthMe

export type MeRequestDeletionOutput = void

type InvitationPreviewParams = { readonly id: string }

export type InvitationPreviewInput = { readonly id: InvitationPreviewParams["id"] }

export type InvitationPreviewOutput = InvitationPreview

type SpaceListQuery = {
  readonly joined?: boolean | undefined
  readonly kind?: ("shared" | "private") | undefined
  readonly page: number
  readonly pageSize: number
}

export type SpaceListInput = {
  readonly joined?: SpaceListQuery["joined"]
  readonly kind?: SpaceListQuery["kind"]
  readonly page: SpaceListQuery["page"]
  readonly pageSize: SpaceListQuery["pageSize"]
}

export type SpaceListOutput = SpacePage

type SpaceGetParams = { readonly idOrSlug: string }

export type SpaceGetInput = { readonly idOrSlug: SpaceGetParams["idOrSlug"] }

export type SpaceGetOutput = SpaceInfo

type SpaceCreatePayload = {
  readonly name: string
  readonly slug?: string | undefined
  readonly description?: string | undefined
}

export type SpaceCreateInput = {
  readonly name: SpaceCreatePayload["name"]
  readonly slug?: SpaceCreatePayload["slug"]
  readonly description?: SpaceCreatePayload["description"]
}

export type SpaceCreateOutput = SpaceInfo

type SpaceUpdateParams = { readonly id: string }

type SpaceUpdatePayload = {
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
  readonly brain?: { readonly provider: string | null; readonly environmentTemplateId: string | null } | null
  readonly hand?:
    | (
        | { readonly placement: "colocated" }
        | { readonly placement: "remote"; readonly environmentTemplateId: string }
        | { readonly placement: "none" }
      )
    | null
}

export type SpaceUpdateInput = {
  readonly id: SpaceUpdateParams["id"]
  readonly factory?: SpaceUpdatePayload["factory"]
  readonly name?: SpaceUpdatePayload["name"]
  readonly description?: SpaceUpdatePayload["description"]
  readonly icon?: SpaceUpdatePayload["icon"]
  readonly brainScope?: SpaceUpdatePayload["brainScope"]
  readonly brain?: SpaceUpdatePayload["brain"]
  readonly hand?: SpaceUpdatePayload["hand"]
}

export type SpaceUpdateOutput = SpaceInfo

type SpaceArchiveParams = { readonly id: string }

export type SpaceArchiveInput = { readonly id: SpaceArchiveParams["id"] }

export type SpaceArchiveOutput = SpaceInfo

type SpaceShutdownParams = { readonly id: string }

export type SpaceShutdownInput = { readonly id: SpaceShutdownParams["id"] }

export type SpaceShutdownOutput = SpaceInfo

type SpaceMemberListQuery = {
  readonly spaceId?: string | undefined
  readonly userId?: string | undefined
  readonly status?: ("active" | "pending") | undefined
  readonly page: number
  readonly pageSize: number
}

export type SpaceMemberListInput = {
  readonly spaceId?: SpaceMemberListQuery["spaceId"]
  readonly userId?: SpaceMemberListQuery["userId"]
  readonly status?: SpaceMemberListQuery["status"]
  readonly page: SpaceMemberListQuery["page"]
  readonly pageSize: SpaceMemberListQuery["pageSize"]
}

export type SpaceMemberListOutput = SpaceMemberPage

export type SpaceMemberCreateInput = {
  readonly payload:
    | { readonly spaceId: string; readonly userId: string }
    | { readonly spaceId: string; readonly email: string }
}

export type SpaceMemberCreateOutput = SpaceMemberInfo

type SpaceMemberArchiveParams = { readonly id: string | string }

export type SpaceMemberArchiveInput = { readonly id: SpaceMemberArchiveParams["id"] }

export type SpaceMemberArchiveOutput = SpaceMemberInfo

type SpaceJoinRequestListQuery = {
  readonly spaceId?: string | undefined
  readonly status?: ("pending" | "approved" | "declined" | "cancelled") | undefined
  readonly page: number
  readonly pageSize: number
}

export type SpaceJoinRequestListInput = {
  readonly spaceId?: SpaceJoinRequestListQuery["spaceId"]
  readonly status?: SpaceJoinRequestListQuery["status"]
  readonly page: SpaceJoinRequestListQuery["page"]
  readonly pageSize: SpaceJoinRequestListQuery["pageSize"]
}

export type SpaceJoinRequestListOutput = SpaceJoinRequestPage

type SpaceJoinRequestCreatePayload = { readonly spaceId: string; readonly note?: string | undefined }

export type SpaceJoinRequestCreateInput = {
  readonly spaceId: SpaceJoinRequestCreatePayload["spaceId"]
  readonly note?: SpaceJoinRequestCreatePayload["note"]
}

export type SpaceJoinRequestCreateOutput = SpaceJoinRequestInfo

type SpaceJoinRequestApproveParams = { readonly id: string }

export type SpaceJoinRequestApproveInput = { readonly id: SpaceJoinRequestApproveParams["id"] }

export type SpaceJoinRequestApproveOutput = SpaceJoinRequestInfo

type SpaceJoinRequestDeclineParams = { readonly id: string }

export type SpaceJoinRequestDeclineInput = { readonly id: SpaceJoinRequestDeclineParams["id"] }

export type SpaceJoinRequestDeclineOutput = SpaceJoinRequestInfo

type SpaceJoinRequestCancelParams = { readonly id: string }

export type SpaceJoinRequestCancelInput = { readonly id: SpaceJoinRequestCancelParams["id"] }

export type SpaceJoinRequestCancelOutput = SpaceJoinRequestInfo

type SpaceInviteLinkGetParams = { readonly id: string }

export type SpaceInviteLinkGetInput = { readonly id: SpaceInviteLinkGetParams["id"] }

export type SpaceInviteLinkGetOutput = SpaceInviteLinkInfo

type SpaceInviteLinkResetParams = { readonly id: string }

export type SpaceInviteLinkResetInput = { readonly id: SpaceInviteLinkResetParams["id"] }

export type SpaceInviteLinkResetOutput = SpaceInviteLinkInfo

type JoinLinkPreviewParams = { readonly token: string }

export type JoinLinkPreviewInput = { readonly token: JoinLinkPreviewParams["token"] }

export type JoinLinkPreviewOutput = SpaceInviteLinkPreview

type JoinLinkAcceptParams = { readonly token: string }

export type JoinLinkAcceptInput = { readonly token: JoinLinkAcceptParams["token"] }

export type JoinLinkAcceptOutput = SpaceInviteLinkJoined

type OrganizationInviteLinkCreatePayload = {
  readonly spaceIds: ReadonlyArray<string>
  readonly expiresIn: "1d" | "7d" | "30d"
}

export type OrganizationInviteLinkCreateInput = {
  readonly spaceIds: OrganizationInviteLinkCreatePayload["spaceIds"]
  readonly expiresIn: OrganizationInviteLinkCreatePayload["expiresIn"]
}

export type OrganizationInviteLinkCreateOutput = OrganizationInviteLinkInfo

export type OrganizationInviteLinkListOutput = OrganizationInviteLinkList

type OrganizationInviteLinkRevokeParams = { readonly id: string }

export type OrganizationInviteLinkRevokeInput = { readonly id: OrganizationInviteLinkRevokeParams["id"] }

export type OrganizationInviteLinkRevokeOutput = void

type OrganizationJoinLinkPreviewParams = { readonly token: string }

export type OrganizationJoinLinkPreviewInput = { readonly token: OrganizationJoinLinkPreviewParams["token"] }

export type OrganizationJoinLinkPreviewOutput = OrganizationInviteLinkPreview

type OrganizationJoinLinkAcceptParams = { readonly token: string }

export type OrganizationJoinLinkAcceptInput = { readonly token: OrganizationJoinLinkAcceptParams["token"] }

export type OrganizationJoinLinkAcceptOutput = OrganizationInviteLinkJoined

type EnvironmentTemplateListQuery = { readonly page: number; readonly pageSize: number }

export type EnvironmentTemplateListInput = {
  readonly page: EnvironmentTemplateListQuery["page"]
  readonly pageSize: EnvironmentTemplateListQuery["pageSize"]
}

export type EnvironmentTemplateListOutput = EnvironmentTemplatePage

type EnvironmentTemplateGetParams = { readonly idOrSlug: string }

export type EnvironmentTemplateGetInput = { readonly idOrSlug: EnvironmentTemplateGetParams["idOrSlug"] }

export type EnvironmentTemplateGetOutput = EnvironmentTemplateInfo

type EnvironmentTemplateCreatePayload = {
  readonly name: string
  readonly description?: string | null
  readonly provider: string
  readonly config: JsonValue
  readonly sessionsPerEnvironment?: number
  readonly networking?:
    | { readonly type: "unrestricted" }
    | {
        readonly type: "limited"
        readonly allowPackageManagers: boolean
        readonly allowMcpServers: boolean
        readonly allowedHosts: ReadonlyArray<string>
      }
}

export type EnvironmentTemplateCreateInput = {
  readonly name: EnvironmentTemplateCreatePayload["name"]
  readonly description?: EnvironmentTemplateCreatePayload["description"]
  readonly provider: EnvironmentTemplateCreatePayload["provider"]
  readonly config: EnvironmentTemplateCreatePayload["config"]
  readonly sessionsPerEnvironment: EnvironmentTemplateCreatePayload["sessionsPerEnvironment"]
  readonly networking: EnvironmentTemplateCreatePayload["networking"]
}

export type EnvironmentTemplateCreateOutput = EnvironmentTemplateInfo

type EnvironmentTemplateUpdateParams = { readonly id: string }

type EnvironmentTemplateUpdatePayload = {
  readonly name?: string | undefined
  readonly description?: string | null | undefined
  readonly config?: JsonValue | undefined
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
}

export type EnvironmentTemplateUpdateInput = {
  readonly id: EnvironmentTemplateUpdateParams["id"]
  readonly name?: EnvironmentTemplateUpdatePayload["name"]
  readonly description?: EnvironmentTemplateUpdatePayload["description"]
  readonly config?: EnvironmentTemplateUpdatePayload["config"]
  readonly sessionsPerEnvironment?: EnvironmentTemplateUpdatePayload["sessionsPerEnvironment"]
  readonly networking?: EnvironmentTemplateUpdatePayload["networking"]
}

export type EnvironmentTemplateUpdateOutput = EnvironmentTemplateInfo

type EnvironmentTemplateArchiveParams = { readonly id: string }

export type EnvironmentTemplateArchiveInput = { readonly id: EnvironmentTemplateArchiveParams["id"] }

export type EnvironmentTemplateArchiveOutput = EnvironmentTemplateInfo

type EnvironmentTemplateRetryBuildParams = { readonly id: string }

export type EnvironmentTemplateRetryBuildInput = { readonly id: EnvironmentTemplateRetryBuildParams["id"] }

export type EnvironmentTemplateRetryBuildOutput = EnvironmentTemplateInfo

type EnvironmentTemplateAffectedSpacesParams = { readonly id: string }

export type EnvironmentTemplateAffectedSpacesInput = { readonly id: EnvironmentTemplateAffectedSpacesParams["id"] }

export type EnvironmentTemplateAffectedSpacesOutput = EnvironmentTemplateAffectedSpaces

export type EnvironmentProviderListOutput = EnvironmentProviderInfos

export type EnvironmentProviderBrainsOutput = EnvironmentProviderInfos

type SpaceSettingsGetParams = { readonly idOrSlug: string }

export type SpaceSettingsGetInput = { readonly idOrSlug: SpaceSettingsGetParams["idOrSlug"] }

export type SpaceSettingsGetOutput = SpaceSettingsInfo

type SpaceSettingsUpdateParams = { readonly id: string }

type SpaceSettingsUpdatePayload = {
  readonly settings: {
    readonly instructions?: string
    readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
    readonly defaultModels?: {
      readonly image_generation?: { readonly providerId: string; readonly modelId: string }
      readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
      readonly decisions?: { readonly providerId: string; readonly modelId: string }
      readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
      readonly realtime?: { readonly providerId: string; readonly modelId: string }
      readonly video_generation?: { readonly providerId: string; readonly modelId: string }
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

export type SpaceSettingsUpdateInput = {
  readonly id: SpaceSettingsUpdateParams["id"]
  readonly settings: SpaceSettingsUpdatePayload["settings"]
}

export type SpaceSettingsUpdateOutput = SpaceSettingsInfo

type OrganizationSettingsGetParams = { readonly idOrSlug: string }

export type OrganizationSettingsGetInput = { readonly idOrSlug: OrganizationSettingsGetParams["idOrSlug"] }

export type OrganizationSettingsGetOutput = OrganizationSettingsInfo

type OrganizationSettingsUpdateParams = { readonly id: string }

type OrganizationSettingsUpdatePayload = {
  readonly settings: {
    readonly instructions?: string
    readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
    readonly defaultModels?: {
      readonly image_generation?: { readonly providerId: string; readonly modelId: string }
      readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
      readonly decisions?: { readonly providerId: string; readonly modelId: string }
      readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
      readonly realtime?: { readonly providerId: string; readonly modelId: string }
      readonly video_generation?: { readonly providerId: string; readonly modelId: string }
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

export type OrganizationSettingsUpdateInput = {
  readonly id: OrganizationSettingsUpdateParams["id"]
  readonly settings: OrganizationSettingsUpdatePayload["settings"]
}

export type OrganizationSettingsUpdateOutput = OrganizationSettingsInfo

type MemoryListQuery = { readonly spaceId?: string | undefined; readonly prefix?: string | undefined }

export type MemoryListInput = {
  readonly spaceId?: MemoryListQuery["spaceId"]
  readonly prefix?: MemoryListQuery["prefix"]
}

export type MemoryListOutput = Array<MemoryPath>

type MemoryReadQuery = { readonly spaceId?: string | undefined; readonly path: string }

export type MemoryReadInput = { readonly spaceId?: MemoryReadQuery["spaceId"]; readonly path: MemoryReadQuery["path"] }

export type MemoryReadOutput = MemoryFile

type MemoryWritePayload = {
  readonly spaceId?: string | null
  readonly path: string
  readonly content: string
  readonly mode?: "create" | "replace" | null
}

export type MemoryWriteInput = {
  readonly spaceId?: MemoryWritePayload["spaceId"]
  readonly path: MemoryWritePayload["path"]
  readonly content: MemoryWritePayload["content"]
  readonly mode?: MemoryWritePayload["mode"]
}

export type MemoryWriteOutput = void

type MemoryEditPayload = {
  readonly spaceId?: string | undefined
  readonly path: string
  readonly oldString: string
  readonly newString: string
  readonly replaceAll?: boolean | undefined
}

export type MemoryEditInput = {
  readonly spaceId?: MemoryEditPayload["spaceId"]
  readonly path: MemoryEditPayload["path"]
  readonly oldString: MemoryEditPayload["oldString"]
  readonly newString: MemoryEditPayload["newString"]
  readonly replaceAll?: MemoryEditPayload["replaceAll"]
}

export type MemoryEditOutput = MemoryFile

type MemoryDeleteQuery = { readonly spaceId?: string | undefined; readonly path: string }

export type MemoryDeleteInput = {
  readonly spaceId?: MemoryDeleteQuery["spaceId"]
  readonly path: MemoryDeleteQuery["path"]
}

export type MemoryDeleteOutput = void

type DriveStartUploadPayload = { readonly spaceId?: string | null; readonly path: string; readonly size: number }

export type DriveStartUploadInput = {
  readonly spaceId?: DriveStartUploadPayload["spaceId"]
  readonly path: DriveStartUploadPayload["path"]
  readonly size: DriveStartUploadPayload["size"]
}

export type DriveStartUploadOutput = WriteResultUpload

type DriveDownloadQuery = {
  readonly spaceId?: string | undefined
  readonly path: string
  readonly disposition?: ("attachment" | "inline") | undefined
}

export type DriveDownloadInput = {
  readonly spaceId?: DriveDownloadQuery["spaceId"]
  readonly path: DriveDownloadQuery["path"]
  readonly disposition?: DriveDownloadQuery["disposition"]
}

export type DriveDownloadOutput = DriveLink

export type IconUploadInput = { readonly payload: Blob | Uint8Array }

export type IconUploadOutput = ResourceIconUpload

type FilesListQuery = {
  readonly source: "drive" | "memory"
  readonly spaceId?: string | undefined
  readonly folder?: string | undefined
  readonly cursor?: string | undefined
}

export type FilesListInput = {
  readonly source: FilesListQuery["source"]
  readonly spaceId?: FilesListQuery["spaceId"]
  readonly folder?: FilesListQuery["folder"]
  readonly cursor?: FilesListQuery["cursor"]
}

export type FilesListOutput = FileSystemPage

type FilesReadQuery = {
  readonly source: "drive" | "memory"
  readonly spaceId?: string | undefined
  readonly path: string
}

export type FilesReadInput = {
  readonly source: FilesReadQuery["source"]
  readonly spaceId?: FilesReadQuery["spaceId"]
  readonly path: FilesReadQuery["path"]
}

export type FilesReadOutput = FileSystemContent

type FilesDeleteQuery = {
  readonly source: "drive" | "memory"
  readonly spaceId?: string | undefined
  readonly path: string
}

export type FilesDeleteInput = {
  readonly source: FilesDeleteQuery["source"]
  readonly spaceId?: FilesDeleteQuery["spaceId"]
  readonly path: FilesDeleteQuery["path"]
}

export type FilesDeleteOutput = void

type AgentListQuery = {
  readonly spaceId?: string | undefined
  readonly isSubagent?: boolean | undefined
  readonly page: number
  readonly pageSize: number
}

export type AgentListInput = {
  readonly spaceId?: AgentListQuery["spaceId"]
  readonly isSubagent?: AgentListQuery["isSubagent"]
  readonly page: AgentListQuery["page"]
  readonly pageSize: AgentListQuery["pageSize"]
}

export type AgentListOutput = AgentPage

type AgentGetParams = { readonly idOrSlug: string }

export type AgentGetInput = { readonly idOrSlug: AgentGetParams["idOrSlug"] }

export type AgentGetOutput = AgentInfo

type AgentCreatePayload = {
  readonly ownerSpaceId: string
  readonly name: string
  readonly description?: string | null
  readonly isSubagent?: boolean
  readonly settings?: {
    readonly instructions?: string
    readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
    readonly defaultModels?: {
      readonly image_generation?: { readonly providerId: string; readonly modelId: string }
      readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
      readonly decisions?: { readonly providerId: string; readonly modelId: string }
      readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
      readonly realtime?: { readonly providerId: string; readonly modelId: string }
      readonly video_generation?: { readonly providerId: string; readonly modelId: string }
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

export type AgentCreateInput = {
  readonly ownerSpaceId: AgentCreatePayload["ownerSpaceId"]
  readonly name: AgentCreatePayload["name"]
  readonly description?: AgentCreatePayload["description"]
  readonly isSubagent: AgentCreatePayload["isSubagent"]
  readonly settings: AgentCreatePayload["settings"]
}

export type AgentCreateOutput = AgentInfo

type AgentUpdateParams = { readonly id: string }

type AgentUpdatePayload = {
  readonly name?: string | null
  readonly description?: string | null | null
  readonly icon?: string | null | null
  readonly isSubagent?: boolean | null
  readonly settings?: {
    readonly instructions?: string
    readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
    readonly defaultModels?: {
      readonly image_generation?: { readonly providerId: string; readonly modelId: string }
      readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
      readonly decisions?: { readonly providerId: string; readonly modelId: string }
      readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
      readonly realtime?: { readonly providerId: string; readonly modelId: string }
      readonly video_generation?: { readonly providerId: string; readonly modelId: string }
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
}

export type AgentUpdateInput = {
  readonly id: AgentUpdateParams["id"]
  readonly name?: AgentUpdatePayload["name"]
  readonly description?: AgentUpdatePayload["description"]
  readonly icon?: AgentUpdatePayload["icon"]
  readonly isSubagent?: AgentUpdatePayload["isSubagent"]
  readonly settings?: AgentUpdatePayload["settings"]
}

export type AgentUpdateOutput = AgentInfo

type AgentArchiveParams = { readonly id: string }

export type AgentArchiveInput = { readonly id: AgentArchiveParams["id"] }

export type AgentArchiveOutput = AgentInfo

type AgentTransferOwnershipParams = { readonly id: string }

type AgentTransferOwnershipPayload = { readonly spaceId: string }

export type AgentTransferOwnershipInput = {
  readonly id: AgentTransferOwnershipParams["id"]
  readonly spaceId: AgentTransferOwnershipPayload["spaceId"]
}

export type AgentTransferOwnershipOutput = AgentInfo

type AppListQuery = {
  readonly spaceId?: string | undefined
  readonly connected?: boolean | undefined
  readonly page: number
  readonly pageSize: number
}

export type AppListInput = {
  readonly spaceId?: AppListQuery["spaceId"]
  readonly connected?: AppListQuery["connected"]
  readonly page: AppListQuery["page"]
  readonly pageSize: AppListQuery["pageSize"]
}

export type AppListOutput = AppPage

type AppGetParams = { readonly idOrSlug: string }

export type AppGetInput = { readonly idOrSlug: AppGetParams["idOrSlug"] }

export type AppGetOutput = AppInfo

type AppCreatePayload = {
  readonly name: string
  readonly description: string
  readonly icon?: string | null
  readonly requiredCredentials?: ReadonlyArray<
    | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
    | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
    | { readonly kind: "oauth_app"; readonly name: string; readonly description?: string; readonly optional?: boolean }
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
}

export type AppCreateInput = {
  readonly name: AppCreatePayload["name"]
  readonly description: AppCreatePayload["description"]
  readonly icon?: AppCreatePayload["icon"]
  readonly requiredCredentials: AppCreatePayload["requiredCredentials"]
  readonly environment?: AppCreatePayload["environment"]
  readonly skills: AppCreatePayload["skills"]
  readonly mcps: AppCreatePayload["mcps"]
  readonly dependsOn: AppCreatePayload["dependsOn"]
  readonly webhooks: AppCreatePayload["webhooks"]
  readonly slug: AppCreatePayload["slug"]
  readonly ownerSpaceId: AppCreatePayload["ownerSpaceId"]
}

export type AppCreateOutput = AppInfo

type AppUpdateParams = { readonly id: string }

type AppUpdatePayload = {
  readonly requiredCredentials?: ReadonlyArray<
    | { readonly kind: "env"; readonly name: string; readonly description?: string; readonly optional?: boolean }
    | { readonly kind: "secret"; readonly name: string; readonly description?: string; readonly optional?: boolean }
    | { readonly kind: "oauth_app"; readonly name: string; readonly description?: string; readonly optional?: boolean }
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
}

export type AppUpdateInput = {
  readonly id: AppUpdateParams["id"]
  readonly requiredCredentials: AppUpdatePayload["requiredCredentials"]
  readonly environment?: AppUpdatePayload["environment"]
  readonly skills: AppUpdatePayload["skills"]
  readonly mcps: AppUpdatePayload["mcps"]
  readonly dependsOn: AppUpdatePayload["dependsOn"]
  readonly webhooks: AppUpdatePayload["webhooks"]
  readonly name?: AppUpdatePayload["name"]
  readonly description?: AppUpdatePayload["description"]
  readonly icon?: AppUpdatePayload["icon"]
  readonly expectedRevision: AppUpdatePayload["expectedRevision"]
}

export type AppUpdateOutput = AppInfo

type AppArchiveParams = { readonly id: string }

export type AppArchiveInput = { readonly id: AppArchiveParams["id"] }

export type AppArchiveOutput = AppInfo

type AppTransferOwnershipParams = { readonly id: string }

type AppTransferOwnershipPayload = { readonly spaceId: string }

export type AppTransferOwnershipInput = {
  readonly id: AppTransferOwnershipParams["id"]
  readonly spaceId: AppTransferOwnershipPayload["spaceId"]
}

export type AppTransferOwnershipOutput = AppInfo

type AppSkillsGetParams = { readonly idOrSlug: string }

export type AppSkillsGetInput = { readonly idOrSlug: AppSkillsGetParams["idOrSlug"] }

export type AppSkillsGetOutput = AppSkills

type AppProfileListQuery = {
  readonly appId?: string | undefined
  readonly spaceId?: string | undefined
  readonly page: number
  readonly pageSize: number
}

export type AppProfileListInput = {
  readonly appId?: AppProfileListQuery["appId"]
  readonly spaceId?: AppProfileListQuery["spaceId"]
  readonly page: AppProfileListQuery["page"]
  readonly pageSize: AppProfileListQuery["pageSize"]
}

export type AppProfileListOutput = AppProfilePage

type AppProfileGetParams = { readonly idOrSlug: string }

export type AppProfileGetInput = { readonly idOrSlug: AppProfileGetParams["idOrSlug"] }

export type AppProfileGetOutput = AppProfileInfo

type AppProfileCreatePayload = {
  readonly appId: string
  readonly name: string
  readonly slug: string
  readonly kind: "shared" | "private"
  readonly allSpaces?: boolean | undefined
  readonly spaceIds?: ReadonlyArray<string> | undefined
  readonly links?: ReadonlyArray<{ readonly appId: string; readonly profileId: string }> | undefined
}

export type AppProfileCreateInput = {
  readonly appId: AppProfileCreatePayload["appId"]
  readonly name: AppProfileCreatePayload["name"]
  readonly slug: AppProfileCreatePayload["slug"]
  readonly kind: AppProfileCreatePayload["kind"]
  readonly allSpaces?: AppProfileCreatePayload["allSpaces"]
  readonly spaceIds?: AppProfileCreatePayload["spaceIds"]
  readonly links?: AppProfileCreatePayload["links"]
}

export type AppProfileCreateOutput = AppProfileInfo

type AppProfileUpdateParams = { readonly id: string }

type AppProfileUpdatePayload = { readonly name?: string | undefined }

export type AppProfileUpdateInput = {
  readonly id: AppProfileUpdateParams["id"]
  readonly name?: AppProfileUpdatePayload["name"]
}

export type AppProfileUpdateOutput = AppProfileInfo

type AppProfileAccessParams = { readonly id: string }

type AppProfileAccessPayload = {
  readonly add?: ReadonlyArray<string> | undefined
  readonly remove?: ReadonlyArray<string> | undefined
  readonly allSpaces?: boolean | undefined
}

export type AppProfileAccessInput = {
  readonly id: AppProfileAccessParams["id"]
  readonly add?: AppProfileAccessPayload["add"]
  readonly remove?: AppProfileAccessPayload["remove"]
  readonly allSpaces?: AppProfileAccessPayload["allSpaces"]
}

export type AppProfileAccessOutput = AppProfileInfo

type AppProfileLinkParams = { readonly id: string }

type AppProfileLinkPayload = { readonly appId: string; readonly profileId: string | null }

export type AppProfileLinkInput = {
  readonly id: AppProfileLinkParams["id"]
  readonly appId: AppProfileLinkPayload["appId"]
  readonly profileId: AppProfileLinkPayload["profileId"]
}

export type AppProfileLinkOutput = AppProfileInfo

type AppProfilePromoteParams = { readonly id: string }

type AppProfilePromotePayload = { readonly spaceId: string }

export type AppProfilePromoteInput = {
  readonly id: AppProfilePromoteParams["id"]
  readonly spaceId: AppProfilePromotePayload["spaceId"]
}

export type AppProfilePromoteOutput = AppProfileInfo

type AppProfileReachAppProfileDeleteParams = { readonly id: string }

export type AppProfileReachAppProfileDeleteInput = { readonly id: AppProfileReachAppProfileDeleteParams["id"] }

export type AppProfileReachAppProfileDeleteOutput = AppProfileInfo

type AppProfileReachSessionProfilesParams = { readonly id: string }

export type AppProfileReachSessionProfilesInput = { readonly id: AppProfileReachSessionProfilesParams["id"] }

export type AppProfileReachSessionProfilesOutput = AppProfileReach

type AppProfileReachSpaceProfilesParams = { readonly id: string }

export type AppProfileReachSpaceProfilesInput = { readonly id: AppProfileReachSpaceProfilesParams["id"] }

export type AppProfileReachSpaceProfilesOutput = AppProfileReach

type AppProfileReachAppRequestConnectParams = { readonly app: string }

export type AppProfileReachAppRequestConnectInput = { readonly app: AppProfileReachAppRequestConnectParams["app"] }

export type AppProfileReachAppRequestConnectOutput = AppProfileConnect

type AppRegistryListQuery = {
  readonly search?: string | undefined
  readonly category?: string | undefined
  readonly slugs?: ReadonlyArray<string> | undefined
  readonly page: number
  readonly pageSize: number
}

export type AppRegistryListInput = {
  readonly search?: AppRegistryListQuery["search"]
  readonly category?: AppRegistryListQuery["category"]
  readonly slugs?: AppRegistryListQuery["slugs"]
  readonly page: AppRegistryListQuery["page"]
  readonly pageSize: AppRegistryListQuery["pageSize"]
}

export type AppRegistryListOutput = AppRegistryPage

type AppRegistryGetParams = { readonly idOrSlug: string }

export type AppRegistryGetInput = { readonly idOrSlug: AppRegistryGetParams["idOrSlug"] }

export type AppRegistryGetOutput = AppRegistryInfo

type AppToolsGetParams = { readonly idOrSlug: string }

export type AppToolsGetInput = { readonly idOrSlug: AppToolsGetParams["idOrSlug"] }

export type AppToolsGetOutput = AppListingTools

type McpInspectMcpInspectPayload = { readonly url: string }

export type McpInspectMcpInspectInput = { readonly url: McpInspectMcpInspectPayload["url"] }

export type McpInspectMcpInspectOutput = McpInspectionResult

type AgentMembershipListQuery = {
  readonly spaceId?: string | undefined
  readonly agentId?: string | undefined
  readonly page: number
  readonly pageSize: number
}

export type AgentMembershipListInput = {
  readonly spaceId?: AgentMembershipListQuery["spaceId"]
  readonly agentId?: AgentMembershipListQuery["agentId"]
  readonly page: AgentMembershipListQuery["page"]
  readonly pageSize: AgentMembershipListQuery["pageSize"]
}

export type AgentMembershipListOutput = AgentMembershipPage

type AgentMembershipCreatePayload = { readonly spaceId: string; readonly agentId: string }

export type AgentMembershipCreateInput = {
  readonly spaceId: AgentMembershipCreatePayload["spaceId"]
  readonly agentId: AgentMembershipCreatePayload["agentId"]
}

export type AgentMembershipCreateOutput = AgentMembershipInfo

type AgentMembershipArchiveParams = { readonly id: string }

export type AgentMembershipArchiveInput = { readonly id: AgentMembershipArchiveParams["id"] }

export type AgentMembershipArchiveOutput = AgentMembershipInfo

type SessionListQuery = {
  readonly spaceId?: ReadonlyArray<string> | undefined
  readonly createdBy?: ReadonlyArray<string> | undefined
  readonly agentId?: ReadonlyArray<string> | undefined
  readonly origin?: ReadonlyArray<"chat" | "task" | "schedule" | "webhook" | "slack" | "linear" | "github"> | undefined
  readonly status?: ("idle" | "busy") | undefined
  readonly search?: string | undefined
  readonly archived?: boolean | undefined
  readonly orderBy?: ("updated" | "created") | undefined
  readonly from?: string | undefined
  readonly to?: string | undefined
  readonly page: number
  readonly pageSize: number
}

export type SessionListInput = {
  readonly spaceId?: SessionListQuery["spaceId"]
  readonly createdBy?: SessionListQuery["createdBy"]
  readonly agentId?: SessionListQuery["agentId"]
  readonly origin?: SessionListQuery["origin"]
  readonly status?: SessionListQuery["status"]
  readonly search?: SessionListQuery["search"]
  readonly archived?: SessionListQuery["archived"]
  readonly orderBy?: SessionListQuery["orderBy"]
  readonly from?: SessionListQuery["from"]
  readonly to?: SessionListQuery["to"]
  readonly page: SessionListQuery["page"]
  readonly pageSize: SessionListQuery["pageSize"]
}

export type SessionListOutput = SessionPage

type SessionGetParams = { readonly idOrSlug: string }

export type SessionGetInput = { readonly idOrSlug: SessionGetParams["idOrSlug"] }

export type SessionGetOutput = SessionInfo

type SessionCreatePayload = {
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
    readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
    readonly decisions?: { readonly providerId: string; readonly modelId: string }
    readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
    readonly realtime?: { readonly providerId: string; readonly modelId: string }
    readonly video_generation?: { readonly providerId: string; readonly modelId: string }
  } | null
  readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null
}

export type SessionCreateInput = {
  readonly id: SessionCreatePayload["id"]
  readonly spaceId: SessionCreatePayload["spaceId"]
  readonly message?: SessionCreatePayload["message"]
  readonly agentId?: SessionCreatePayload["agentId"]
  readonly defaultModels?: SessionCreatePayload["defaultModels"]
  readonly model?: SessionCreatePayload["model"]
}

export type SessionCreateOutput = SessionInfo

type SessionArchiveParams = { readonly id: string }

export type SessionArchiveInput = { readonly id: SessionArchiveParams["id"] }

export type SessionArchiveOutput = SessionInfo

type ChatAccessParams = { readonly id: string }

type ChatAccessQuery = { readonly unreachable?: "true" | "false" | undefined }

export type ChatAccessInput = {
  readonly id: ChatAccessParams["id"]
  readonly unreachable?: ChatAccessQuery["unreachable"]
}

export type ChatAccessOutput = SessionClientAccess

type ChatMessagesParams = { readonly id: string }

type ChatMessagesQuery = { readonly limit?: number | undefined; readonly cursor?: string | undefined }

export type ChatMessagesInput = {
  readonly id: ChatMessagesParams["id"]
  readonly limit?: ChatMessagesQuery["limit"]
  readonly cursor?: ChatMessagesQuery["cursor"]
}

export type ChatMessagesOutput = SessionMessagePage

type ChatRetryParams = { readonly id: string }

type ChatRetryPayload = {
  readonly message?: {
    readonly id: string
    readonly text: string
    readonly files?: ReadonlyArray<{ readonly path: string; readonly name: string }>
  } | null
}

export type ChatRetryInput = { readonly id: ChatRetryParams["id"]; readonly message?: ChatRetryPayload["message"] }

export type ChatRetryOutput = void

type ChatPrepareParams = { readonly id: string }

export type ChatPrepareInput = { readonly id: ChatPrepareParams["id"] }

export type ChatPrepareOutput = void

type ChatModelsParams = { readonly id: string }

type ChatModelsQuery = { readonly spaceId?: string | undefined }

export type ChatModelsInput = { readonly id: ChatModelsParams["id"]; readonly spaceId?: ChatModelsQuery["spaceId"] }

export type ChatModelsOutput = SessionModelChoices

type TaskListQuery = {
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
}

export type TaskListInput = {
  readonly spaceId?: TaskListQuery["spaceId"]
  readonly status?: TaskListQuery["status"]
  readonly includeDone?: TaskListQuery["includeDone"]
  readonly priority?: TaskListQuery["priority"]
  readonly agentId?: TaskListQuery["agentId"]
  readonly ownerId?: TaskListQuery["ownerId"]
  readonly search?: TaskListQuery["search"]
  readonly label?: TaskListQuery["label"]
  readonly humanReview?: TaskListQuery["humanReview"]
  readonly linkedTo?: TaskListQuery["linkedTo"]
  readonly parentId?: TaskListQuery["parentId"]
  readonly page: TaskListQuery["page"]
  readonly pageSize: TaskListQuery["pageSize"]
}

export type TaskListOutput = TaskPage

type TaskGetParams = { readonly idOrSlug: string }

export type TaskGetInput = { readonly idOrSlug: TaskGetParams["idOrSlug"] }

export type TaskGetOutput = TaskInfo

type TaskCreatePayload = {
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
}

export type TaskCreateInput = {
  readonly spaceId: TaskCreatePayload["spaceId"]
  readonly title: TaskCreatePayload["title"]
  readonly description?: TaskCreatePayload["description"]
  readonly status?: TaskCreatePayload["status"]
  readonly priority?: TaskCreatePayload["priority"]
  readonly labels?: TaskCreatePayload["labels"]
  readonly links?: TaskCreatePayload["links"]
  readonly dueAt?: TaskCreatePayload["dueAt"]
  readonly agentId?: TaskCreatePayload["agentId"]
  readonly ownerId?: TaskCreatePayload["ownerId"]
  readonly parentId?: TaskCreatePayload["parentId"]
}

export type TaskCreateOutput = TaskInfo

type TaskUpdateParams = { readonly id: string }

type TaskUpdatePayload = {
  readonly title?: string | null
  readonly description?: string | null | null
  readonly status?: ("backlog" | "todo" | "in_progress" | "done" | "dismissed") | null
  readonly priority?: ("low" | "medium" | "high") | null | null
  readonly labels?: ReadonlyArray<string> | null
  readonly dueAt?: string | null | null
  readonly addLinks?: ReadonlyArray<string> | null
  readonly removeLinks?: ReadonlyArray<string | string> | null
  readonly parentId?: string | null | null
}

export type TaskUpdateInput = {
  readonly id: TaskUpdateParams["id"]
  readonly title?: TaskUpdatePayload["title"]
  readonly description?: TaskUpdatePayload["description"]
  readonly status?: TaskUpdatePayload["status"]
  readonly priority?: TaskUpdatePayload["priority"]
  readonly labels?: TaskUpdatePayload["labels"]
  readonly dueAt?: TaskUpdatePayload["dueAt"]
  readonly addLinks?: TaskUpdatePayload["addLinks"]
  readonly removeLinks?: TaskUpdatePayload["removeLinks"]
  readonly parentId?: TaskUpdatePayload["parentId"]
}

export type TaskUpdateOutput = TaskInfo

type TaskArchiveParams = { readonly id: string }

export type TaskArchiveInput = { readonly id: TaskArchiveParams["id"] }

export type TaskArchiveOutput = TaskInfo

type TaskAssignParams = { readonly id: string }

type TaskAssignPayload = {
  readonly agentId?: string | null | null
  readonly ownerId?: string | null | null
  readonly spaceId?: string | null
  readonly note?: string | null
  readonly start?: "new" | "continue" | "none" | null
}

export type TaskAssignInput = {
  readonly id: TaskAssignParams["id"]
  readonly agentId?: TaskAssignPayload["agentId"]
  readonly ownerId?: TaskAssignPayload["ownerId"]
  readonly spaceId?: TaskAssignPayload["spaceId"]
  readonly note?: TaskAssignPayload["note"]
  readonly start?: TaskAssignPayload["start"]
}

export type TaskAssignOutput = TaskInfo

type TaskStartParams = { readonly id: string }

type TaskStartPayload = { readonly mode: "new" | "continue" }

export type TaskStartInput = { readonly id: TaskStartParams["id"]; readonly mode: TaskStartPayload["mode"] }

export type TaskStartOutput = TaskInfo

type TaskReviewParams = { readonly id: string }

export type TaskReviewInput = {
  readonly id: TaskReviewParams["id"]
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

type TaskFinishParams = { readonly id: string }

type TaskFinishPayload = { readonly note?: string | undefined }

export type TaskFinishInput = { readonly id: TaskFinishParams["id"]; readonly note?: TaskFinishPayload["note"] }

export type TaskFinishOutput = TaskInfo

type TaskCommentCreatePayload = { readonly taskId: string; readonly body: string }

export type TaskCommentCreateInput = {
  readonly taskId: TaskCommentCreatePayload["taskId"]
  readonly body: TaskCommentCreatePayload["body"]
}

export type TaskCommentCreateOutput = TaskCommentInfo

type TaskCommentUpdateParams = { readonly id: string }

type TaskCommentUpdatePayload = { readonly body: string }

export type TaskCommentUpdateInput = {
  readonly id: TaskCommentUpdateParams["id"]
  readonly body: TaskCommentUpdatePayload["body"]
}

export type TaskCommentUpdateOutput = TaskCommentInfo

type TaskCommentArchiveParams = { readonly id: string }

export type TaskCommentArchiveInput = { readonly id: TaskCommentArchiveParams["id"] }

export type TaskCommentArchiveOutput = TaskCommentInfo

export type TemplateCatalogListOutput = Array<TemplateSummary>

type TemplateCatalogGetParams = { readonly slug: string }

export type TemplateCatalogGetInput = { readonly slug: TemplateCatalogGetParams["slug"] }

export type TemplateCatalogGetOutput = TemplateDetail

type TemplateInstallPreviewPayload = {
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
  readonly start?: { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> } | undefined
}

export type TemplateInstallPreviewInput = {
  readonly slug: TemplateInstallPreviewPayload["slug"]
  readonly destination: TemplateInstallPreviewPayload["destination"]
  readonly agents?: TemplateInstallPreviewPayload["agents"]
  readonly names?: TemplateInstallPreviewPayload["names"]
  readonly bindings?: TemplateInstallPreviewPayload["bindings"]
  readonly chatOnly?: TemplateInstallPreviewPayload["chatOnly"]
  readonly start?: TemplateInstallPreviewPayload["start"]
}

export type TemplateInstallPreviewOutput = TemplateInstallPreview

type TemplateInstallApplyPayload = {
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
  readonly start?: { readonly schedules?: ReadonlyArray<string>; readonly webhooks?: ReadonlyArray<string> } | undefined
  readonly digest: string
}

export type TemplateInstallApplyInput = {
  readonly slug: TemplateInstallApplyPayload["slug"]
  readonly destination: TemplateInstallApplyPayload["destination"]
  readonly agents?: TemplateInstallApplyPayload["agents"]
  readonly names?: TemplateInstallApplyPayload["names"]
  readonly bindings?: TemplateInstallApplyPayload["bindings"]
  readonly chatOnly?: TemplateInstallApplyPayload["chatOnly"]
  readonly start?: TemplateInstallApplyPayload["start"]
  readonly digest: TemplateInstallApplyPayload["digest"]
}

export type TemplateInstallApplyOutput = TemplateInstallReceipt

type TaskActivityListQuery = { readonly taskId: string; readonly page: number; readonly pageSize: number }

export type TaskActivityListInput = {
  readonly taskId: TaskActivityListQuery["taskId"]
  readonly page: TaskActivityListQuery["page"]
  readonly pageSize: TaskActivityListQuery["pageSize"]
}

export type TaskActivityListOutput = TaskActivityPage

type LinkSessionLinksParams = { readonly id: string }

export type LinkSessionLinksInput = { readonly id: LinkSessionLinksParams["id"] }

export type LinkSessionLinksOutput = SessionLinksInfo

type LinkSessionUsageParams = { readonly id: string }

export type LinkSessionUsageInput = { readonly id: LinkSessionUsageParams["id"] }

export type LinkSessionUsageOutput = SessionUsageInfo

type LinkSessionPullRequestsParams = { readonly id: string }

export type LinkSessionPullRequestsInput = { readonly id: LinkSessionPullRequestsParams["id"] }

export type LinkSessionPullRequestsOutput = Array<PullRequestInfo>

type LinkTaskPullRequestsParams = { readonly id: string }

export type LinkTaskPullRequestsInput = { readonly id: LinkTaskPullRequestsParams["id"] }

export type LinkTaskPullRequestsOutput = Array<PullRequestInfo>

type LabelListQuery = { readonly spaceId?: string | undefined; readonly page: number; readonly pageSize: number }

export type LabelListInput = {
  readonly spaceId?: LabelListQuery["spaceId"]
  readonly page: LabelListQuery["page"]
  readonly pageSize: LabelListQuery["pageSize"]
}

export type LabelListOutput = LabelPage

type LabelCreatePayload = {
  readonly spaceId?: string | null
  readonly name: string
  readonly color?: string | null | null
}

export type LabelCreateInput = {
  readonly spaceId?: LabelCreatePayload["spaceId"]
  readonly name: LabelCreatePayload["name"]
  readonly color?: LabelCreatePayload["color"]
}

export type LabelCreateOutput = LabelInfo

type LabelUpdateParams = { readonly id: string }

type LabelUpdatePayload = { readonly name?: string | null; readonly color?: string | null | null }

export type LabelUpdateInput = {
  readonly id: LabelUpdateParams["id"]
  readonly name?: LabelUpdatePayload["name"]
  readonly color?: LabelUpdatePayload["color"]
}

export type LabelUpdateOutput = LabelInfo

type LabelArchiveParams = { readonly id: string }

export type LabelArchiveInput = { readonly id: LabelArchiveParams["id"] }

export type LabelArchiveOutput = LabelInfo

type ViewListQuery = {
  readonly type?: "task" | undefined
  readonly spaceId?: string | undefined
  readonly page: number
  readonly pageSize: number
}

export type ViewListInput = {
  readonly type?: ViewListQuery["type"]
  readonly spaceId?: ViewListQuery["spaceId"]
  readonly page: ViewListQuery["page"]
  readonly pageSize: ViewListQuery["pageSize"]
}

export type ViewListOutput = ViewPage

type ViewCreatePayload = {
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
}

export type ViewCreateInput = {
  readonly type: ViewCreatePayload["type"]
  readonly spaceId?: ViewCreatePayload["spaceId"]
  readonly name: ViewCreatePayload["name"]
  readonly shared?: ViewCreatePayload["shared"]
  readonly filters: ViewCreatePayload["filters"]
  readonly display?: ViewCreatePayload["display"]
}

export type ViewCreateOutput = ViewInfo

type ViewUpdateParams = { readonly id: string }

type ViewUpdatePayload = {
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
}

export type ViewUpdateInput = {
  readonly id: ViewUpdateParams["id"]
  readonly name?: ViewUpdatePayload["name"]
  readonly shared?: ViewUpdatePayload["shared"]
  readonly filters?: ViewUpdatePayload["filters"]
  readonly display?: ViewUpdatePayload["display"]
}

export type ViewUpdateOutput = ViewInfo

type ViewArchiveParams = { readonly id: string }

export type ViewArchiveInput = { readonly id: ViewArchiveParams["id"] }

export type ViewArchiveOutput = ViewInfo

type ScheduleListQuery = {
  readonly spaceId?: string | undefined
  readonly status?: ("active" | "paused" | "ended") | undefined
  readonly search?: string | undefined
  readonly page: number
  readonly pageSize: number
}

export type ScheduleListInput = {
  readonly spaceId?: ScheduleListQuery["spaceId"]
  readonly status?: ScheduleListQuery["status"]
  readonly search?: ScheduleListQuery["search"]
  readonly page: ScheduleListQuery["page"]
  readonly pageSize: ScheduleListQuery["pageSize"]
}

export type ScheduleListOutput = SchedulePage

type ScheduleGetParams = { readonly idOrSlug: string }

export type ScheduleGetInput = { readonly idOrSlug: ScheduleGetParams["idOrSlug"] }

export type ScheduleGetOutput = ScheduleInfo

type ScheduleCreatePayload = {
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
}

export type ScheduleCreateInput = {
  readonly spaceId: ScheduleCreatePayload["spaceId"]
  readonly name: ScheduleCreatePayload["name"]
  readonly slug?: ScheduleCreatePayload["slug"]
  readonly message: ScheduleCreatePayload["message"]
  readonly when: ScheduleCreatePayload["when"]
  readonly target?: ScheduleCreatePayload["target"]
  readonly agentId?: ScheduleCreatePayload["agentId"]
}

export type ScheduleCreateOutput = ScheduleInfo

type ScheduleUpdateParams = { readonly id: string }

type ScheduleUpdatePayload = {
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
}

export type ScheduleUpdateInput = {
  readonly id: ScheduleUpdateParams["id"]
  readonly name?: ScheduleUpdatePayload["name"]
  readonly message?: ScheduleUpdatePayload["message"]
  readonly when?: ScheduleUpdatePayload["when"]
  readonly target?: ScheduleUpdatePayload["target"]
  readonly agentId?: ScheduleUpdatePayload["agentId"]
}

export type ScheduleUpdateOutput = ScheduleInfo

type ScheduleArchiveParams = { readonly id: string }

export type ScheduleArchiveInput = { readonly id: ScheduleArchiveParams["id"] }

export type ScheduleArchiveOutput = ScheduleInfo

type SchedulePauseParams = { readonly id: string }

export type SchedulePauseInput = { readonly id: SchedulePauseParams["id"] }

export type SchedulePauseOutput = ScheduleInfo

type ScheduleResumeParams = { readonly id: string }

export type ScheduleResumeInput = { readonly id: ScheduleResumeParams["id"] }

export type ScheduleResumeOutput = ScheduleInfo

type ScheduleRunParams = { readonly id: string }

export type ScheduleRunInput = { readonly id: ScheduleRunParams["id"] }

export type ScheduleRunOutput = ScheduleInfo

type ScheduleRunListQuery = {
  readonly scheduleId: string
  readonly status?: ("pending" | "started" | "skipped" | "failed") | undefined
  readonly page: number
  readonly pageSize: number
}

export type ScheduleRunListInput = {
  readonly scheduleId: ScheduleRunListQuery["scheduleId"]
  readonly status?: ScheduleRunListQuery["status"]
  readonly page: ScheduleRunListQuery["page"]
  readonly pageSize: ScheduleRunListQuery["pageSize"]
}

export type ScheduleRunListOutput = ScheduleRunPage

type WebhookListQuery = { readonly spaceId?: string | undefined; readonly page: number; readonly pageSize: number }

export type WebhookListInput = {
  readonly spaceId?: WebhookListQuery["spaceId"]
  readonly page: WebhookListQuery["page"]
  readonly pageSize: WebhookListQuery["pageSize"]
}

export type WebhookListOutput = WebhookPage

type WebhookGetParams = { readonly idOrSlug: string }

export type WebhookGetInput = { readonly idOrSlug: WebhookGetParams["idOrSlug"] }

export type WebhookGetOutput = WebhookInfo

type WebhookCreatePayload = {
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
}

export type WebhookCreateInput = {
  readonly spaceId: WebhookCreatePayload["spaceId"]
  readonly source: WebhookCreatePayload["source"]
  readonly slug?: WebhookCreatePayload["slug"]
  readonly agentId?: WebhookCreatePayload["agentId"]
}

export type WebhookCreateOutput = WebhookInfo

type WebhookUpdateParams = { readonly id: string }

type WebhookUpdatePayload = {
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
}

export type WebhookUpdateInput = {
  readonly id: WebhookUpdateParams["id"]
  readonly name?: WebhookUpdatePayload["name"]
  readonly message?: WebhookUpdatePayload["message"]
  readonly parser?: WebhookUpdatePayload["parser"]
  readonly agentId?: WebhookUpdatePayload["agentId"]
  readonly fallbackUserId?: WebhookUpdatePayload["fallbackUserId"]
  readonly mode?: WebhookUpdatePayload["mode"]
}

export type WebhookUpdateOutput = WebhookInfo

type WebhookArchiveParams = { readonly id: string }

export type WebhookArchiveInput = { readonly id: WebhookArchiveParams["id"] }

export type WebhookArchiveOutput = WebhookInfo

type WebhookRotateUrlParams = { readonly id: string }

export type WebhookRotateUrlInput = { readonly id: WebhookRotateUrlParams["id"] }

export type WebhookRotateUrlOutput = WebhookInfo

type WebhookSetSigningSecretParams = { readonly id: string }

type WebhookSetSigningSecretPayload = { readonly secret?: string | undefined }

export type WebhookSetSigningSecretInput = {
  readonly id: WebhookSetSigningSecretParams["id"]
  readonly secret?: WebhookSetSigningSecretPayload["secret"]
}

export type WebhookSetSigningSecretOutput = WebhookSecret

type WebhookRevealSigningSecretParams = { readonly id: string }

export type WebhookRevealSigningSecretInput = { readonly id: WebhookRevealSigningSecretParams["id"] }

export type WebhookRevealSigningSecretOutput = WebhookSecret

type WebhookTestParams = { readonly id: string }

type WebhookTestPayload = {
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
}

export type WebhookTestInput = {
  readonly id: WebhookTestParams["id"]
  readonly parser?: WebhookTestPayload["parser"]
  readonly requestIds?: WebhookTestPayload["requestIds"]
}

export type WebhookTestOutput = WebhookTestResult

type WebhookReplayParams = { readonly id: string }

export type WebhookReplayInput = { readonly id: WebhookReplayParams["id"] }

export type WebhookReplayOutput = WebhookReplayed

type WebhookRequestListQuery = {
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
}

export type WebhookRequestListInput = {
  readonly webhookId: WebhookRequestListQuery["webhookId"]
  readonly outcome?: WebhookRequestListQuery["outcome"]
  readonly page: WebhookRequestListQuery["page"]
  readonly pageSize: WebhookRequestListQuery["pageSize"]
}

export type WebhookRequestListOutput = WebhookRequestPage

type WebhookRequestGetParams = { readonly id: string }

export type WebhookRequestGetInput = { readonly id: WebhookRequestGetParams["id"] }

export type WebhookRequestGetOutput = WebhookRequestDetail

type ArtifactListQuery = { readonly spaceId?: string | undefined; readonly page: number; readonly pageSize: number }

export type ArtifactListInput = {
  readonly spaceId?: ArtifactListQuery["spaceId"]
  readonly page: ArtifactListQuery["page"]
  readonly pageSize: ArtifactListQuery["pageSize"]
}

export type ArtifactListOutput = ArtifactPage

type ArtifactGetParams = { readonly idOrSlug: string }

export type ArtifactGetInput = { readonly idOrSlug: ArtifactGetParams["idOrSlug"] }

export type ArtifactGetOutput = ArtifactInfo

type ArtifactUpdateParams = { readonly id: string }

type ArtifactUpdatePayload = { readonly title?: string | null; readonly name?: string | null | null }

export type ArtifactUpdateInput = {
  readonly id: ArtifactUpdateParams["id"]
  readonly title?: ArtifactUpdatePayload["title"]
  readonly name?: ArtifactUpdatePayload["name"]
}

export type ArtifactUpdateOutput = ArtifactInfo

type ArtifactArchiveParams = { readonly id: string }

export type ArtifactArchiveInput = { readonly id: ArtifactArchiveParams["id"] }

export type ArtifactArchiveOutput = ArtifactInfo

type CredentialListQuery = {
  readonly owner?: ("org" | "space" | "person" | "profile") | undefined
  readonly spaceId?: string | undefined
  readonly type?: ("key" | "basic" | "oauth" | "fields" | "route" | "client_credentials") | undefined
  readonly search?: string | undefined
  readonly page: number
  readonly pageSize: number
}

export type CredentialListInput = {
  readonly owner?: CredentialListQuery["owner"]
  readonly spaceId?: CredentialListQuery["spaceId"]
  readonly type?: CredentialListQuery["type"]
  readonly search?: CredentialListQuery["search"]
  readonly page: CredentialListQuery["page"]
  readonly pageSize: CredentialListQuery["pageSize"]
}

export type CredentialListOutput = CredentialPage

type CredentialGetParams = { readonly idOrSlug: string }

export type CredentialGetInput = { readonly idOrSlug: CredentialGetParams["idOrSlug"] }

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
      }
}

export type CredentialCreateOutput = CredentialInfo

type CredentialUpdateParams = { readonly id: string }

type CredentialUpdatePayload = {
  readonly name?: string | null | null
  readonly hosts?: ReadonlyArray<"*" | (string & {})> | null
  readonly delivery?: ("egress" | "delivered") | null
}

export type CredentialUpdateInput = {
  readonly id: CredentialUpdateParams["id"]
  readonly name?: CredentialUpdatePayload["name"]
  readonly hosts?: CredentialUpdatePayload["hosts"]
  readonly delivery?: CredentialUpdatePayload["delivery"]
}

export type CredentialUpdateOutput = CredentialInfo

type CredentialRotateParams = { readonly id: string }

type CredentialRotatePayload = {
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
}

export type CredentialRotateInput = {
  readonly id: CredentialRotateParams["id"]
  readonly value: CredentialRotatePayload["value"]
}

export type CredentialRotateOutput = CredentialInfo

type CredentialMoveParams = { readonly id: string }

type CredentialMovePayload = {
  readonly owner:
    | { readonly kind: "org" }
    | { readonly kind: "space"; readonly spaceId: string }
    | { readonly kind: "person"; readonly userId: string }
}

export type CredentialMoveInput = {
  readonly id: CredentialMoveParams["id"]
  readonly owner: CredentialMovePayload["owner"]
}

export type CredentialMoveOutput = CredentialInfo

type CredentialCopyParams = { readonly id: string }

type CredentialCopyPayload = {
  readonly owner:
    | { readonly kind: "org" }
    | { readonly kind: "space"; readonly spaceId: string }
    | { readonly kind: "person"; readonly userId: string }
}

export type CredentialCopyInput = {
  readonly id: CredentialCopyParams["id"]
  readonly owner: CredentialCopyPayload["owner"]
}

export type CredentialCopyOutput = CredentialInfo

type CredentialRemoveParams = { readonly id: string }

export type CredentialRemoveInput = { readonly id: CredentialRemoveParams["id"] }

export type CredentialRemoveOutput = CredentialInfo

type CredentialConnectCredentialConnectPayload = {
  readonly profileId: string
  readonly item: { readonly mcp: string }
  readonly reconnect?: boolean | null
  readonly returnTo?: string | null
}

export type CredentialConnectCredentialConnectInput = {
  readonly profileId: CredentialConnectCredentialConnectPayload["profileId"]
  readonly item: CredentialConnectCredentialConnectPayload["item"]
  readonly reconnect?: CredentialConnectCredentialConnectPayload["reconnect"]
  readonly returnTo?: CredentialConnectCredentialConnectPayload["returnTo"]
}

export type CredentialConnectCredentialConnectOutput = WriteResultRedirect | CredentialInfo

type OauthSessionGetParams = { readonly idOrSlug: string }

export type OauthSessionGetInput = { readonly idOrSlug: OauthSessionGetParams["idOrSlug"] }

export type OauthSessionGetOutput = OAuthSessionInfo

type OauthAppListQuery = { readonly page: number; readonly pageSize: number }

export type OauthAppListInput = {
  readonly page: OauthAppListQuery["page"]
  readonly pageSize: OauthAppListQuery["pageSize"]
}

export type OauthAppListOutput = OAuthAppPage

type OauthAppGetParams = { readonly idOrSlug: string }

export type OauthAppGetInput = { readonly idOrSlug: OauthAppGetParams["idOrSlug"] }

export type OauthAppGetOutput = OAuthAppInfo

type OauthAppCreatePayload = {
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
}

export type OauthAppCreateInput = {
  readonly name: OauthAppCreatePayload["name"]
  readonly clientId: OauthAppCreatePayload["clientId"]
  readonly clientSecret?: OauthAppCreatePayload["clientSecret"]
  readonly scopes?: OauthAppCreatePayload["scopes"]
  readonly discovery?: OauthAppCreatePayload["discovery"]
  readonly authorizationEndpoint?: OauthAppCreatePayload["authorizationEndpoint"]
  readonly tokenEndpoint?: OauthAppCreatePayload["tokenEndpoint"]
  readonly tokenEndpointAuth?: OauthAppCreatePayload["tokenEndpointAuth"]
  readonly resource?: OauthAppCreatePayload["resource"]
  readonly authorizeParams?: OauthAppCreatePayload["authorizeParams"]
}

export type OauthAppCreateOutput = OAuthAppInfo

type OauthAppUpdateParams = { readonly id: string }

type OauthAppUpdatePayload = {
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
}

export type OauthAppUpdateInput = {
  readonly id: OauthAppUpdateParams["id"]
  readonly name?: OauthAppUpdatePayload["name"]
  readonly clientId?: OauthAppUpdatePayload["clientId"]
  readonly clientSecret?: OauthAppUpdatePayload["clientSecret"]
  readonly scopes?: OauthAppUpdatePayload["scopes"]
  readonly discovery?: OauthAppUpdatePayload["discovery"]
  readonly authorizationEndpoint?: OauthAppUpdatePayload["authorizationEndpoint"]
  readonly tokenEndpoint?: OauthAppUpdatePayload["tokenEndpoint"]
  readonly tokenEndpointAuth?: OauthAppUpdatePayload["tokenEndpointAuth"]
  readonly resource?: OauthAppUpdatePayload["resource"]
  readonly authorizeParams?: OauthAppUpdatePayload["authorizeParams"]
}

export type OauthAppUpdateOutput = OAuthAppInfo

type OauthAppArchiveParams = { readonly id: string }

export type OauthAppArchiveInput = { readonly id: OauthAppArchiveParams["id"] }

export type OauthAppArchiveOutput = OAuthAppInfo

type RenInferenceSignInStartPayload = { readonly provider: string }

export type RenInferenceSignInStartInput = { readonly provider: RenInferenceSignInStartPayload["provider"] }

export type RenInferenceSignInStartOutput = RenInferenceSignIn

type RenInferenceSignInCompleteParams = { readonly id: string }

type RenInferenceSignInCompletePayload = { readonly provider: string; readonly code: string }

export type RenInferenceSignInCompleteInput = {
  readonly id: RenInferenceSignInCompleteParams["id"]
  readonly provider: RenInferenceSignInCompletePayload["provider"]
  readonly code: RenInferenceSignInCompletePayload["code"]
}

export type RenInferenceSignInCompleteOutput = void

export type RenInferenceConnectionListOutput = Array<RenInferenceConnection>

type RenInferenceConnectionRenameParams = { readonly id: string }

type RenInferenceConnectionRenamePayload = { readonly label: string }

export type RenInferenceConnectionRenameInput = {
  readonly id: RenInferenceConnectionRenameParams["id"]
  readonly label: RenInferenceConnectionRenamePayload["label"]
}

export type RenInferenceConnectionRenameOutput = RenInferenceConnection

type RenInferenceConnectionRemoveParams = { readonly id: string }

export type RenInferenceConnectionRemoveInput = { readonly id: RenInferenceConnectionRemoveParams["id"] }

export type RenInferenceConnectionRemoveOutput = void

export type RenInferenceKeyListOutput = RenInferenceKeyList

type RenInferenceKeyUsageQuery = { readonly period: "7d" | "30d" | "90d" }

export type RenInferenceKeyUsageInput = { readonly period: RenInferenceKeyUsageQuery["period"] }

export type RenInferenceKeyUsageOutput = Array<RenInferenceKeyUsage>

type RenInferenceKeyCreatePayload = { readonly name: string; readonly expiresIn: "7d" | "30d" | "1y" | "never" }

export type RenInferenceKeyCreateInput = {
  readonly name: RenInferenceKeyCreatePayload["name"]
  readonly expiresIn: RenInferenceKeyCreatePayload["expiresIn"]
}

export type RenInferenceKeyCreateOutput = RenInferenceCreatedKey

type RenInferenceKeyRevokeParams = { readonly id: string }

export type RenInferenceKeyRevokeInput = { readonly id: RenInferenceKeyRevokeParams["id"] }

export type RenInferenceKeyRevokeOutput = void

type RenInferenceKeySecretParams = { readonly id: string }

export type RenInferenceKeySecretInput = { readonly id: RenInferenceKeySecretParams["id"] }

export type RenInferenceKeySecretOutput = RenInferenceKeySecret

type RenInferenceHarnessPlanPayload = {
  readonly harnessId: "claude-code" | "opencode" | "codex" | "pi" | "hermes"
  readonly keyEnvVar?: string | undefined
  readonly withOptional?: boolean | undefined
  readonly schemaVersions: ReadonlyArray<number>
  readonly supportedMutationKinds: ReadonlyArray<string>
}

export type RenInferenceHarnessPlanInput = {
  readonly harnessId: RenInferenceHarnessPlanPayload["harnessId"]
  readonly keyEnvVar?: RenInferenceHarnessPlanPayload["keyEnvVar"]
  readonly withOptional?: RenInferenceHarnessPlanPayload["withOptional"]
  readonly schemaVersions: RenInferenceHarnessPlanPayload["schemaVersions"]
  readonly supportedMutationKinds: RenInferenceHarnessPlanPayload["supportedMutationKinds"]
}

export type RenInferenceHarnessPlanOutput = RenInferenceHarnessPlan

export type ProviderListOutput = ProviderPage

type ProviderUpdateParams = { readonly id: string }

type ProviderUpdatePayload = {
  readonly enabled?: boolean | undefined
  readonly method?: ("key" | "subscription") | undefined
}

export type ProviderUpdateInput = {
  readonly id: ProviderUpdateParams["id"]
  readonly enabled?: ProviderUpdatePayload["enabled"]
  readonly method?: ProviderUpdatePayload["method"]
}

export type ProviderUpdateOutput = void

type ProviderKeySaveParams = { readonly id: string }

type ProviderKeySavePayload = { readonly fields: { readonly [x: string]: string } }

export type ProviderKeySaveInput = {
  readonly id: ProviderKeySaveParams["id"]
  readonly fields: ProviderKeySavePayload["fields"]
}

export type ProviderKeySaveOutput = void

type ProviderKeyRemoveParams = { readonly id: string }

export type ProviderKeyRemoveInput = { readonly id: ProviderKeyRemoveParams["id"] }

export type ProviderKeyRemoveOutput = void

type ProviderModelsListParams = { readonly id: string }

export type ProviderModelsListInput = { readonly id: ProviderModelsListParams["id"] }

export type ProviderModelsListOutput = ProviderModelList

type ProviderModelsUpdateParams = { readonly id: string }

type ProviderModelsUpdatePayload = {
  readonly models: ReadonlyArray<{ readonly id: string; readonly enabled: boolean }>
}

export type ProviderModelsUpdateInput = {
  readonly id: ProviderModelsUpdateParams["id"]
  readonly models: ProviderModelsUpdatePayload["models"]
}

export type ProviderModelsUpdateOutput = void

type LimitsGetParams = { readonly id: string }

export type LimitsGetInput = { readonly id: LimitsGetParams["id"] }

export type LimitsGetOutput = LimitsInfo

export type BillingGetOutput = BillingSummary

export type BillingPlanListOutput = Array<BillingPlan>

type BillingInvoiceListQuery = { readonly page: number; readonly perPage: number }

export type BillingInvoiceListInput = {
  readonly page: BillingInvoiceListQuery["page"]
  readonly perPage: BillingInvoiceListQuery["perPage"]
}

export type BillingInvoiceListOutput = BillingInvoicePage

type BillingInvoiceUrlParams = { readonly id: string }

export type BillingInvoiceUrlInput = { readonly id: BillingInvoiceUrlParams["id"] }

export type BillingInvoiceUrlOutput = BillingLink

type BillingSubscribePayload = { readonly plan: string }

export type BillingSubscribeInput = { readonly plan: BillingSubscribePayload["plan"] }

export type BillingSubscribeOutput = BillingCheckout

type BillingChangePlanPayload = { readonly plan: string }

export type BillingChangePlanInput = { readonly plan: BillingChangePlanPayload["plan"] }

export type BillingChangePlanOutput = void

export type BillingCancelOutput = void

export type BillingPortalOutput = BillingLink

export type OnboardingGetOutput = OnboardingInfo

type OnboardingCompletePayload = { readonly step: "github.starred" | "memory.imported" }

export type OnboardingCompleteInput = { readonly step: OnboardingCompletePayload["step"] }

export type OnboardingCompleteOutput = OnboardingInfo

type OnboardingDismissPayload = { readonly checklist: "organization" | "personal" }

export type OnboardingDismissInput = { readonly checklist: OnboardingDismissPayload["checklist"] }

export type OnboardingDismissOutput = OnboardingInfo

type ChannelInstallListQuery = { readonly page: number; readonly pageSize: number }

export type ChannelInstallListInput = {
  readonly page: ChannelInstallListQuery["page"]
  readonly pageSize: ChannelInstallListQuery["pageSize"]
}

export type ChannelInstallListOutput = ChannelInstallPage

type ChannelInstallUpdateParams = { readonly id: string }

type ChannelInstallUpdatePayload = { readonly defaultSpaceId: string | null }

export type ChannelInstallUpdateInput = {
  readonly id: ChannelInstallUpdateParams["id"]
  readonly defaultSpaceId: ChannelInstallUpdatePayload["defaultSpaceId"]
}

export type ChannelInstallUpdateOutput = ChannelInstallInfo

type ChannelInstallRemoveParams = { readonly id: string }

export type ChannelInstallRemoveInput = { readonly id: ChannelInstallRemoveParams["id"] }

export type ChannelInstallRemoveOutput = ChannelInstallInfo

type ChannelMappingListQuery = {
  readonly installId?: string | undefined
  readonly spaceId?: string | undefined
  readonly page: number
  readonly pageSize: number
}

export type ChannelMappingListInput = {
  readonly installId?: ChannelMappingListQuery["installId"]
  readonly spaceId?: ChannelMappingListQuery["spaceId"]
  readonly page: ChannelMappingListQuery["page"]
  readonly pageSize: ChannelMappingListQuery["pageSize"]
}

export type ChannelMappingListOutput = ChannelMappingPage

type ChannelMappingCreatePayload = {
  readonly installId: string
  readonly place: string
  readonly spaceId: string
  readonly agentId?: string | undefined
  readonly fallback?: boolean | undefined
  readonly fallbackUserId?: string | undefined
  readonly triggers?: ReadonlyArray<{ readonly id: string; readonly prompt?: string }> | undefined
}

export type ChannelMappingCreateInput = {
  readonly installId: ChannelMappingCreatePayload["installId"]
  readonly place: ChannelMappingCreatePayload["place"]
  readonly spaceId: ChannelMappingCreatePayload["spaceId"]
  readonly agentId?: ChannelMappingCreatePayload["agentId"]
  readonly fallback?: ChannelMappingCreatePayload["fallback"]
  readonly fallbackUserId?: ChannelMappingCreatePayload["fallbackUserId"]
  readonly triggers?: ChannelMappingCreatePayload["triggers"]
}

export type ChannelMappingCreateOutput = ChannelMappingInfo

type ChannelMappingRemoveParams = { readonly id: string }

export type ChannelMappingRemoveInput = { readonly id: ChannelMappingRemoveParams["id"] }

export type ChannelMappingRemoveOutput = ChannelMappingInfo

export type ChannelConnectChannelProviderListOutput = ChannelInstallProviderInfos

type ChannelConnectChannelInstallStartPayload = { readonly provider: "slack" | "linear" | "github" }

export type ChannelConnectChannelInstallStartInput = {
  readonly provider: ChannelConnectChannelInstallStartPayload["provider"]
}

export type ChannelConnectChannelInstallStartOutput = WriteResultRedirect

type ChannelConnectChannelInstallRequestConnectPayload = {
  readonly provider: "slack" | "linear" | "github"
  readonly agentId?: string | undefined
  readonly triggers?: ReadonlyArray<{ readonly id: string; readonly prompt?: string }> | undefined
}

export type ChannelConnectChannelInstallRequestConnectInput = {
  readonly provider: ChannelConnectChannelInstallRequestConnectPayload["provider"]
  readonly agentId?: ChannelConnectChannelInstallRequestConnectPayload["agentId"]
  readonly triggers?: ChannelConnectChannelInstallRequestConnectPayload["triggers"]
}

export type ChannelConnectChannelInstallRequestConnectOutput = ChannelInstallConnectRequest

type ChannelConnectChannelPlaceListQuery = {
  readonly installId: string
  readonly page: number
  readonly pageSize: number
}

export type ChannelConnectChannelPlaceListInput = {
  readonly installId: ChannelConnectChannelPlaceListQuery["installId"]
  readonly page: ChannelConnectChannelPlaceListQuery["page"]
  readonly pageSize: ChannelConnectChannelPlaceListQuery["pageSize"]
}

export type ChannelConnectChannelPlaceListOutput = ChannelPlacePage

export type RepositoryListOutput = Array<GitHostListing>

export type SignInSignInProviderListOutput = AuthSignInProviders

type InfraPullPayload = {
  readonly spec?: {
    readonly org: {
      readonly settings: {
        readonly instructions?: string
        readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
        readonly defaultModels?: {
          readonly image_generation?: { readonly providerId: string; readonly modelId: string }
          readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
          readonly decisions?: { readonly providerId: string; readonly modelId: string }
          readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
          readonly realtime?: { readonly providerId: string; readonly modelId: string }
          readonly video_generation?: { readonly providerId: string; readonly modelId: string }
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
    readonly environments?: {
      readonly [x: string]: {
        readonly description?: string
        readonly provider: string
        readonly config: JsonValue
        readonly sessionsPerEnvironment?: number
        readonly networking?:
          | { readonly type: "unrestricted" }
          | {
              readonly type: "limited"
              readonly allowPackageManagers: boolean
              readonly allowMcpServers: boolean
              readonly allowedHosts: ReadonlyArray<string>
            }
      }
    }
    readonly spaces: {
      readonly [x: string]: {
        readonly name: string
        readonly description?: string
        readonly brainScope?: "session" | "space"
        readonly brain?: { readonly provider?: string; readonly environment?: string }
        readonly hand?:
          | { readonly placement: "colocated" }
          | { readonly placement: "remote"; readonly environment: string }
          | { readonly placement: "none" }
        readonly renamedFrom?: ReadonlyArray<string>
        readonly settings?: {
          readonly instructions?: string
          readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
          readonly defaultModels?: {
            readonly image_generation?: { readonly providerId: string; readonly modelId: string }
            readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
            readonly decisions?: { readonly providerId: string; readonly modelId: string }
            readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
            readonly realtime?: { readonly providerId: string; readonly modelId: string }
            readonly video_generation?: { readonly providerId: string; readonly modelId: string }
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
                readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
                readonly decisions?: { readonly providerId: string; readonly modelId: string }
                readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
                readonly realtime?: { readonly providerId: string; readonly modelId: string }
                readonly video_generation?: { readonly providerId: string; readonly modelId: string }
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
      }
    }
  } | null
  readonly lock?: { readonly organization: string; readonly resources: { readonly [x: string]: string } } | null
}

export type InfraPullInput = {
  readonly spec?: InfraPullPayload["spec"]
  readonly bindings?: InfraPullPayload["bindings"]
  readonly lock?: InfraPullPayload["lock"]
}

export type InfraPullOutput = InfraPulled

type InfraPlanPayload = {
  readonly spec: {
    readonly org: {
      readonly settings: {
        readonly instructions?: string
        readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
        readonly defaultModels?: {
          readonly image_generation?: { readonly providerId: string; readonly modelId: string }
          readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
          readonly decisions?: { readonly providerId: string; readonly modelId: string }
          readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
          readonly realtime?: { readonly providerId: string; readonly modelId: string }
          readonly video_generation?: { readonly providerId: string; readonly modelId: string }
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
    readonly environments?: {
      readonly [x: string]: {
        readonly description?: string
        readonly provider: string
        readonly config: JsonValue
        readonly sessionsPerEnvironment?: number
        readonly networking?:
          | { readonly type: "unrestricted" }
          | {
              readonly type: "limited"
              readonly allowPackageManagers: boolean
              readonly allowMcpServers: boolean
              readonly allowedHosts: ReadonlyArray<string>
            }
      }
    }
    readonly spaces: {
      readonly [x: string]: {
        readonly name: string
        readonly description?: string
        readonly brainScope?: "session" | "space"
        readonly brain?: { readonly provider?: string; readonly environment?: string }
        readonly hand?:
          | { readonly placement: "colocated" }
          | { readonly placement: "remote"; readonly environment: string }
          | { readonly placement: "none" }
        readonly renamedFrom?: ReadonlyArray<string>
        readonly settings?: {
          readonly instructions?: string
          readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
          readonly defaultModels?: {
            readonly image_generation?: { readonly providerId: string; readonly modelId: string }
            readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
            readonly decisions?: { readonly providerId: string; readonly modelId: string }
            readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
            readonly realtime?: { readonly providerId: string; readonly modelId: string }
            readonly video_generation?: { readonly providerId: string; readonly modelId: string }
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
                readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
                readonly decisions?: { readonly providerId: string; readonly modelId: string }
                readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
                readonly realtime?: { readonly providerId: string; readonly modelId: string }
                readonly video_generation?: { readonly providerId: string; readonly modelId: string }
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
      }
    }
  }
  readonly lock?: { readonly organization: string; readonly resources: { readonly [x: string]: string } } | null
}

export type InfraPlanInput = {
  readonly spec: InfraPlanPayload["spec"]
  readonly bindings: InfraPlanPayload["bindings"]
  readonly lock?: InfraPlanPayload["lock"]
}

export type InfraPlanOutput = InfraPlan

type InfraApplyPayload = {
  readonly spec: {
    readonly org: {
      readonly settings: {
        readonly instructions?: string
        readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
        readonly defaultModels?: {
          readonly image_generation?: { readonly providerId: string; readonly modelId: string }
          readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
          readonly decisions?: { readonly providerId: string; readonly modelId: string }
          readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
          readonly realtime?: { readonly providerId: string; readonly modelId: string }
          readonly video_generation?: { readonly providerId: string; readonly modelId: string }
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
    readonly environments?: {
      readonly [x: string]: {
        readonly description?: string
        readonly provider: string
        readonly config: JsonValue
        readonly sessionsPerEnvironment?: number
        readonly networking?:
          | { readonly type: "unrestricted" }
          | {
              readonly type: "limited"
              readonly allowPackageManagers: boolean
              readonly allowMcpServers: boolean
              readonly allowedHosts: ReadonlyArray<string>
            }
      }
    }
    readonly spaces: {
      readonly [x: string]: {
        readonly name: string
        readonly description?: string
        readonly brainScope?: "session" | "space"
        readonly brain?: { readonly provider?: string; readonly environment?: string }
        readonly hand?:
          | { readonly placement: "colocated" }
          | { readonly placement: "remote"; readonly environment: string }
          | { readonly placement: "none" }
        readonly renamedFrom?: ReadonlyArray<string>
        readonly settings?: {
          readonly instructions?: string
          readonly model?: { readonly endpointId: string; readonly modelId: string; readonly variant?: string }
          readonly defaultModels?: {
            readonly image_generation?: { readonly providerId: string; readonly modelId: string }
            readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
            readonly decisions?: { readonly providerId: string; readonly modelId: string }
            readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
            readonly realtime?: { readonly providerId: string; readonly modelId: string }
            readonly video_generation?: { readonly providerId: string; readonly modelId: string }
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
                readonly audio_transcription?: { readonly providerId: string; readonly modelId: string }
                readonly decisions?: { readonly providerId: string; readonly modelId: string }
                readonly audio_speech?: { readonly providerId: string; readonly modelId: string }
                readonly realtime?: { readonly providerId: string; readonly modelId: string }
                readonly video_generation?: { readonly providerId: string; readonly modelId: string }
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
      }
    }
  }
  readonly lock?: { readonly organization: string; readonly resources: { readonly [x: string]: string } } | null
  readonly digest: string
  readonly force?: boolean | null
}

export type InfraApplyInput = {
  readonly spec: InfraApplyPayload["spec"]
  readonly bindings: InfraApplyPayload["bindings"]
  readonly lock?: InfraApplyPayload["lock"]
  readonly digest: InfraApplyPayload["digest"]
  readonly force?: InfraApplyPayload["force"]
}

export type InfraApplyOutput = InfraApplied

type InsightsQueryQuery = {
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
}

export type InsightsQueryInput = {
  readonly spaceId?: InsightsQueryQuery["spaceId"]
  readonly from: InsightsQueryQuery["from"]
  readonly to: InsightsQueryQuery["to"]
  readonly timezone: InsightsQueryQuery["timezone"]
  readonly groupBy: InsightsQueryQuery["groupBy"]
  readonly userId?: InsightsQueryQuery["userId"]
  readonly agent?: InsightsQueryQuery["agent"]
  readonly model?: InsightsQueryQuery["model"]
  readonly payer?: InsightsQueryQuery["payer"]
  readonly kind?: InsightsQueryQuery["kind"]
  readonly type?: InsightsQueryQuery["type"]
  readonly orderBy: InsightsQueryQuery["orderBy"]
  readonly limit: InsightsQueryQuery["limit"]
}

export type InsightsQueryOutput = InsightsResult

type FeedbackReportPayload = { readonly message: string }

export type FeedbackReportInput = { readonly message: FeedbackReportPayload["message"] }

export type FeedbackReportOutput = void
