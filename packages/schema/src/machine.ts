export * as Machine from "./machine.js"

import { Schema, Struct } from "effect"
import type { Brain } from "./brain.js"
import type { Hand } from "./hand.js"
import { Identifier } from "./identifier.js"
import { MachineTemplate } from "./machine-template.js"

export const ID = Identifier.make("mch", "Machine.ID")
export type ID = typeof ID.Type

export const ofBrain = (brainId: Brain.ID) => ID.make(`mch_${Identifier.suffix(brainId)}`)

export const ofHand = (handId: Hand.ID) => ID.make(`mch_${Identifier.suffix(handId)}`)

export const Kind = Schema.Literals(["brain", "hand"]).annotate({ identifier: "Machine.Kind" })
export type Kind = typeof Kind.Type

export const Phase = Schema.Literals([
  "creating",
  "booting",
  "resuming",
  "updating",
  "waking",
  "replacing",
  "ready",
  "failed",
  "capacity",
  "stopped",
  "offline",
]).annotate({ identifier: "Machine.Phase" })
export type Phase = typeof Phase.Type

export interface Version extends Schema.Schema.Type<typeof Version> {}
export const Version = Schema.Struct({
  machineTemplateId: MachineTemplate.ID,
  image: Schema.NullOr(Schema.String).annotate({
    description: "The template’s image that the machine runs. Null for a provider that builds no image.",
  }),
  config: Schema.Json.annotate({ description: "The template config that built the image." }),
  system: Schema.NullOr(Schema.String).annotate({ description: "The system image that the image was built on." }),
}).annotate({
  identifier: "Machine.Version",
  description:
    "One build of a machine template. A machine keeps its version when the template changes, so Ren can make it again after a failure.",
})

export const Ability = {
  shell: "shell",
  files: "files",
  sessionFiles: "sessionFiles",
  drivesMount: "drives.mount",
  driveCopy: "drive.copy",
  setup: "setup",
  update: "update",
  awake: "awake",
} as const

export const Abilities = Schema.Array(Schema.String).annotate({
  identifier: "Machine.Abilities",
  description: "What the executor can do. A program ignores a name that it does not know.",
})
export type Abilities = typeof Abilities.Type

// oxlint-disable-next-line ren/no-comments -- The form of a version in the old tables, in the applied hand of a brain and in every durable payload that Ren stored before the machine table.
export interface OldVersion extends Schema.Schema.Type<typeof OldVersion> {}
export const OldVersion = Schema.Struct({
  ...Struct.omit(Version.fields, ["machineTemplateId"]),
  environmentTemplateId: MachineTemplate.ID,
}).annotate({ identifier: "Machine.OldVersion" })

export const versionOf = (old: OldVersion): Version => ({
  ...Struct.omit(old, ["environmentTemplateId"]),
  machineTemplateId: old.environmentTemplateId,
})
