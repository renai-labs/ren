export * as Hand from "./hand.js"

import { Effect, Schema } from "effect"
import { Brain } from "./brain.js"
import { Identifier } from "./identifier.js"
import { Machine } from "./machine.js"
import { PreviewPlatform } from "./preview-platform.js"

// oxlint-disable-next-line ren/no-comments -- The id of a hand from before Machine.ID, with the same end part. Its row, its token, its labels and its egress login still use it.
export const ID = Identifier.make("env", "Hand.ID")
export type ID = typeof ID.Type

// oxlint-disable-next-line ren/no-comments -- The brain that runs on this machine too, when the hand is a brain's own machine.
export const brainOf = (handId: ID | Machine.ID) => Brain.ID.make(`brn_${Identifier.suffix(handId)}`)

// oxlint-disable-next-line ren/no-comments -- The agent's tools that work on its hand.
export const tools: ReadonlyArray<string> = ["read", "write", "edit", "patch", "glob", "grep", "shell"]

export const Directory = Schema.String.check(Schema.isStartingWith("/")).annotate({
  identifier: "Hand.Directory",
})
export type Directory = typeof Directory.Type

export interface Template extends Schema.Schema.Type<typeof Template> {}
export const Template = Schema.Struct({
  name: Schema.String,
  platforms: Schema.Array(PreviewPlatform.Name),
}).annotate({ identifier: "Hand.Template" })

export interface Access extends Schema.Schema.Type<typeof Access> {}
export const Access = Schema.Struct({
  directory: Directory,
  url: Schema.URL,
  token: Schema.Redacted(Schema.String),
  expiresAt: Schema.DateTimeUtc,
  generation: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
    description: "Increases each time Ren gives the session another machine, not when its token is refreshed.",
  }),
  egress: Schema.Boolean.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed(false))).annotate({
    description:
      "Whether the hand’s traffic goes through the egress, which replaces each ren:<LABEL> placeholder. Without it, a process gets no placeholders (R19).",
  }),
  sharedDirectory: Schema.optionalKey(Directory).annotate({
    description:
      "The folder that every session on the hand shares, such as the copies of references (R49). Without it, `.ren` beside the session folders.",
  }),
  machineId: Schema.optionalKey(Machine.ID),
  canGetKeys: Schema.optionalKey(Schema.Boolean).annotate({
    description: "False: the brain gives this hand no `delivered` key. An older Ren leaves it out: true.",
  }),
  abilities: Schema.optionalKey(Machine.Abilities),
  template: Schema.optionalKey(Template).annotate({
    description: "The machine template that made this hand, when it declares preview platforms.",
  }),
}).annotate({ identifier: "Hand.Access" })

const deviceChats = "/.ren/chats"

// oxlint-disable-next-line ren/no-comments -- An older server sends no sharedDirectory; its sessions sit in one folder, so .ren beside them is shared. The chats of a device sit in ~/.ren/chats, so ~/.ren itself is shared.
export const sharedDirectoryOf = (access: Pick<Access, "directory" | "sharedDirectory">) => {
  if (access.sharedDirectory) return access.sharedDirectory
  const chats = access.directory.slice(0, access.directory.lastIndexOf("/"))
  return chats.endsWith(deviceChats) ? chats.slice(0, -"/chats".length) : `${chats}/.ren`
}
