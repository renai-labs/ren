export * as FilesApi from "./files-api.js"

import { Drive } from "@ren/schema/drive"
import { Session } from "@ren/schema/session"
import { ErrorReporter, Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

export class LinkRefusedError extends Schema.TaggedError<LinkRefusedError>()(
  "LinkRefusedError",
  { message: Schema.String, reason: Schema.Literals(["tooLarge", "driveFull", "notFound", "notAllowed", "changed"]) },
  { httpApiStatus: 422 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class StorageUnavailableError extends Schema.TaggedError<StorageUnavailableError>()(
  "StorageUnavailableError",
  { message: Schema.String },
  { httpApiStatus: 503 },
) {}

export interface Link extends Schema.Schema.Type<typeof Link> {}
export const Link = Schema.Struct({
  url: Schema.String,
  headers: Schema.Record(Schema.String, Schema.String).annotate({
    description: "The storage refuses a request without exactly these headers.",
  }),
  expiresAt: Schema.DateTimeUtc,
  saveAs: Schema.optionalKey(Drive.Path).annotate({
    description: "Another name, because somebody else changed the file in the drive.",
  }),
}).annotate({ identifier: "RenApi.FileLink" })

export const LinkInput = Schema.Union([
  Schema.Struct({ direction: Schema.Literal("download"), kind: Drive.Kind, path: Drive.Path }),
  Schema.Struct({
    direction: Schema.Literal("upload"),
    kind: Drive.Kind,
    path: Drive.Path,
    sizeBytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    sha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)),
    basedOn: Schema.NullOr(Schema.String),
  }),
]).annotate({ identifier: "RenApi.FileLinkInput" })

export const LinkReply = Schema.Union([
  Schema.Struct({ type: Schema.Literal("link"), link: Link }),
  Schema.Struct({
    type: Schema.Literal("saved"),
    tag: Schema.String,
    saveAs: Schema.optionalKey(Drive.Path),
  }).annotate({
    description: "The drive has this file already: an earlier upload arrived, and only its answer was lost.",
  }),
]).annotate({ identifier: "RenApi.FileLinkReply" })

export interface Page extends Schema.Schema.Type<typeof Page> {}
export const Page = Schema.Struct({
  files: Schema.Array(Schema.Struct({ path: Drive.Path, sizeBytes: Schema.Int, tag: Schema.String })),
  next: Schema.NullOr(Schema.String),
}).annotate({ identifier: "RenApi.DrivePage" })

const params = { id: Session.ID }

const error = [LinkRefusedError, StorageUnavailableError] as const

export const Group = HttpApiGroup.make("files")
  .add(
    HttpApiEndpoint.get("files.list", "/host/sessions/:id/drive", {
      params,
      query: Schema.Struct({ kind: Drive.Kind, cursor: Schema.optional(Schema.String) }),
      success: Page,
      error,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "files.list",
        summary: "List the files of a drive for a session on a device",
        description: "Return up to 1,000 files with their versions. Only for a session whose device its space can use.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("files.link", "/host/sessions/:id/drive/links", {
      params,
      payload: LinkInput,
      success: LinkReply,
      error,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "files.link",
        summary: "Get a link for one file of a drive",
        description:
          "Return a link for one file in one direction, valid for 15 minutes. An upload replaces only the version that the device changed. Anything else in its place makes Ren choose another name.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("files.remove", "/host/sessions/:id/drive/remove", {
      params,
      payload: Schema.Struct({
        kind: Drive.Kind,
        path: Drive.Path,
        basedOn: Schema.NullOr(Schema.String).annotate({
          description: "The tag of the version that the device knows. Ren deletes no other one. Null when it has none.",
        }),
      }),
      success: HttpApiSchema.NoContent,
      error,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "files.remove",
        summary: "Delete a file of a drive",
        description: "Delete one file, for the agent’s tool. A file that is deleted on a device stays in the drive.",
      }),
    ),
  )
  .annotateMerge(OpenApi.annotations({ title: "files" }))
