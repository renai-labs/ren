export * as SessionFiles from "./session-files.js"

import { Schema, Struct } from "effect"
import { Identifier } from "./identifier.js"

export const MoveID = Identifier.make("smv", "SessionFiles.MoveID")
export type MoveID = typeof MoveID.Type

export interface Repository extends Schema.Schema.Type<typeof Repository> {}
export const Repository = Schema.Struct({
  path: Schema.String.annotate({ description: "Relative to the chat’s folder. `.` for the folder itself." }),
  url: Schema.NullOr(Schema.String).annotate({
    description: "Without login data. Null for a repository that was never pushed.",
  }),
  ownUrl: Schema.optionalKey(Schema.String).annotate({
    description: "The address that this repository had on a person’s own computer, if `url` is the https form of it.",
  }),
  base: Schema.NullOr(Schema.String).annotate({ description: "The newest commit that the remote has." }),
  remoteCommits: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description: "The other commits that the pack leaves out because the remote has them. `base` does not reach them.",
  }),
  head: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String),
}).annotate({ identifier: "SessionFiles.Repository" })

// oxlint-disable-next-line ren/no-comments -- `git@github.com:org/app.git` and `ssh://git@github.com:22/org/app.git`. The port is the one of SSH, so it goes.
export const httpsOf = (url: string) => {
  const parts =
    /^ssh:\/\/(?:[^@/]+@)?(?<host>[^/:]+)(?::\d+)?\/(?<path>.+)$/iu.exec(url) ??
    /^(?:[^@/:]+@)?(?<host>[\w.-]+):(?!\/\/)\/?(?<path>.+)$/u.exec(url)
  return parts?.groups ? `https://${parts.groups.host}/${parts.groups.path}` : url
}

// oxlint-disable-next-line ren/no-comments -- A cloud device has no SSH key. The access that Ren gives a chat is a header for https.
export const forCloud = (repository: Repository): Repository => {
  const own = repository.url
  if (!own || httpsOf(own) === own) return repository
  return Struct.assign(repository, { url: httpsOf(own), ownUrl: own })
}

// oxlint-disable-next-line ren/no-comments -- A person's own computer gets the address that it had: its login can be for that one only.
export const forOwner = (repository: Repository): Repository =>
  repository.ownUrl && httpsOf(repository.ownUrl) === repository.url
    ? Struct.assign(repository, { url: repository.ownUrl })
    : repository

export interface PackFormat extends Schema.Schema.Type<typeof PackFormat> {}
export const PackFormat = Schema.Struct({
  format: Schema.Int,
  repositories: Schema.Array(Repository),
  emptyFolders: Schema.optionalKey(Schema.Array(Schema.String)),
  madeAt: Schema.optionalKey(Schema.String),
  leftBehind: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description: "What this pack does not have, in words. A pack can be read when its machine is away.",
  }),
  changed: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description: "The files that something wrote to while they were read, so they can be of two versions.",
  }),
  older: Schema.optionalKey(
    Schema.Array(Schema.Struct({ path: Schema.String, from: Schema.NullOr(Schema.String) })),
  ).annotate({ description: "The files that never stood still. They are here as the last copy had them." }),
}).annotate({
  identifier: "SessionFiles.PackFormat",
  description: "manifest.json, the first entry of a pack.",
})

export const packFormat = 1
