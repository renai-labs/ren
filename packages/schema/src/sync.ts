export * as Sync from "./sync.js"

import { Schema } from "effect"
import { Session } from "./session.js"

const Json = Schema.String.annotate({ description: "The exact JSON text of the OpenCode column." })

const EpochMillis = Schema.Int.annotate({ description: "Epoch milliseconds." })

export const OpenCodeSessionRow = Schema.Struct({
  id: Session.ID.annotate({ description: "The session ID. OpenCode and Ren use the same ID for a session." }),
  parent_id: Schema.NullOr(Session.ID).annotate({
    description:
      "The parent session that the host reports. Ren keeps its own parent from the upload that adopts the session, and ignores this value on commit.",
  }),
  project_id: Schema.String,
  workspace_id: Schema.NullOr(Schema.String),
  slug: Schema.String,
  directory: Schema.String,
  path: Schema.NullOr(Schema.String),
  title: Schema.NullOr(Schema.String),
  version: Schema.String,
  summary_additions: Schema.NullOr(Schema.Int),
  summary_deletions: Schema.NullOr(Schema.Int),
  summary_files: Schema.NullOr(Schema.Int),
  metadata: Schema.NullOr(Json),
  cost: Schema.Finite,
  tokens_input: Schema.Int,
  tokens_output: Schema.Int,
  tokens_reasoning: Schema.Int,
  tokens_cache_read: Schema.Int,
  tokens_cache_write: Schema.Int,
  permission: Schema.NullOr(Json),
  agent: Schema.NullOr(Schema.String),
  model: Schema.NullOr(Json),
  time_created: EpochMillis,
  time_updated: EpochMillis,
  time_idle: Schema.NullOr(EpochMillis),
  time_viewed: Schema.NullOr(EpochMillis),
  idle_outcome: Schema.NullOr(Schema.String),
  time_archived: Schema.NullOr(EpochMillis),
  time_suspended: Schema.NullOr(EpochMillis).annotate({
    description: "Set while the session runs. Ren shows the session as busy when it is set.",
  }),
}).annotate({
  identifier: "Sync.OpenCodeSessionRow",
  description:
    "The columns of an OpenCode `session_v2` row that restore and the display of a session need. Ren does not keep `fork_session_id` and `fork_boundary`, because a restored chat does not keep its fork lineage; `revert`, because it syncs as `revertMessageId`; `summary_diffs`, because it holds whole patches; or `share_url`, `time_compacting` and `resume_attempts`, because they are internal to OpenCode.",
})
export interface OpenCodeSessionRow extends Schema.Schema.Type<typeof OpenCodeSessionRow> {}

export const OpenCodeInboxRow = Schema.Struct({
  id: Schema.String,
  session_id: Session.ID,
  type: Schema.String,
  payload: Json,
  delivery: Schema.String,
  enqueued_seq: Schema.Int.annotate({ description: "The order of the inbox: a lower value is delivered first." }),
  time_created: EpochMillis,
}).annotate({
  identifier: "Sync.OpenCodeInboxRow",
  description: "A message that waits in an OpenCode chat’s inbox, such as a queued prompt (E110).",
})
export interface OpenCodeInboxRow extends Schema.Schema.Type<typeof OpenCodeInboxRow> {}

export const OpenCodeJobRow = Schema.Struct({
  notification_id: Schema.String.annotate({
    description: "The ID of the message that reports the job’s end. The report is admitted once under this ID.",
  }),
  id: Schema.String,
  session_id: Session.ID.annotate({ description: "The chat that is told when the job ends." }),
  child_session_id: Schema.NullOr(Session.ID).annotate({ description: "The subagent’s chat, for a subagent job." }),
  kind: Schema.String.annotate({ description: "What the job runs, such as shell, subagent or image." }),
  title: Schema.NullOr(Schema.String).annotate({
    description: "The command, the subagent’s description or the file path.",
  }),
  status: Schema.String.annotate({ description: "running, or how it ended before its report was admitted." }),
  output: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  time_created: EpochMillis,
}).annotate({
  identifier: "Sync.OpenCodeJobRow",
  description:
    "Background work of an OpenCode chat whose report the chat has not received yet: a row of OpenCode’s `job` table without its recovery data.",
})
export interface OpenCodeJobRow extends Schema.Schema.Type<typeof OpenCodeJobRow> {}

export const RestoredChat = Schema.Struct({
  id: Session.ID,
  harness: Session.Harness,
  harnessVersion: Schema.NullOr(Schema.String).annotate({ description: "The harness version of the last upload." }),
  parentId: Schema.NullOr(Session.ID),
  revertMessageId: Schema.NullOr(Schema.String).annotate({
    description: "The first message that a staged revert hides, or null.",
  }),
  session: Schema.NullOr(OpenCodeSessionRow).annotate({ description: "Null when the chat has no transcript in Ren." }),
  start: Schema.optionalKey(Session.StartInput).annotate({
    description: "Present when the chat has no transcript: the start input, with the first message.",
  }),
  inbox: Schema.Array(OpenCodeInboxRow).annotate({ description: "The chat’s queued messages, in order." }),
  jobs: Schema.optionalKey(Schema.Array(OpenCodeJobRow)).annotate({
    description: "The chat’s background work that had not reported, in the order it started.",
  }),
  directory: Schema.optionalKey(Schema.String).annotate({
    description:
      "The top chat’s folder on the hand its brain applied. With `start`, as a start from Ren would give it; with `session`, the workspace the chat gets back, also when it had none before.",
  }),
}).annotate({
  identifier: "Sync.RestoredChat",
  description: "One chat of a restored group. Its messages are read page by page with `sync.messages`.",
})
export interface RestoredChat extends Schema.Schema.Type<typeof RestoredChat> {}

export const OpenCodeMessageRow = Schema.Struct({
  id: Schema.String,
  session_id: Session.ID,
  type: Schema.String,
  seq: Schema.Int.annotate({
    description: "The OpenCode event that made the row. Restore reads messages in `(seq, id)` order.",
  }),
  data: Json,
}).annotate({
  identifier: "Sync.OpenCodeMessageRow",
  description:
    "The columns of an OpenCode `session_message` row that restore needs. OpenCode decodes a message from `id`, `type` and `data`, and `data` holds the message times, so Ren does not keep `time_created` and `time_updated`. An assistant message’s `data` carries its content from OpenCode’s `session_part` rows.",
})
export interface OpenCodeMessageRow extends Schema.Schema.Type<typeof OpenCodeMessageRow> {}

export const maxBodyBytes = 32 * 1024 * 1024

export interface Cursor extends Schema.Schema.Type<typeof Cursor> {}
export const Cursor = Schema.Struct({ seq: Schema.Int, id: Schema.String }).annotate({
  identifier: "Sync.Cursor",
  description: "The last message of a page. The next page starts after it in `(seq, id)` order.",
})

export interface Checkpoint extends Schema.Schema.Type<typeof Checkpoint> {}
export const Checkpoint = Schema.Struct({
  id: Session.ID,
  syncSeq: Schema.NullOr(Schema.Int).annotate({
    description: "The OpenCode checkpoint of the last committed pass. Null forces the next pass.",
  }),
  timeSuspended: Schema.NullOr(EpochMillis).annotate({ description: "The `time_suspended` of the Ren copy." }),
}).annotate({ identifier: "Sync.Checkpoint" })
