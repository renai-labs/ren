export * as HandApi from "./hand-api.js"

import { Bundle } from "@ren/schema/bundle"
import { Credential } from "@ren/schema/credential"
import { Drive } from "@ren/schema/drive"
import { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import { Identifier } from "@ren/schema/identifier"
import { Packages } from "@ren/schema/packages"
import { Primitive } from "@ren/schema/primitive"
import { Brain } from "@ren/schema/brain"
import { Context, Duration, Effect, ErrorReporter, Schema } from "effect"
import { Rpc, type RpcClientError, RpcGroup, RpcMiddleware } from "effect/rpc"
import { PreviewApi } from "./preview-api.js"
import { SessionFilesApi } from "./session-files-api.js"
import { Signal } from "./signal.js"

export const protocol = 2

export const port = 4100

export const pingEvery = Duration.seconds(5)

export const stallAfter = Duration.seconds(15)

// oxlint-disable-next-line ren/no-comments -- A client calls process.heartbeat at least every pingEvery. The executor kills a running process it has not heard from in orphanAfter, even with its output open.
export const orphanAfter = Duration.seconds(30)

// oxlint-disable-next-line ren/no-comments -- Effect RPC frames one NDJSON message in at most 16 MiB and bytes travel as base64, so a message holds about 12 MiB of a file.
export const maxFileBytes = 8 * 1024 * 1024

export const maxUnpackBytes = 100 * 1024 * 1024

export const maxUnpackFiles = 2000

export const maxReferenceBytes = 1024 * 1024 * 1024

export const maxReferenceFiles = 100_000

export const ProcessID = Identifier.make("prc", "Executor.ProcessID")
export type ProcessID = typeof ProcessID.Type

export interface Hello extends Schema.Schema.Type<typeof Hello> {}
export const Hello = Schema.Struct({
  protocol: Schema.Int,
  version: Schema.String,
  environmentId: Hand.ID.annotate({
    description: "The old form of machineId. A brain from before machineId needs it.",
  }),
  machineId: Schema.optionalKey(Machine.ID),
  os: Schema.String,
  arch: Schema.String,
  shells: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({
      description: "The shells this machine has, by absolute path. The first is its default.",
    }),
  ),
  mount: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "Whether this machine has rclone and a usable /dev/fuse." }),
  ),
  abilities: Schema.optionalKey(Machine.Abilities),
}).annotate({ identifier: "Executor.Hello" })

export interface SpawnInput extends Schema.Schema.Type<typeof SpawnInput> {}
export const SpawnInput = Schema.Struct({
  command: Schema.NonEmptyString,
  arguments: Schema.Array(Schema.String),
  directory: Schema.optionalKey(Schema.String),
  variables: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  decryptList: Schema.optionalKey(Credential.DecryptList).annotate({
    description:
      "Where this machine’s forwarder reads TLS in split mode. The executor writes it for the forwarder before the process starts.",
  }),
  shell: Schema.optionalKey(Schema.Union([Schema.Boolean, Schema.String])),
  hasStdin: Schema.optionalKey(Schema.Boolean),
  sessionID: Schema.optionalKey(Session.ID).annotate({
    description: "The root chat that starts the process. A preview shows only what its own chat started.",
  }),
  outputFile: Schema.optionalKey(
    Schema.String.annotate({
      description: "A file on the executor that gets the process’s stdout and stderr, in the order they arrive",
    }),
  ),
}).annotate({ identifier: "Executor.SpawnInput" })

export interface SpawnResult extends Schema.Schema.Type<typeof SpawnResult> {}
export const SpawnResult = Schema.Struct({ id: ProcessID, pid: Schema.Int }).annotate({
  identifier: "Executor.SpawnResult",
})

export const maxWindowBytes = 1024 * 1024

const Offset = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

export interface OutputWindow extends Schema.Schema.Type<typeof OutputWindow> {}
export const OutputWindow = Schema.Struct({
  maxBytes: Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(maxWindowBytes)),
  intervalMs: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
}).annotate({
  identifier: "Executor.OutputWindow",
  description:
    "The reader keeps only the last maxBytes of the output and reads at most once each intervalMs; the rest is a skip",
})

export const ProcessEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("stdout"), offset: Offset, bytes: Schema.Uint8ArrayFromBase64 }),
  Schema.Struct({ type: Schema.Literal("stderr"), offset: Offset, bytes: Schema.Uint8ArrayFromBase64 }),
  Schema.Struct({ type: Schema.Literal("exit"), exitCode: Schema.Int, signal: Schema.Null }),
  Schema.Struct({ type: Schema.Literal("exit"), exitCode: Schema.Null, signal: Signal.Name }),
  Schema.Struct({ type: Schema.Literal("ping") }),
  Schema.Struct({ type: Schema.Literal("skip"), offset: Offset, length: Count, newlines: Count }).annotate({
    description: "Output from offset that a reader with a window does not get: its length and its newlines",
  }),
]).annotate({ identifier: "Executor.ProcessEvent" })
export type ProcessEvent = typeof ProcessEvent.Type

export const FileType = Schema.Literals(["file", "directory", "symlink", "other"]).annotate({
  identifier: "Executor.FileType",
})
export type FileType = typeof FileType.Type

export interface FileInfo extends Schema.Schema.Type<typeof FileInfo> {}
export const FileInfo = Schema.Struct({
  type: FileType,
  sizeBytes: Schema.Int,
  modifiedAtMs: Schema.Number,
}).annotate({ identifier: "Executor.FileInfo" })

export interface DirectoryEntry extends Schema.Schema.Type<typeof DirectoryEntry> {}
export const DirectoryEntry = Schema.Struct({ name: Schema.String, type: FileType }).annotate({
  identifier: "Executor.DirectoryEntry",
})

export interface Range extends Schema.Schema.Type<typeof Range> {}
export const Range = Schema.Struct({
  offset: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  length: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
}).annotate({ identifier: "Executor.Range" })

export interface ReadResult extends Schema.Schema.Type<typeof ReadResult> {}
export const ReadResult = Schema.Struct({ info: FileInfo, bytes: Schema.Uint8ArrayFromBase64 }).annotate({
  identifier: "Executor.ReadResult",
})

export class UnauthorizedError extends Schema.TaggedError<UnauthorizedError>()("UnauthorizedError", {
  message: Schema.String,
}) {
  override readonly [ErrorReporter.ignore] = true
}

export class TokenExpiredError extends Schema.TaggedError<TokenExpiredError>()("TokenExpiredError", {
  message: Schema.String,
  now: Schema.DateTimeUtcFromMillis.annotate({ description: "The clock of the program that refused the token." }),
}) {
  override readonly [ErrorReporter.ignore] = true
}

export class FileNotFoundError extends Schema.TaggedError<FileNotFoundError>()("FileNotFoundError", {
  path: Schema.String,
}) {
  override readonly [ErrorReporter.ignore] = true
}

export class WrongKindError extends Schema.TaggedError<WrongKindError>()("WrongKindError", {
  path: Schema.String,
  actual: FileType,
}) {
  override readonly [ErrorReporter.ignore] = true
}

export class FileSystemError extends Schema.TaggedError<FileSystemError>()("FileSystemError", {
  path: Schema.String,
  message: Schema.String,
}) {}

export class SpawnFailedError extends Schema.TaggedError<SpawnFailedError>()("SpawnFailedError", {
  message: Schema.String,
}) {}

export class StdinClosedError extends Schema.TaggedError<StdinClosedError>()("StdinClosedError", {
  id: ProcessID,
}) {
  override readonly [ErrorReporter.ignore] = true
}

export class StdinFullError extends Schema.TaggedError<StdinFullError>()("StdinFullError", {
  id: ProcessID,
}) {
  override readonly [ErrorReporter.ignore] = true
}

export class FileTooLargeError extends Schema.TaggedError<FileTooLargeError>()("FileTooLargeError", {
  path: Schema.String,
  sizeBytes: Schema.Int,
  maxBytes: Schema.Int,
}) {
  override readonly [ErrorReporter.ignore] = true
}

export class ArchiveError extends Schema.TaggedError<ArchiveError>()("ArchiveError", {
  url: Schema.String.annotate({
    description: "Origin and path only. A temporary link is a secret, so its query is left out.",
  }),
  message: Schema.String,
  status: Schema.optionalKey(Schema.Int).annotate({
    description: "What the address answered. 403 or 404 for a temporary link that expired.",
  }),
}) {}

export interface UnpackInput extends Schema.Schema.Type<typeof UnpackInput> {}
export const UnpackInput = Schema.Struct({
  url: Schema.String.annotate({
    description: "A .tar.gz archive with one top-level folder, as GitHub serves a commit",
  }),
  folder: Schema.String.annotate({ description: "The folder inside the archive to keep, or . for all of it" }),
  path: Schema.String.annotate({
    description:
      "Where the folder’s files go. The path appears only when every file is there. An existing path is kept, and nothing is downloaded",
  }),
  headers: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.String).annotate({
      description: "Headers of the download request, such as a credential placeholder that the egress replaces",
    }),
  ),
  maxBytes: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThan(0)).annotate({
      description: `The most bytes of the folder, ${maxUnpackBytes} if not given`,
    }),
  ),
  maxFiles: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThan(0)).annotate({
      description: `The most files of the folder, ${maxUnpackFiles} if not given`,
    }),
  ),
  links: Schema.optionalKey(
    Schema.Literals(["fail", "skip"]).annotate({
      description: "What a link in the archive does: fail the unpack, or stay out of the folder. fail if not given",
    }),
  ),
}).annotate({ identifier: "Executor.UnpackInput" })

export interface PackInput extends Schema.Schema.Type<typeof PackInput> {}
export const PackInput = Schema.Struct({
  path: Schema.String.annotate({ description: "The folder to pack" }),
  url: Schema.String.annotate({
    description:
      "Where the executor PUTs the .tar.gz, such as a presigned upload URL. Every file is under one top-level folder, as unpack reads it",
  }),
  maxBytes: Schema.Int.check(Schema.isGreaterThan(0)).annotate({ description: "The most bytes of the folder" }),
  maxFiles: Schema.Int.check(Schema.isGreaterThan(0)).annotate({ description: "The most files of the folder" }),
  maxFileBytes: Schema.Int.check(Schema.isGreaterThan(0)).annotate({ description: "The most bytes of one file" }),
}).annotate({ identifier: "Executor.PackInput" })

export class MountError extends Schema.TaggedError<MountError>()("MountError", {
  path: Schema.String,
  message: Schema.String,
}) {}

export interface MountInput extends Schema.Schema.Type<typeof MountInput> {}
export const MountInput = Schema.Struct({
  path: Schema.String.annotate({
    description: "The folder that shows the drive. A healthy mount of the same remote and access is kept.",
  }),
  remote: Drive.Remote,
  access: Drive.Access,
}).annotate({ identifier: "Executor.MountInput" })

export interface RefreshInput extends Schema.Schema.Type<typeof RefreshInput> {}
export const RefreshInput = Schema.Struct({
  path: Schema.String.annotate({
    description:
      "A folder on a mounted drive. The mount lists it again from the drive, so a file put in the drive from outside shows at once.",
  }),
}).annotate({ identifier: "Executor.RefreshInput" })

export interface UploadedInput extends Schema.Schema.Type<typeof UploadedInput> {}
export const UploadedInput = Schema.Struct({
  path: Schema.String.annotate({
    description:
      "A file written on a mounted drive. The answer comes once the drive holds the file, or with rclone’s error when its upload fails. A file on no mounted drive answers at once.",
  }),
}).annotate({ identifier: "Executor.UploadedInput" })

export interface SetupEntry extends Schema.Schema.Type<typeof SetupEntry> {}
export const SetupEntry = Schema.Struct({
  key: Primitive.Slug.annotate({
    description: "Names what the steps install. The machine runs an entry’s steps once per key.",
  }),
  name: Schema.NonEmptyString.annotate({ description: "What the error message calls the entry, such as an app" }),
  steps: Schema.Array(Packages.Step),
}).annotate({ identifier: "Executor.SetupEntry" })

export class SetupFailedError extends Schema.TaggedError<SetupFailedError>()("SetupFailedError", {
  message: Schema.String.annotate({ description: "One line for each entry that failed" }),
}) {}

export class ProcessNotFoundError extends Schema.TaggedError<ProcessNotFoundError>()("ProcessNotFoundError", {
  id: ProcessID,
  contactLost: Schema.optionalKey(Schema.Boolean).annotate({
    description: "The worker stopped this process after its last heartbeat timed out.",
  }),
}) {
  override readonly [ErrorReporter.ignore] = true
}

// oxlint-disable-next-line ren/no-comments -- `iat` is when Ren signed the token of the call. A refusal of the brain ends what its older tokens started, and spares the rest.
export class Caller extends Context.Service<Caller, { readonly brain: Brain.ID; readonly iat: number }>()(
  "@ren/hand-api/Caller",
) {}

export class Authentication extends RpcMiddleware.Service<
  Authentication,
  { provides: Caller; clientError: RpcClientError.RpcClientError | TokenExpiredError }
>()("@ren/hand-api/Authentication", { error: UnauthorizedError, requiredForClient: true }) {}

// oxlint-disable-next-line ren/no-comments -- For the calls that only Ren makes, each with a token that is good for nothing else.
export class RenAuthentication extends RpcMiddleware.Service<
  RenAuthentication,
  { clientError: RpcClientError.RpcClientError | TokenExpiredError }
>()("@ren/hand-api/RenAuthentication", { error: UnauthorizedError, requiredForClient: true }) {}

export interface RefuseInput extends Schema.Schema.Type<typeof RefuseInput> {}
export const RefuseInput = Schema.Struct({
  brain: Brain.ID,
  before: Schema.Int.annotate({
    description: "Unix seconds. A hand token of this brain with an `iat` up to this time is refused.",
  }),
}).annotate({ identifier: "Executor.RefuseInput" })

export class UpdateFailedError extends Schema.TaggedError<UpdateFailedError>()("UpdateFailedError", {
  message: Schema.String,
}) {}

export interface UpdateInput extends Schema.Schema.Type<typeof UpdateInput> {}
export const UpdateInput = Schema.Struct({
  parts: Schema.Array(Bundle.Download),
  steps: Schema.Array(Packages.Step),
  image: Schema.optionalKey(Schema.String).annotate({
    description:
      "The image that the machine counts as before these steps. A step that ran for it does not run again; for another image, all steps run.",
  }),
}).annotate({ identifier: "Executor.UpdateInput" })

const Path = Schema.Struct({ path: Schema.String })

const ProcessRef = { id: ProcessID }

export const Rpcs = RpcGroup.make(
  Rpc.make("executor.hello", { success: Hello }),
  Rpc.make("process.spawn", { payload: SpawnInput, success: SpawnResult, error: SpawnFailedError }),
  Rpc.make("process.output", {
    payload: { ...ProcessRef, cursor: Schema.optionalKey(Offset), window: Schema.optionalKey(OutputWindow) },
    success: ProcessEvent,
    error: ProcessNotFoundError,
    stream: true,
  }),
  Rpc.make("process.write", {
    payload: {
      ...ProcessRef,
      data: Schema.Uint8ArrayFromBase64,
      end: Schema.Boolean.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed(false))),
    },
    error: Schema.Union([ProcessNotFoundError, StdinFullError, StdinClosedError]),
  }),
  Rpc.make("process.heartbeat", { payload: ProcessRef, error: ProcessNotFoundError }),
  Rpc.make("process.kill", {
    payload: {
      ...ProcessRef,
      signal: Signal.Name.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed<Signal.Name>("SIGTERM"))),
      forceKillAfterMs: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
    },
    error: ProcessNotFoundError,
  }),
  Rpc.make("files.read", {
    payload: { path: Schema.String, range: Schema.optionalKey(Range) },
    success: ReadResult,
    error: Schema.Union([FileNotFoundError, WrongKindError, FileTooLargeError, FileSystemError]),
  }),
  Rpc.make("files.write", {
    payload: { path: Schema.String, bytes: Schema.Uint8ArrayFromBase64 },
    error: Schema.Union([FileTooLargeError, FileSystemError]),
  }),
  Rpc.make("files.stat", {
    payload: Path,
    success: FileInfo,
    error: Schema.Union([FileNotFoundError, FileSystemError]),
  }),
  Rpc.make("files.list", {
    payload: Path,
    success: Schema.Array(DirectoryEntry),
    error: Schema.Union([FileNotFoundError, WrongKindError, FileSystemError]),
  }),
  Rpc.make("files.remove", { payload: Path, error: FileSystemError }),
  Rpc.make("files.move", {
    payload: { from: Schema.String, to: Schema.String },
    error: Schema.Union([FileNotFoundError, FileSystemError]),
  }),
  Rpc.make("files.copy", {
    payload: { from: Schema.String, to: Schema.String },
    error: Schema.Union([FileNotFoundError, WrongKindError, FileSystemError]),
  }),
  Rpc.make("files.mkdir", { payload: Path, error: FileSystemError }),
  Rpc.make("files.unpack", { payload: UnpackInput, error: Schema.Union([ArchiveError, FileSystemError]) }),
  Rpc.make("files.pack", {
    payload: PackInput,
    error: Schema.Union([ArchiveError, FileNotFoundError, WrongKindError, FileSystemError]),
  }),
  Rpc.make("drives.mount", { payload: MountInput, error: MountError }),
  Rpc.make("drives.refresh", { payload: RefreshInput, error: MountError }),
  Rpc.make("drives.uploaded", { payload: UploadedInput, error: MountError }),
  Rpc.make("setup.run", {
    payload: {
      entries: Schema.Array(SetupEntry).annotate({
        description:
          "Run in order, one call at a time on the machine. An entry that ran to the end is skipped; one that fails does not stop the others",
      }),
    },
    error: SetupFailedError,
  }),
)
  .merge(SessionFilesApi.Rpcs)
  .merge(PreviewApi.Rpcs)
  .middleware(Authentication)
  .merge(
    RpcGroup.make(
      Rpc.make("executor.refuseBrain", { payload: RefuseInput, error: FileSystemError }),
      Rpc.make("executor.update", { payload: UpdateInput, error: UpdateFailedError }),
    ).middleware(RenAuthentication),
  )

export class AwakeError extends Schema.TaggedError<AwakeError>()("AwakeError", { message: Schema.String }) {}

// oxlint-disable-next-line ren/no-comments -- A brain asks again each minute while it needs the device. If it stops, the device can sleep again within two.
export const holdFor = Duration.minutes(2)
export const holdEvery = Duration.minutes(1)

// oxlint-disable-next-line ren/no-comments -- What only the executor on a person's device serves.
export const deviceAdditions = RpcGroup.make(
  Rpc.make("awake.hold", { payload: { forMs: Schema.Int }, error: AwakeError }),
).middleware(Authentication)

export const AllRpcs = Rpcs.merge(deviceAdditions)
