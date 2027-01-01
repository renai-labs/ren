import { Session } from "@ren/schema/session"
import { Sync } from "@ren/schema/sync"
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { StaleUploadError } from "./errors.js"
import { BrainAuthentication } from "./ren-api.js"

const SessionParams = { id: Session.ID }

const UploadParams = { id: Session.ID, upload: Schema.Int }

const MessagesQuery = Schema.Struct({
  afterSeq: Schema.optionalKey(Schema.Int),
  afterId: Schema.optionalKey(Schema.String),
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })),
}).check(
  Schema.makeFilter((query) => "afterSeq" in query === "afterId" in query || "Send afterSeq and afterId together"),
)

export const Commit = Schema.Struct({
  session: Sync.OpenCodeSessionRow,
  seq: Schema.Int.annotate({ description: "The OpenCode checkpoint that the host read before the messages." }),
  ids: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description:
      "Every message of the session. Without `deletedIds`, Ren marks each message that is not here removed. A brain sends it only for a session that it has completely.",
  }),
  deletedIds: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description:
      "The messages that OpenCode deleted. With it, Ren marks only these removed and does not read `ids`. An older brain leaves it out.",
  }),
  revertMessageId: Schema.optionalKey(Schema.NullOr(Schema.String)).annotate({
    description: "The first message that the session’s staged revert hides, or null.",
  }),
  revert: Schema.optionalKey(Sync.StagedRevert).annotate({
    description: "The files of that staged revert. An older brain leaves it out.",
  }),
  inbox: Schema.optionalKey(Schema.Array(Sync.OpenCodeInboxRow)).annotate({
    description: "The session’s queued messages. Ren replaces the ones it has.",
  }),
  harnessVersion: Schema.optionalKey(Schema.String).annotate({
    description: "The version of the harness that wrote the rows. Ren keeps the last one sent.",
  }),
  isAnnounced: Schema.optionalKey(Schema.Boolean).annotate({
    description:
      "The brain wrote the number of this upload on its disk. An older brain leaves it out. Ren then keeps no number, because that disk would look older than its own save.",
  }),
}).check(Schema.makeFilter((commit) => "ids" in commit || "deletedIds" in commit || "Send ids or deletedIds"))

const SyncGroup = HttpApiGroup.make("sync")
  .add(
    HttpApiEndpoint.post("sync.checkpoints", "/host/sync/checkpoints", {
      success: Schema.Struct({ sessions: Schema.Array(Sync.Checkpoint) }),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "sync.checkpoints",
        summary: "Read the checkpoints",
        description: "Read the Ren copy of each session in the scope of the brain token.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("sync.startUpload", "/host/sync/sessions/:id/uploads", {
      params: SessionParams,
      payload: Schema.Struct({
        harness: Session.Harness,
        parentId: Schema.NullOr(Session.ID).annotate({
          description:
            "The parent that the host reports. Ren adopts an unknown session when its parent is in the scope.",
        }),
        base: Schema.optionalKey(Sync.Base).annotate({
          description:
            "The saved copy that this save starts from. Ren refuses the upload when it has a later one. An older brain leaves it out.",
        }),
      }),
      success: Schema.Struct({ upload: Schema.Int }),
      error: StaleUploadError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "sync.startUpload",
        summary: "Start an upload",
        description: "Open a new upload of a session. Writes of an older upload of the session fail from now on.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("sync.uploadMessages", "/host/sync/sessions/:id/uploads/:upload/messages", {
      params: UploadParams,
      payload: Schema.Struct({ messages: Schema.Array(Sync.OpenCodeMessageRow) }),
      error: StaleUploadError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "sync.uploadMessages",
        summary: "Upload messages",
        description: "Write a batch of message rows to the open upload.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("sync.commit", "/host/sync/sessions/:id/uploads/:upload/commit", {
      params: UploadParams,
      payload: Commit,
      error: StaleUploadError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "sync.commit",
        summary: "Commit an upload",
        description: "Write the session row, mark the messages that the brain deleted removed, and close the upload.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("sync.restore", "/host/sync/restore", {
      payload: Schema.Struct({ sessionId: Session.ID }),
      success: Schema.Struct({ chats: Schema.Array(Sync.RestoredChat) }),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "sync.restore",
        summary: "Restore a session tree",
        description:
          "Close the open uploads of the tree and clear its checkpoints. Return the session rows of the tree, each parent before its children.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("sync.messages", "/host/sync/sessions/:id/messages", {
      params: SessionParams,
      query: MessagesQuery,
      success: Schema.Struct({ messages: Schema.Array(Sync.OpenCodeMessageRow), next: Schema.NullOr(Sync.Cursor) }),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "sync.messages",
        summary: "Read messages",
        description: "Read one page of the message rows of a session in `(seq, id)` order.",
      }),
    ),
  )
  .middleware(BrainAuthentication)
  .annotateMerge(OpenApi.annotations({ title: "sync" }))

export const SyncApi = HttpApi.make("sync")
  .add(SyncGroup)
  .annotateMerge(
    OpenApi.annotations({
      title: "Ren Sync API",
      version: "0.0.0",
      description: `Internal API a brain calls to upload and restore its sessions. Ren refuses a body larger than ${Sync.maxBodyBytes} bytes.`,
    }),
  )
