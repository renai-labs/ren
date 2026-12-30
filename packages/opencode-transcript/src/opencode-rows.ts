export * as OpenCodeRows from "./opencode-rows.js"

import { fromRow } from "@opencode/core/session/info"
import { Agent } from "@opencode/schema/agent"
import { ProjectID } from "@opencode/schema/project-id"
import { SessionID } from "@opencode/schema/session-id"
import { SessionLegacy } from "@opencode/schema/session-legacy"
import { SessionMessage } from "@opencode/schema/session-message"
import { WorkspaceID } from "@opencode/schema/workspace-id"
import { Sync } from "@ren/schema/sync"
import { Effect, Exit, Option, Record, Schema, Struct } from "effect"

const JsonColumn = <S extends Schema.Top>(schema: S) => Schema.NullOr(Schema.fromJsonString(schema))

const SessionRow = Schema.Struct({
  ...Sync.OpenCodeSessionRow.fields,
  id: SessionID,
  parent_id: Schema.NullOr(SessionID),
  project_id: ProjectID,
  workspace_id: Schema.NullOr(WorkspaceID),
  agent: Schema.NullOr(Agent.ID),
  metadata: JsonColumn(Schema.Record(Schema.String, Schema.Json)),
  permission: JsonColumn(
    Schema.Array(
      Schema.Struct({
        action: Schema.String,
        resource: Schema.String,
        effect: Schema.Literals(["allow", "deny", "ask"]),
      }),
    ),
  ),
  model: JsonColumn(
    Schema.Struct({ id: Schema.String, providerID: Schema.String, variant: Schema.optionalKey(Schema.String) }),
  ),
  idle_outcome: Schema.NullOr(Schema.Literals(["succeeded", "failed", "interrupted"])),
})

const MessageData = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))

export const session = (row: unknown) =>
  fromRow({
    ...Schema.decodeUnknownSync(SessionRow)(row),
    fork_session_id: null,
    fork_boundary: null,
    share_url: null,
    summary_diffs: null,
    revert: null,
    time_compacting: null,
    time_busy: null,
    resume_attempts: 0,
    doorbell: false,
  })

const input = (row: typeof Sync.OpenCodeMessageRow.Type, data: typeof MessageData.Type) => ({
  ...SessionLegacy.message(row.type, data),
  id: row.id,
  type: row.type,
})

export const stored = (row: typeof Sync.OpenCodeMessageRow.Type) =>
  input(row, Schema.decodeUnknownSync(MessageData)(row.data))

export const message = (row: typeof Sync.OpenCodeMessageRow.Type) =>
  Exit.match(Schema.decodeUnknownExit(MessageData)(row.data), {
    onFailure: Exit.failCause,
    onSuccess: (data) => Schema.decodeUnknownExit(SessionMessage.Info)(input(row, data)),
  })

const interrupted = { type: "aborted", message: "Interrupted when the chat’s machine was updated or replaced." }

// oxlint-disable-next-line ren/no-comments -- OpenCode's import drops a turn, shell or compaction that still runs, so it comes back ended.
export const interruptUnfinished = (message: SessionMessage.Info): SessionMessage.Info => {
  if (message.type === "shell" && message.status === "running")
    return Struct.assign(message, {
      status: "killed" as const,
      time: { ...message.time, completed: message.time.created },
    })
  if (message.type === "compaction" && message.status === "running")
    return { ...Struct.omit(message, ["summary"]), status: "failed", error: interrupted }
  if (message.type !== "assistant" || message.time.completed) return message
  const completed = message.time.streamed ?? message.time.firstToken ?? message.time.created
  return Struct.assign(message, {
    error: interrupted,
    time: { ...message.time, completed },
    content: message.content.map((part) =>
      part.type !== "tool" || part.state.status === "completed" || part.state.status === "error"
        ? part
        : Struct.assign(part, {
            state: {
              status: "error" as const,
              input: part.state.status === "running" ? part.state.input : {},
              error: interrupted,
            },
            time: { ...part.time, completed },
          }),
    ),
  })
}

const StoredData = Schema.fromJsonString(
  Schema.StructWithRest(Schema.Struct({ content: Schema.optional(Schema.Array(Schema.Json)) }), [
    Schema.Record(Schema.String, Schema.Json),
  ]),
)

const Part = Schema.fromJsonString(Schema.Json)

// oxlint-disable-next-line ren/no-comments -- OpenCode's order: part rows, then content an older build wrote inline.
export const withParts = Effect.fnUntraced(function* (
  row: Sync.OpenCodeMessageRow,
  parts: ReadonlyArray<string>,
): Effect.fn.Return<Sync.OpenCodeMessageRow, Schema.SchemaError> {
  if (parts.length === 0) return row
  const data = yield* Schema.decodeUnknownEffect(StoredData)(row.data)
  const content = yield* Effect.forEach(parts, (part) => Schema.decodeUnknownEffect(Part)(part))
  return Struct.assign(row, {
    data: JSON.stringify(Record.set(data, "content", [...content, ...(data.content ?? [])])),
  })
})

export const tooLarge = "Output too large, not saved."

const Created = Schema.fromJsonString(Schema.Struct({ time: Schema.Struct({ created: Schema.Number }) }))

// oxlint-disable-next-line ren/no-comments -- A message larger than the sync limit syncs as a short synthetic message with its id and time, so the rest of its chat syncs and a restore still has the message's place.
export const standIn = (row: Sync.OpenCodeMessageRow): Sync.OpenCodeMessageRow => ({
  id: row.id,
  session_id: row.session_id,
  seq: row.seq,
  type: "synthetic",
  data: JSON.stringify({
    time: {
      created: Option.match(Schema.decodeUnknownOption(Created)(row.data), {
        onNone: () => 0,
        onSome: (found) => found.time.created,
      }),
    },
    text: tooLarge,
  }),
})
