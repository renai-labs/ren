export * as SessionFilesApi from "./session-files-api.js"

import { Hand } from "@ren/schema/hand"
import { SessionFiles } from "@ren/schema/session-files"
import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"

export interface Link extends Schema.Schema.Type<typeof Link> {}
export const Link = Schema.Struct({
  url: Schema.String,
  headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
}).annotate({ identifier: "Executor.Link", description: "One file, one direction, valid for 15 minutes." })

const OlderFolders = Schema.optionalKey(Schema.Array(Hand.Directory)).annotate({
  description:
    "Folders beside the chat’s own that a move renamed. They can have work of the chat, and they do not move.",
})

export interface Inspection extends Schema.Schema.Type<typeof Inspection> {}
export const Inspection = Schema.Struct({
  repositories: Schema.Array(
    Schema.Struct({
      ...SessionFiles.Repository.fields,
      unpushedCommits: Schema.Int,
      changedFiles: Schema.Int,
      isWorktree: Schema.Boolean,
    }),
  ),
  isEmpty: Schema.optionalKey(Schema.Boolean).annotate({
    description:
      "Nothing is there, not even an empty folder, so there is nothing to pack. An executor from before this field does not say it.",
  }),
  isMissing: Schema.optionalKey(Schema.Literal(true)).annotate({
    description: "The folder does not exist. A chat that ran nothing here has none, and a person can have renamed it.",
  }),
  otherFiles: Schema.Int,
  sizeBytes: Schema.Int.annotate({ description: "About how large the pack will be." }),
  leftBehind: Schema.Array(Schema.String),
  olderFolders: OlderFolders,
}).annotate({ identifier: "Executor.Inspection" })

const OnlyHere = Schema.optionalKey(Schema.Array(Schema.String)).annotate({
  description:
    "The entries of `leftBehind` that are work of a person and that exist nowhere else, such as an edited file that needs a program of its owner to be read. The other entries can be made again.",
})

const IsStorageAway = Schema.optionalKey(Schema.Boolean).annotate({
  description:
    "Ren’s storage did not answer, so the call can work later. The files and the machine are not the reason.",
})

export class SessionFilesError extends Schema.TaggedError<SessionFilesError>()("SessionFilesError", {
  message: Schema.String,
}) {}

export class RepositoryFailedError extends Schema.TaggedError<RepositoryFailedError>()("RepositoryFailedError", {
  path: Schema.String,
  url: Schema.String,
  message: Schema.String,
}) {}

export interface PrepareInput extends Schema.Schema.Type<typeof PrepareInput> {}
export const PrepareInput = Schema.Struct({
  folder: Hand.Directory,
  moveId: SessionFiles.MoveID,
  repositories: Schema.Array(SessionFiles.Repository),
  variables: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)).annotate({
    description:
      "For git on a cloud hand: the chat’s variables and placeholders. A device gets none and uses the login of its owner.",
  }),
}).annotate({ identifier: "Executor.PrepareInput" })

export class PackFailedError extends Schema.TaggedError<PackFailedError>()("PackFailedError", {
  reason: Schema.Literals(["tooLarge", "tooSlow", "linkExpired", "noFolder", "failed"]),
  message: Schema.String,
  sizeBytes: Schema.optionalKey(Schema.Int),
  isStorageAway: IsStorageAway,
}) {}

export interface PackInput extends Schema.Schema.Type<typeof PackInput> {}
export const PackInput = Schema.Struct({
  folder: Hand.Directory,
  link: Link,
  maxBytes: Schema.Int,
  withinMs: Schema.Int,
  mustExist: Schema.optionalKey(Schema.Boolean).annotate({
    description: "Fails with `noFolder` if the folder is gone. Without it, such a pack is empty.",
  }),
  unless: Schema.optionalKey(Schema.String).annotate({
    description: "Sends nothing when the fingerprint is still this one.",
  }),
  last: Schema.optionalKey(Link).annotate({
    description:
      "A download of the last copy, which this pack replaces. A file that never stands still is taken from it. With `unless` and without this link, a pack with such a file fails, so the last copy stays.",
  }),
}).annotate({ identifier: "Executor.SessionPackInput" })

export interface Packed extends Schema.Schema.Type<typeof Packed> {}
export const Packed = Schema.Struct({
  isSent: Schema.Boolean,
  fingerprint: Schema.String,
  sizeBytes: Schema.Int,
  repositories: Schema.Array(SessionFiles.Repository),
  leftBehind: Schema.Array(Schema.String),
  onlyHere: OnlyHere,
  olderFolders: OlderFolders,
}).annotate({ identifier: "Executor.Packed" })

export class UnpackFailedError extends Schema.TaggedError<UnpackFailedError>()("UnpackFailedError", {
  reason: Schema.Literals(["sameName", "newerFormat", "noSpace", "linkExpired", "tooSlow", "failed"]),
  message: Schema.String,
  paths: Schema.optionalKey(Schema.Array(Schema.String)),
  isStorageAway: IsStorageAway,
}) {}

export interface UnpackInput extends Schema.Schema.Type<typeof UnpackInput> {}
export const UnpackInput = Schema.Struct({
  folder: Hand.Directory,
  moveId: SessionFiles.MoveID,
  link: Link,
  withinMs: Schema.Int,
  staysAside: Schema.optionalKey(Schema.Boolean).annotate({
    description:
      "Makes the files ready beside the chat’s folder and changes nothing else. The next call without it puts them in place. An executor from before this field puts them in place at once.",
  }),
}).annotate({ identifier: "Executor.SessionUnpackInput" })

export interface Unpacked extends Schema.Schema.Type<typeof Unpacked> {}
export const Unpacked = Schema.Struct({
  renamedFolder: Schema.NullOr(Hand.Directory).annotate({
    description: "Where the older folder of this chat is now.",
  }),
  olderFolders: Schema.optionalKey(Schema.Array(Hand.Directory)).annotate({
    description:
      "Every folder that a move renamed here and that still exists, the oldest first, with `renamedFolder` as the last. A move that Ren did not end can have told nobody.",
  }),
  leftBehind: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description: "What the pack says that it does not have.",
  }),
}).annotate({ identifier: "Executor.Unpacked" })

export const Rpcs = RpcGroup.make(
  Rpc.make("sessionFiles.inspect", {
    payload: { folder: Hand.Directory },
    success: Inspection,
    error: SessionFilesError,
  }),
  Rpc.make("sessionFiles.prepare", {
    payload: PrepareInput,
    error: Schema.Union([RepositoryFailedError, SessionFilesError]),
  }),
  Rpc.make("sessionFiles.pack", { payload: PackInput, success: Packed, error: PackFailedError }),
  Rpc.make("sessionFiles.unpack", { payload: UnpackInput, success: Unpacked, error: UnpackFailedError }),
)

export const answerWithinMs = {
  "sessionFiles.inspect": 60_000,
  "sessionFiles.prepare": 600_000,
  "sessionFiles.pack": 300_000,
  "sessionFiles.unpack": 300_000,
} as const
