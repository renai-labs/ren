export * as SpaceChanges from "./space-changes.js"

import { Schema } from "effect"
import { Brain } from "./brain.js"
import { SessionHand } from "./session-hand.js"
import { Session } from "./session.js"
import { Space } from "./space.js"

export interface ChangeBrainInput extends Schema.Schema.Type<typeof ChangeBrainInput> {}
export const ChangeBrainInput = Schema.Struct({
  brain: Space.BrainMachineInput,
  ownHandTo: Schema.optional(SessionHand.Choice).annotate({
    description:
      "The new hand of the chats that use the brain’s machine. Without it, a brain that needs a hand gives them Ren’s standard machine.",
  }),
  hand: Schema.optional(Space.HandInput).annotate({
    description:
      "The space’s new default hand, saved together with its new brain. Without it, only a default on the brain’s machine changes, to `ownHandTo`.",
  }),
  brainScope: Schema.optional(Brain.Scope).annotate({
    description: "The space’s new brain scope, saved together with its new brain.",
  }),
  leaveFilesOf: Schema.optional(Schema.Array(Session.ID)).annotate({
    description:
      "The chats whose files on the brain’s machine may be deleted, from `withFiles` of the preview. While another chat has files there, the change does not start.",
  }),
}).annotate({
  identifier: "Space.ChangeBrainInput",
  description:
    "Runs the space’s chats on another brain. The old brains save their chats and stop, messages wait, and each chat continues on its new brain.",
})

export interface BrainChangePreview extends Schema.Schema.Type<typeof BrainChangePreview> {}
export const BrainChangePreview = Schema.Struct({
  working: Schema.Int.annotate({ description: "Chats in a turn. Their turn stops and continues on the new brain." }),
  keepHand: Schema.Int.annotate({ description: "Chats that keep their hand and its files." }),
  onOwnHand: Schema.Int.annotate({ description: "Chats that use the brain’s machine, which goes with the brain." }),
  withoutHand: Schema.Int,
  archivedOnOwnHand: Schema.Int.annotate({
    description:
      "Archived chats that use the brain’s machine. They need another hand too, for when a person opens them.",
  }),
  withFiles: Schema.Array(Session.ID).annotate({
    description:
      "Chats with files on the brain’s machine, archived ones too. The change deletes these files, so it needs these chats in `leaveFilesOf`.",
  }),
  archivedWithFiles: Schema.Int.annotate({ description: "How many of the chats in `withFiles` are archived." }),
}).annotate({ identifier: "Space.BrainChangePreview" })
