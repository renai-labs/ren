export * as SessionFiles from "./session-files.js"

import { Schema } from "effect"
import { Identifier } from "./identifier.js"

export const MoveID = Identifier.make("smv", "SessionFiles.MoveID")
export type MoveID = typeof MoveID.Type

export interface Repository extends Schema.Schema.Type<typeof Repository> {}
export const Repository = Schema.Struct({
  path: Schema.String.annotate({ description: "Relative to the chat’s folder. `.` for the folder itself." }),
  url: Schema.NullOr(Schema.String).annotate({
    description: "Without login data. Null for a repository that was never pushed.",
  }),
  base: Schema.NullOr(Schema.String).annotate({ description: "The newest commit that the remote has." }),
  remoteCommits: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description: "The other commits that the pack leaves out because the remote has them. `base` does not reach them.",
  }),
  head: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String),
}).annotate({ identifier: "SessionFiles.Repository" })

export interface PackFormat extends Schema.Schema.Type<typeof PackFormat> {}
export const PackFormat = Schema.Struct({
  format: Schema.Int,
  repositories: Schema.Array(Repository),
  emptyFolders: Schema.optionalKey(Schema.Array(Schema.String)),
}).annotate({
  identifier: "SessionFiles.PackFormat",
  description: "manifest.json, the first entry of a pack.",
})

export const packFormat = 1
