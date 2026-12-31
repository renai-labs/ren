export * as DriveApi from "./drive-api.js"

import { Drive } from "@ren/schema/drive"
import { Hand } from "@ren/schema/hand"
import { Space } from "@ren/schema/space"
import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import { HandApi } from "./hand-api.js"

export interface Link extends Schema.Schema.Type<typeof Link> {}
export const Link = Schema.Struct({
  url: Schema.String,
  headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
}).annotate({ identifier: "Executor.FileLink", description: "One file, one direction, valid for 15 minutes." })

export class TransferFailedError extends Schema.TaggedError<TransferFailedError>()("TransferFailedError", {
  path: Schema.String,
  reason: Schema.Literals(["linkExpired", "changed", "tooLarge", "noSpace", "failed"]),
  message: Schema.String,
}) {}

export interface File extends Schema.Schema.Type<typeof File> {}
export const File = Schema.Struct({
  path: Drive.Path,
  sizeBytes: Schema.Int,
  tag: Schema.String.annotate({ description: "The version of the file in Ren’s storage." }),
}).annotate({ identifier: "Executor.DriveFile" })

export interface OpenInput extends Schema.Schema.Type<typeof OpenInput> {}
export const OpenInput = Schema.Struct({
  spaceId: Space.ID,
  kind: Drive.Kind,
  folder: Hand.Directory.annotate({ description: "A folder directly in the device’s folder of drives." }),
  access: Drive.Access,
  listId: Schema.String.annotate({
    description: "One id for all pages of one list. A page of another list starts from the beginning.",
  }),
  page: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
    description: "From 0. A page that is there already is replaced.",
  }),
  files: Schema.Array(File).check(Schema.isMaxLength(5000)),
  isLast: Schema.Boolean,
  isCopied: Schema.Boolean.annotate({
    description: "False for a large drive: a file comes only when somebody asks for it.",
  }),
}).annotate({
  identifier: "Executor.DriveOpenInput",
  description:
    "The list of the drive, in pages. The first page is sent before the list is read, so that the executor knows what is newer than the list. The last page starts the copy.",
})

// oxlint-disable-next-line ren/no-comments -- One version of one file in one direction, as the executor offered it. The same version has the same id when it is offered again. The executor takes no link and no answer for an offer that a newer version replaced.
const Offer = Schema.String

export interface Ref extends Schema.Schema.Type<typeof Ref> {}
export const Ref = Schema.Struct({ spaceId: Space.ID, kind: Drive.Kind }).annotate({ identifier: "Executor.DriveRef" })

export const Event = Schema.Union([
  Schema.Struct({ type: Schema.Literal("wantsList") }).annotate({
    description: "The executor has no list since its start. It saves nothing before `drive.open` gives it one.",
  }),
  Schema.Struct({
    type: Schema.Literal("wantsDownload"),
    offer: Offer,
    path: Drive.Path,
    tag: Schema.String,
    isWaitedFor: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("wantsUpload"),
    offer: Offer,
    path: Drive.Path,
    sizeBytes: Schema.Int,
    sha256: Schema.String,
    basedOn: Schema.NullOr(Schema.String).annotate({
      description: "The tag of the copy that was changed. Null for a new file.",
    }),
  }),
  Schema.Struct({ type: Schema.Literal("saved"), offer: Offer, path: Drive.Path }),
  Schema.Struct({ type: Schema.Literal("failed"), path: Drive.Path, message: Schema.String }),
  Schema.Struct({ type: Schema.Literal("idle") }).annotate({
    description:
      "Every change of the folder is in the drive, or Ren refused it for good. Sent again and again, so that a dead line is noticed.",
  }),
  Schema.Struct({ type: Schema.Literal("busy") }).annotate({
    description: "In place of `idle` while a change waits, also one that a program still writes.",
  }),
  Schema.Struct({ type: Schema.Literal("later") }).annotate({
    description: "In place of `idle` when each change that is left failed and waits for its next try.",
  }),
]).annotate({ identifier: "Executor.DriveEvent" })
export type Event = typeof Event.Type

export const Answer = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("saved"),
    sha256: Schema.String,
    tag: Schema.String,
    saveAs: Schema.optionalKey(Drive.Path),
  }).annotate({
    description: "The drive has this version already: an earlier upload arrived and its answer was lost.",
  }),
  Schema.Struct({ type: Schema.Literal("refused"), message: Schema.String }).annotate({
    description: "Ren gives no link for this file, such as for a file that is too large.",
  }),
]).annotate({ identifier: "Executor.DriveAnswer" })
export type Answer = typeof Answer.Type

export const maxAtOnce = 4

// oxlint-disable-next-line ren/no-comments -- The folder of all drives on a device, from the folder of one of its chats. The brain names each drive in it, and the executor takes only those, so both must find the same one, also on a computer whose chats are not in ~/.ren/chats.
export const rootOf = (chat: Hand.Directory) => `${Hand.sharedDirectoryOf({ directory: chat })}/drive`

const folderNames: Record<Drive.Kind, (spaceId: string) => string> = {
  space: (spaceId) => spaceId,
  org: (spaceId) => `${spaceId}-organization`,
}

export const folderOf = (chat: Hand.Directory, ref: Ref) => `${rootOf(chat)}/${folderNames[ref.kind](ref.spaceId)}`

const Name = { ...Ref.fields, path: Drive.Path }

export const Rpcs = RpcGroup.make(
  Rpc.make("files.download", {
    payload: { path: Schema.String, link: Link },
    error: Schema.Union([TransferFailedError, HandApi.FileSystemError]),
  }),
  Rpc.make("drive.open", { payload: OpenInput, error: HandApi.FileSystemError }),
  Rpc.make("drive.work", { payload: Ref, success: Event, stream: true }),
  Rpc.make("drive.transfer", {
    payload: {
      ...Name,
      offer: Offer,
      direction: Schema.Literals(["download", "upload"]),
      link: Link,
      saveAs: Schema.optionalKey(Drive.Path).annotate({
        description: "The new name, when somebody else changed the file in the drive.",
      }),
    },
    success: Schema.Struct({ tag: Schema.String }),
    error: TransferFailedError,
  }),
  Rpc.make("drive.answer", { payload: { ...Name, offer: Offer, answer: Answer } }),
  Rpc.make("drive.fetch", {
    payload: Name,
    error: Schema.Union([HandApi.FileNotFoundError, TransferFailedError]),
  }),
  Rpc.make("drive.put", {
    payload: { ...Name, from: Schema.String },
    error: Schema.Union([
      HandApi.FileNotFoundError,
      HandApi.WrongKindError,
      HandApi.FileTooLargeError,
      HandApi.FileSystemError,
    ]),
  }),
  Rpc.make("drive.saved", {
    payload: Name,
    success: Schema.Struct({
      path: Drive.Path.annotate({ description: "The name in the drive, when somebody else changed the same file." }),
    }),
    error: Schema.Union([HandApi.FileNotFoundError, TransferFailedError]),
  }),
  Rpc.make("drive.remove", {
    payload: Name,
    success: Schema.Struct({
      wasHere: Schema.Boolean,
      tag: Schema.NullOr(Schema.String).annotate({ description: "The version of the drive that this device knows." }),
    }),
    error: Schema.Union([HandApi.FileSystemError, TransferFailedError]),
  }),
  Rpc.make("drive.waiting", {
    success: Schema.Array(
      Schema.Struct({
        ...Ref.fields,
        files: Schema.Array(Drive.Path),
        refused: Schema.Array(Drive.Path).annotate({
          description: "Files that Ren or this device refused, and that nobody changed since.",
        }),
        isReadable: Schema.Boolean.annotate({ description: "False when the folder could not be read." }),
      }),
    ),
  }),
  Rpc.make("drive.close", { payload: Ref, error: HandApi.FileSystemError }),
).middleware(HandApi.Authentication)
