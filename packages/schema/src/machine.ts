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

export interface Previous extends Schema.Schema.Type<typeof Previous> {}
export const Previous = Schema.Struct({
  provider: Schema.String,
  binding: Schema.Json,
  generation: Schema.Int,
  hasOldId: Schema.Boolean,
  epoch: Schema.Int.annotate({ description: "It rises when Ren starts the move again after its run was lost." }),
  triedMs: Schema.Int.annotate({
    description: "How long Ren tried until now. Time in which Ren was down does not count.",
  }),
  beatAt: Schema.NullOr(Schema.String).annotate({
    description: "When the run last said that it is alive, as an ISO date.",
  }),
  moving: Schema.Array(Schema.String).annotate({ description: "Of a kept machine: the chats whose work moves again." }),
  held: Schema.Array(Schema.String).annotate({
    description: "The chats whose work could not move and is still there.",
  }),
  arrived: Schema.optionalKey(
    Schema.Array(Schema.Struct({ sessionId: Schema.String, generation: Schema.Int })),
  ).annotate({
    description:
      "The chats whose work arrived, and on which generation. When that machine is lost, this one still has the work.",
  }),
  until: Schema.NullOr(Schema.String).annotate({ description: "Until when Ren keeps the machine, as an ISO date." }),
}).annotate({
  identifier: "Machine.Previous",
  description: "The machine of an earlier generation, which still has files of chats.",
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
  preview: "preview",
  previewPlatforms: "preview.platforms",
  devicePreview: "device.preview",
} as const

export const Abilities = Schema.Array(Schema.String).annotate({
  identifier: "Machine.Abilities",
  description: "What the executor can do. A program ignores a name that it does not know.",
})
export type Abilities = typeof Abilities.Type

// oxlint-disable-next-line ren/no-comments -- What a machine that Ren runs can do. A person's own device says this itself.
export const cloudAbilities = (options: { readonly canMount: boolean }): Abilities => [
  Ability.shell,
  Ability.files,
  Ability.setup,
  Ability.sessionFiles,
  ...(options.canMount ? [Ability.drivesMount] : []),
]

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
