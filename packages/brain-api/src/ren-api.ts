import { AppCatalog } from "@ren/schema/app-catalog"
import { Artifact } from "@ren/schema/artifact"
import type { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Channel } from "@ren/schema/channel"
import { Credential } from "@ren/schema/credential"
import { Drive } from "@ren/schema/drive"
import { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { Memory } from "@ren/schema/memory"
import { Models } from "@ren/schema/models"
import { Session } from "@ren/schema/session"
import { SessionNote } from "@ren/schema/session-note"
import { SessionFiles } from "@ren/schema/session-files"
import { SessionHand } from "@ren/schema/session-hand"
import { SessionMessage } from "@ren/schema/session/message"
import { SessionSettings } from "@ren/schema/session/settings"
import { Signature } from "@ren/schema/signature"
import { Space } from "@ren/schema/space"
import { Context, Effect, Schema } from "effect"
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSchema,
  HttpApiSecurity,
  OpenApi,
} from "effect/http-api"
import { BrainToken } from "./brain-token.js"
import { FilesApi } from "./files-api.js"
import {
  ArtifactConflictError,
  ArtifactFailedError,
  ArtifactInvalidError,
  ArtifactNotFoundError,
  EnvironmentNotFoundError,
  EnvironmentStartingError,
  EnvironmentUnavailableError,
  HandFailedError,
  HandNotFoundError,
  HandOfflineError,
  HandStartingError,
  SessionMovingError,
  ForbiddenError,
  GenerationRetiredError,
  LinkRefusedError,
  MoveRefusedError,
  ModelsUnavailableError,
  UnauthorizedError,
} from "./errors.js"

export class CallingBrain extends Context.Service<
  CallingBrain,
  {
    readonly brainId: Brain.ID
    readonly organizationId: Auth.OrganizationID
    readonly spaceId: Space.ID
    readonly generation: number
  }
>()("@ren/brain-api/CallingBrain") {}

export class BrainAuthentication extends HttpApiMiddleware.Service<BrainAuthentication, { provides: CallingBrain }>()(
  "@ren/brain-api/BrainAuthentication",
  {
    error: [UnauthorizedError, ForbiddenError, GenerationRetiredError],
    security: {
      bearer: HttpApiSecurity.bearer.pipe(
        HttpApiSecurity.annotate(OpenApi.Description, "The brain's token, signed by Ren."),
      ),
    },
  },
) {}

// oxlint-disable-next-line ren/no-comments -- The names of a brain's `features`. Ren sends a part of a reply only to a brain that names it.
export const Feature = { delivered: "delivered", notes: "notes", egress: "egress" } as const

export interface PullSession extends Schema.Schema.Type<typeof PullSession> {}
export const PullSession = Schema.Struct({
  id: Session.ID,
  busy: Schema.Boolean,
  progress: Schema.String.annotate({
    description: "An opaque counter from the harness. It changes when a turn makes progress.",
  }),
  background: Schema.optionalKey(Schema.Boolean).annotate({
    description:
      "A process that the chat started still runs, such as a background shell. Ren keeps the machine awake for it. An older brain leaves it out.",
  }),
  seq: Schema.optionalKey(Schema.Int).annotate({
    description:
      "The number of the last event that the brain holds, saved or not. Ren compares it with the last save when the machine is lost. An older brain leaves it out.",
  }),
  touched: Schema.optionalKey(Schema.Boolean).annotate({
    description:
      "A person asked for the chat’s files or diff since the last pull. Ren keeps the chat’s reservation on its hand, as for a turn. An older brain leaves it out.",
  }),
}).annotate({ identifier: "RenApi.PullSession" })

export interface PullRequest extends Schema.Schema.Type<typeof PullRequest> {}
export const PullRequest = Schema.Struct({
  version: Schema.String.annotate({ description: "The brain’s version." }),
  keyIds: Schema.Array(Schema.String).annotate({ description: "The ids of the public keys the brain holds." }),
  sessions: Schema.Array(PullSession),
  roots: Schema.optionalKey(Schema.Array(Session.ID)).annotate({
    description: "The root chats the brain’s harness holds. Ren names the ones it deleted in `deleted`.",
  }),
  chatsNeeded: Schema.optionalKey(Schema.Array(Session.ID)).annotate({
    description:
      "The chats whose settings the brain needs: those its harness holds, and those it starts or opens now. An older brain leaves it out and gets every root chat.",
  }),
  appsFingerprint: Schema.optionalKey(Schema.String).annotate({
    description:
      "The fingerprint of the app catalog that the brain got from Ren since it started, and saved. Omitted before that, and by an older brain: Ren then sends the catalog.",
  }),
  features: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description: "The parts of the reply that this brain understands. An older brain leaves it out.",
  }),
  refusedLogin: Schema.optionalKey(Schema.String).annotate({
    description: "The user name of the egress login that the egress refused.",
  }),
}).annotate({ identifier: "RenApi.PullRequest" })

export interface PullEnv extends Schema.Schema.Type<typeof PullEnv> {}
export const PullEnv = Schema.Struct({
  variables: Schema.Record(Schema.String, Schema.String).annotate({
    description:
      "Env vars that work anywhere: the git identity, the GitHub URLs. For a brain without the feature `delivered`, the values of `delivered` keys too.",
  }),
  delivered: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)).annotate({
    description:
      "The real values of `delivered` keys. For a brain with the feature `delivered` they are only here, and not in `variables`.",
  }),
  placeholders: Schema.Record(Schema.String, Schema.String)
    .pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed({})))
    .annotate({
      description:
        "Env vars that hold a ren:<LABEL> placeholder, which only the egress makes work: `LABEL=ren:LABEL` for each key that reaches the brain (A35), and the git header for GitHub. The brain gives them only to a hand behind the egress (R19).",
    }),
}).annotate({ identifier: "RenApi.PullEnv", description: "The env vars of the brain’s processes." })

export interface PullApps extends Schema.Schema.Type<typeof PullApps> {}
export const PullApps = Schema.Struct({
  fingerprint: Schema.String,
  catalog: AppCatalog.Catalog,
}).annotate({ identifier: "RenApi.PullApps" })

export interface PullMemory extends Schema.Schema.Type<typeof PullMemory> {}
export const PullMemory = Schema.Struct({
  spaceId: Space.ID,
  organization: Schema.NullOr(Memory.Root).annotate({ description: "Null when the organization has no root file." }),
  space: Schema.NullOr(Memory.Root).annotate({ description: "Null when the brain’s space has no root file." }),
}).annotate({
  identifier: "RenApi.PullMemory",
  description: "The root files of the organization’s memory and of the brain’s space’s memory (memory M8).",
})

export interface PullHand extends Schema.Schema.Type<typeof PullHand> {}
export const PullHand = Schema.Struct({
  placement: Schema.String.annotate({
    description:
      "`colocated` for the brain’s own machine, `remote` for a machine of a template, `none` for no file and shell tools. Any other value is a hand: ask `hands.access`.",
  }),
  name: Schema.String.annotate({ description: "What a person calls the hand, such as the name of its template." }),
  machineId: Schema.NullOr(Machine.ID).annotate({ description: "Null while the chat has no machine yet." }),
  generation: Schema.NullOr(Schema.Int),
  folder: Schema.NullOr(Hand.Directory).annotate({
    description: "The chat’s folder on the hand. A chat with tools and no workspace gets one there.",
  }),
  canGetKeys: Schema.Boolean.annotate({ description: "False: the brain gives this hand no `delivered` key." }),
  status: Schema.String.annotate({ description: "The state of the hand’s machine. An unknown one means nothing." }),
  changedAt: Schema.DateTimeUtcFromString.annotate({
    description: "When the hand or its state last changed. The brain then drops a remembered error.",
  }),
}).annotate({ identifier: "RenApi.PullHand", description: "Where the tools of one chat run." })

export interface PullChat extends Schema.Schema.Type<typeof PullChat> {}
export const PullChat = Schema.Struct({
  id: Session.ID,
  agent: Schema.NullOr(Schema.String).annotate({ description: "The name of the chat’s primary agent." }),
  archived: Schema.Boolean,
  drives: Schema.optionalKey(Drive.Availability).annotate({
    description: "Omitted for a chat without a hand, and by a Ren without drives.",
  }),
  deviceDrives: Schema.optionalKey(Drive.OnDevice).annotate({
    description:
      "The drives of a chat on a person’s own device. A field of its own, because an older brain does not know this form of `drives`.",
  }),
  hasHand: Schema.optionalKey(Schema.Boolean).annotate({
    description:
      "False when the brain’s applied hand gives the chat no file and shell tools. It changes only at the brain’s start or wake. Omitted by an older Ren: true.",
  }),
  canMove: Schema.optionalKey(Schema.Boolean).annotate({
    description: "True when Ren can move the chat to another device, so the agent gets the tool for it.",
  }),
  directory: Schema.optionalKey(Hand.Directory).annotate({
    description:
      "The chat’s folder on its applied hand. A chat with tools and no workspace gets one there. Omitted when the chat has no tools, and by an older Ren.",
  }),
  hand: Schema.optionalKey(PullHand).annotate({
    description:
      "The chat’s own hand. A brain that reads it does not need `hasHand`, `directory` and `computeRevision`, which stay for an older brain. Omitted by an older Ren.",
  }),
}).annotate({ identifier: "RenApi.PullChat" })

export interface PullNote extends Schema.Schema.Type<typeof PullNote> {}
export const PullNote = Schema.Struct({ sessionId: Session.ID, ...SessionNote.Pending.fields }).annotate({
  identifier: "RenApi.PullNote",
})

export interface EgressLogin extends Schema.Schema.Type<typeof EgressLogin> {}
export const EgressLogin = Schema.Struct({
  url: Schema.String.annotate({ description: "The origin of the forward entry." }),
  username: Schema.String,
  password: Schema.RedactedFromValue(Schema.String),
}).annotate({ identifier: "RenApi.EgressLogin" })

export interface PullReply extends Schema.Schema.Type<typeof PullReply> {}
export const PullReply = Schema.Struct({
  publicKeys: Schema.Array(Signature.PublicKey),
  providers: Schema.optionalKey(Models.Providers).annotate({
    description:
      "The organization’s model list: one entry per provider that is on and connected, with its models and the inference service’s address, without keys. The brain gets its key from `models.refresh`. Omitted when the list is unavailable; the brain keeps its last providers.",
  }),
  closed: Schema.optionalKey(Models.Closed).annotate({
    description:
      "Why each connection missing from `providers` can’t be used; a tool quotes it when its model is there. Sent with `providers`; omitted by an older Ren.",
  }),
  apps: Schema.optionalKey(PullApps).annotate({
    description:
      "The resolved app catalog. Omitted when unsupported or unavailable, and when its fingerprint equals the request’s `appsFingerprint`; the brain keeps the one it has.",
  }),
  channels: Schema.optionalKey(
    Schema.Array(Channel.Provider).annotate({
      description:
        "The channels whose bot MCP server reaches the brain’s space (CH54), at REN_URL/mcp/<provider>. Omitted means none.",
    }),
  ),
  layers: SessionSettings.Layers,
  memory: Schema.optionalKey(PullMemory).annotate({ description: "Omitted by a Ren that has no memory yet." }),
  chats: Schema.Array(PullChat).annotate({
    description:
      "The root chats of the brain that the request names in `chatsNeeded`, archived ones too. All of them when the request leaves it out, and by an older Ren.",
  }),
  computeRevision: Schema.optionalKey(Schema.Int).annotate({
    description:
      "The space setting that the brain applied at its last start or wake. When it changes, the brain drops its connections to its hands, so no call reaches the hand it used before. Omitted by an older Ren.",
  }),
  deleted: Schema.Array(Session.ID).annotate({
    description: "Root chats of the request that Ren no longer has. The brain drops them (E109, HR22).",
  }),
  env: PullEnv,
  decryptList: Schema.optionalKey(Credential.DecryptList).annotate({
    description:
      "Where the forwarder of a machine in split mode reads TLS. The brain writes it for its machine’s forwarder and sends it to its hands with each command. Omitted by an older Ren.",
  }),
  notes: Schema.optionalKey(Schema.Array(PullNote)).annotate({
    description:
      "Every note that waits for a chat of this brain, also for a chat that the request does not name. A brain without the feature `notes` does not get it.",
  }),
  egress: Schema.optionalKey(EgressLogin).annotate({
    description:
      "Only for a brain with the feature `egress`, which calls the egress’s forward entry itself. Omitted without an egress.",
  }),
  isStopping: Schema.optionalKey(Schema.Boolean).annotate({
    description:
      "Whether Ren stops this brain now. A brain that stopped takes work again when this is false: Ren gave up the stop, because the brain could not save its chats. Omitted by an older Ren.",
  }),
}).annotate({ identifier: "RenApi.PullReply" })

const SessionParams = { id: Session.ID }

const PullGroup = HttpApiGroup.make("pull")
  .add(
    HttpApiEndpoint.post("pull", "/host/pull", { payload: PullRequest, success: PullReply }).annotateMerge(
      OpenApi.annotations({
        identifier: "pull",
        summary: "Pull a brain’s settings, env vars and app catalog",
        description:
          "Send the state of the brain’s chats. The reply sends each settings layer, env vars and the organization’s model list in full, the settings of the chats the brain needs, and the app catalog when the brain does not hold the current one. The brain applies the changes.",
      }),
    ),
  )
  .middleware(BrainAuthentication)
  .annotateMerge(OpenApi.annotations({ title: "pull" }))

const ModelsGroup = HttpApiGroup.make("models")
  .add(
    HttpApiEndpoint.post("models.refresh", "/host/models/refresh", {
      success: Brain.ModelGrant,
      error: ModelsUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "models.refresh",
        summary: "Refresh a brain's models",
        description: "Grant fresh model access for the brain named by a brain token.",
      }),
    ),
  )
  .middleware(BrainAuthentication)
  .annotateMerge(OpenApi.annotations({ title: "models" }))

const HandQuery = Schema.Struct({
  unreachable: Schema.optional(
    Schema.Literals(["true", "false"]).annotate({
      description:
        "`true` when the brain could not reach the session’s hand at its last URL; Ren checks its machine first.",
    }),
  ),
  features: Schema.optional(
    Schema.String.annotate({
      description:
        "What this brain understands, with commas. Ren gives a person’s own device only to a brain that names `delivered` here: an older brain, or older code of this one, would give it real keys.",
    }),
  ),
})

export interface AgentMove extends Schema.Schema.Type<typeof AgentMove> {}
export const AgentMove = Schema.Struct({
  to: SessionHand.Choice,
  reason: Schema.Literals(["asked", "offline"]),
  messageId: SessionMessage.ID.annotate({
    description: "The message that started this turn. Ren checks that a person sent it.",
  }),
}).annotate({ identifier: "Ren.AgentMove" })

export interface AgentMoved extends Schema.Schema.Type<typeof AgentMoved> {}
export const AgentMoved = Schema.Struct({
  ...SessionHand.Move.fields,
  checkpoint: Schema.NullOr(SessionHand.Checkpoint).annotate({
    description: "The copy that moves, when the old device is offline. Null: the files move as they are.",
  }),
}).annotate({ identifier: "Ren.AgentMoved" })

const HandsGroup = HttpApiGroup.make("hands")
  .add(
    HttpApiEndpoint.post("environments.access", "/host/sessions/:id/environment/access", {
      params: SessionParams,
      query: HandQuery,
      success: Hand.Access,
      error: [EnvironmentNotFoundError, EnvironmentUnavailableError, EnvironmentStartingError],
    }),
    HttpApiEndpoint.post("environments.release", "/host/sessions/:id/environment/release", { params: SessionParams }),
    HttpApiEndpoint.post("hands.access", "/host/sessions/:id/hand/access", {
      params: SessionParams,
      query: HandQuery,
      success: Hand.Access,
      error: [HandNotFoundError, HandStartingError, HandFailedError, HandOfflineError, SessionMovingError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "hands.access",
        summary: "Get access to a session's hand",
        description:
          "Name the machine and directory of a session of the brain, with a fresh hand token. Ren checks that the session belongs to the brain of the brain token. `HandStartingError` means the session’s machine is still starting: ask again in 2 s.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("hands.renew", "/host/sessions/:id/hand/renew", {
      params: SessionParams,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "hands.renew",
        summary: "Renew a session's reservation on its hand",
        description: "Say that a turn of a session ended. The session keeps its reservation on its hand from now.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("hands.offers", "/host/sessions/:id/hand/offers", {
      params: SessionParams,
      success: SessionHand.Offers,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "hands.offers",
        summary: "List the devices that a session can move to",
        description: "The device menu of the session, without the device that it uses now.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("hands.move", "/host/sessions/:id/hand/move", {
      params: SessionParams,
      payload: AgentMove,
      success: AgentMoved,
      error: MoveRefusedError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "hands.move",
        summary: "Move a session to another device for its agent",
        description:
          "An agent moves its chat because a person asked in this turn, or because the chat’s device is offline and Ren has a copy of its files. Ren refuses it when the owner of a device turned moves by agents off.",
      }),
    ),
  )
  .middleware(BrainAuthentication)
  .annotateMerge(OpenApi.annotations({ title: "hands" }))

export interface FileLink extends Schema.Schema.Type<typeof FileLink> {}
export const FileLink = Schema.Struct({
  url: Schema.String,
  headers: Schema.Record(Schema.String, Schema.String),
  expiresAt: Schema.DateTimeUtc,
  saveAs: Schema.optionalKey(Drive.Path),
}).annotate({ identifier: "Ren.FileLink" })

export interface CheckpointStarted extends Schema.Schema.Type<typeof CheckpointStarted> {}
export const CheckpointStarted = Schema.Struct({
  key: Schema.String,
  link: FileLink,
  unless: Schema.NullOr(Schema.String).annotate({
    description: "The fingerprint of the copy that Ren has. The hand sends nothing when its files still have it.",
  }),
  last: Schema.optionalKey(FileLink).annotate({
    description:
      "A download of the copy that Ren has. The hand takes a file from it that never stands still, because the new copy replaces it.",
  }),
  maxBytes: Schema.Int,
}).annotate({ identifier: "Ren.CheckpointStarted" })

export const CheckpointResult = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("saved"),
    key: Schema.String,
    sizeBytes: Schema.Int,
    fingerprint: Schema.String,
    repositories: Schema.Array(SessionFiles.Repository),
  }),
  Schema.Struct({ type: Schema.Literal("unchanged"), key: Schema.String }),
  Schema.Struct({ type: Schema.Literal("failed"), key: Schema.String, reason: Schema.String }),
]).annotate({ identifier: "Ren.CheckpointResult" })
export type CheckpointResult = typeof CheckpointResult.Type

const CheckpointsGroup = HttpApiGroup.make("checkpoints")
  .add(
    HttpApiEndpoint.post("checkpoints.start", "/host/sessions/:id/checkpoint", {
      params: SessionParams,
      query: Schema.Struct({
        machineId: Schema.optional(
          Machine.ID.annotate({
            description: "The machine that will send the copy. Ren refuses it when the chat is on another one now.",
          }),
        ),
      }),
      success: CheckpointStarted,
      error: LinkRefusedError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "checkpoints.start",
        summary: "Start a copy of a session's files",
        description:
          "Give a short-lived URL that takes one PUT of the session’s unpushed work. Only a person’s own device sends copies, while its owner allows it. A later start replaces an earlier one.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("checkpoints.finish", "/host/sessions/:id/checkpoint/finish", {
      params: SessionParams,
      payload: CheckpointResult,
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "checkpoints.finish",
        summary: "Finish a copy of a session's files",
        description:
          "Say how the upload of `key` ended. A complete copy replaces the one before it. A key that a later start replaced changes nothing.",
      }),
    ),
  )
  .middleware(BrainAuthentication)
  .annotateMerge(OpenApi.annotations({ title: "checkpoints" }))

const ArtifactParams = { id: Artifact.ID }

const ArtifactsGroup = HttpApiGroup.make("artifacts")
  .add(
    HttpApiEndpoint.post("artifacts.upload", "/host/artifacts/:id/uploads", {
      params: ArtifactParams,
      success: Artifact.Upload,
      error: [ArtifactNotFoundError, ArtifactConflictError, ArtifactFailedError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "artifacts.upload",
        summary: "Start an artifact upload",
        description:
          "Give a short-lived URL that takes one PUT of the artifact’s source archive. The bytes go straight to storage, not through Ren.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("artifacts.deploy", "/host/artifacts/:id", {
      params: ArtifactParams,
      payload: Artifact.DeployInput,
      success: Artifact.Deployment.annotate({ httpApiStatus: 202 }),
      error: [ArtifactNotFoundError, ArtifactConflictError, ArtifactInvalidError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "artifacts.deploy",
        summary: "Publish an artifact",
        description:
          "Queue a durable deployment of an upload and return it as deploying. The deployment checks the upload, keeps a copy and serves it; a bad upload ends it as failed with the reason. Read status before reporting the artifact as live.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("artifacts.status", "/host/artifacts/:id/deployments/:deploymentId", {
      params: { ...ArtifactParams, deploymentId: Artifact.DeploymentID },
      success: Artifact.Deployment,
      error: ArtifactNotFoundError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "artifacts.status",
        summary: "Read artifact deployment status",
        description:
          "Read one deployment or stop: its deploying, stopping, ready, failed or stopped status, URL and error.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("artifacts.read", "/host/artifacts/:id", {
      params: ArtifactParams,
      success: Artifact.Info,
      error: ArtifactNotFoundError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "artifacts.read",
        summary: "Read an artifact",
        description:
          "Read an artifact’s title, entry, URL, its deployment in progress and its published deployment. Its files are in the archive that artifacts.download links to.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("artifacts.download", "/host/artifacts/:id/download", {
      params: ArtifactParams,
      success: Artifact.Archive,
      error: [ArtifactNotFoundError, ArtifactFailedError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "artifacts.download",
        summary: "Download an artifact’s source archive",
        description: "Give a short-lived URL of the last published source archive, which a hand unpacks into a folder.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("artifacts.stop", "/host/artifacts/:id", {
      params: ArtifactParams,
      query: Artifact.StopInput,
      success: Artifact.Deployment.annotate({ httpApiStatus: 202 }),
      error: [ArtifactNotFoundError, ArtifactConflictError, ArtifactInvalidError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "artifacts.stop",
        summary: "Remove an artifact deployment",
        description:
          "Queue a durable stop of an artifact and return it as stopping, or the stop that runs. The stop ends the deployment in progress and stops serving the artifact. Ren keeps its record, source files and application data.",
      }),
    ),
  )
  .middleware(BrainAuthentication)
  .annotateMerge(OpenApi.annotations({ title: "artifacts" }))

const TokenGroup = HttpApiGroup.make("token")
  .add(
    HttpApiEndpoint.post("token.refresh", "/host/token/refresh", { success: BrainToken.Refreshed }).annotateMerge(
      OpenApi.annotations({
        identifier: "token.refresh",
        summary: "Refresh a brain token",
        description: "Sign a fresh brain token for the brain named by a valid brain token.",
      }),
    ),
  )
  .middleware(BrainAuthentication)
  .annotateMerge(OpenApi.annotations({ title: "token" }))

export const RenApi = HttpApi.make("ren")
  .add(PullGroup)
  .add(ModelsGroup)
  .add(HandsGroup)
  .add(CheckpointsGroup)
  .add(ArtifactsGroup)
  .add(FilesApi.Group.middleware(BrainAuthentication))
  .add(TokenGroup)
  .annotateMerge(
    OpenApi.annotations({
      title: "Ren API",
      version: "0.0.0",
      description:
        "Internal API a brain calls with its brain token: to pull its settings and models, to refresh its model keys and brain token, to get access to a session’s hand, to save copies of its files, and to publish artifacts.",
    }),
  )
