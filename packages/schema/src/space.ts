export * as Space from "./space.js"

import { Schema } from "effect"
import { Auth } from "./auth.js"
import { Brain } from "./brain.js"
import { MachineProvider } from "./machine-provider.js"
import { MachineTemplate } from "./machine-template.js"
import { Factory } from "./factory.js"
import { Identifier } from "./identifier.js"
import { Machine } from "./machine.js"
import { Pagination } from "./pagination.js"
import { Primitive } from "./primitive.js"
import { ResourceIcon } from "./resource-icon.js"
import { SessionHand } from "./session-hand.js"

export const ID = Identifier.make("spc", "Space.ID")
export type ID = typeof ID.Type

export const MembershipID = Identifier.make("spm", "Space.MembershipID")
export type MembershipID = typeof MembershipID.Type

export const AssignmentID = Identifier.make("spp", "Space.AssignmentID")
export type AssignmentID = typeof AssignmentID.Type

export const JoinRequestID = Identifier.make("sjr", "Space.JoinRequestID")
export type JoinRequestID = typeof JoinRequestID.Type

export const Kind = Schema.Literals(["shared", "private"]).annotate({
  identifier: "Space.Kind",
  description:
    "A shared space belongs to its members. A private space belongs to its owner, who is its only member; it never changes kind.",
})
export type Kind = typeof Kind.Type

const brainProvider = Schema.NullOr(MachineProvider.ID).annotate({
  description: "The brain provider of the space’s brains. Null when the deployment runs brains on Cloudflare.",
})

const brainTemplate = Schema.NullOr(MachineTemplate.ID).annotate({
  description:
    "A built template of the brain provider: the image, size and host list of the brain’s machine. Null: Ren’s system image.",
})

const oldTemplate = { description: "The old name of `machineTemplateId`." }

export interface BrainMachine extends Schema.Schema.Type<typeof BrainMachine> {}
export const BrainMachine = Schema.Struct({
  provider: brainProvider,
  machineTemplateId: brainTemplate,
  environmentTemplateId: brainTemplate.annotate(oldTemplate),
}).annotate({
  identifier: "Space.BrainMachine",
  description: "The machine of the space’s brains. A change reaches a brain when it wakes.",
})

export interface BrainMachineInput extends Schema.Schema.Type<typeof BrainMachineInput> {}
export const BrainMachineInput = Schema.Struct({
  provider: brainProvider,
  machineTemplateId: Schema.optional(brainTemplate),
  environmentTemplateId: Schema.optional(brainTemplate).annotate(oldTemplate),
}).annotate({ identifier: "Space.BrainMachineInput" })

export const Hand = Schema.Union([
  Schema.Struct({ placement: Schema.Literal("colocated") }),
  Schema.Struct({
    placement: Schema.Literal("remote"),
    machineTemplateId: MachineTemplate.ID,
    environmentTemplateId: MachineTemplate.ID.annotate(oldTemplate),
  }),
  Schema.Struct({ placement: Schema.Literal("none") }),
]).annotate({
  identifier: "Space.Hand",
  description:
    "The old form of `defaultHand`, for a client that knows only these three placements. Another one reads as `colocated`.",
})
export type Hand = typeof Hand.Type

export const HandInput = Schema.Union([
  SessionHand.Choice,
  Schema.Struct({
    placement: Schema.Literal("remote"),
    environmentTemplateId: MachineTemplate.ID.annotate(oldTemplate),
  }),
]).annotate({
  identifier: "Space.HandInput",
  description: "Where new chats of the space run file and shell tools. A chat that exists keeps its hand.",
})
export type HandInput = typeof HandInput.Type

export const choiceOf = (input: HandInput): SessionHand.Choice =>
  input.placement === "remote" && !("machineTemplateId" in input)
    ? { placement: "remote", machineTemplateId: input.environmentTemplateId }
    : input

export const AppliedHand = Schema.Union([
  Schema.Struct({ placement: Schema.Literal("colocated") }),
  Schema.Struct({ placement: Schema.Literal("remote"), version: Machine.OldVersion }),
  Schema.Struct({ placement: Schema.Literal("none") }),
]).annotate({
  identifier: "Space.AppliedHand",
  description:
    "The one hand of all chats of a brain, as a server and a brain from before each chat had its own hand read it: the space’s hand at the brain’s last start or wake.",
})
export type AppliedHand = typeof AppliedHand.Type

export interface ShutdownReport extends Schema.Schema.Type<typeof ShutdownReport> {}
export const ShutdownReport = Schema.Struct({
  finishedAt: Schema.DateTimeUtc,
  problems: Schema.Array(Schema.String).annotate({
    description:
      "What the shutdown could not confirm: a brain whose chats it could not sync, or a machine it could not destroy. Empty when all went as planned.",
  }),
}).annotate({ identifier: "Space.ShutdownReport" })

export interface BrainChange extends Schema.Schema.Type<typeof BrainChange> {}
export const BrainChange = Schema.Struct({
  to: MachineProvider.ID,
  step: Schema.Literals(["files", "stop", "switch"]),
  startedAt: Schema.DateTimeUtc,
}).annotate({ identifier: "Space.BrainChange" })

export interface BrainChangeReport extends Schema.Schema.Type<typeof BrainChangeReport> {}
export const BrainChangeReport = Schema.Struct({
  finishedAt: Schema.DateTimeUtc,
  isChanged: Schema.Boolean,
  chatsNotCopied: Schema.Int.annotate({ description: "More than 0: the change did not start." }),
  problems: Schema.Array(Schema.String),
}).annotate({ identifier: "Space.BrainChangeReport" })

export interface Compute extends Schema.Schema.Type<typeof Compute> {}
export const Compute = Schema.Struct({
  isPending: Schema.Boolean.annotate({
    description:
      "A brain of the space still runs an older brain setting, or an older image of its template. It applies the new one when it wakes, or at a shutdown.",
  }),
  shutdown: Schema.NullOr(Schema.Literal("running")).annotate({ description: "A shutdown of the space runs now." }),
  lastShutdown: Schema.NullOr(ShutdownReport),
  brainChange: Schema.NullOr(BrainChange).annotate({
    description: "The space changes to another brain provider now. Messages wait until it ends.",
  }),
  lastBrainChange: Schema.NullOr(BrainChangeReport),
  waitsForSave: Schema.optionalKey(Schema.Boolean).annotate({
    description:
      "A shutdown or a change of the brain waits for a brain that could not save its chats. It ends by itself after some minutes, and deletes nothing that was not saved.",
  }),
}).annotate({ identifier: "Space.Compute" })

export interface ShutdownInput extends Schema.Schema.Type<typeof ShutdownInput> {}
export const ShutdownInput = Schema.Struct({}).annotate({
  identifier: "Space.ShutdownInput",
  description:
    "Stops all work of the space, deletes the files on its machines and may lose chat changes that were not synced. Its brains and hands start again with the space’s settings at the next new work.",
})

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  id: ID,
  organizationId: Auth.OrganizationID,
  kind: Kind,
  ownerUserId: Schema.NullOr(Auth.UserID).annotate({
    description: "The owner of a private space. Null for a shared space.",
  }),
  slug: Primitive.Slug.annotate({
    description: "Unique among the live spaces of the organization. A new name does not change it.",
  }),
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  icon: ResourceIcon.Stored,
  brainScope: Brain.Scope,
  brain: BrainMachine,
  hand: Hand,
  defaultHand: SessionHand.Choice.annotate({ description: "The hand of a new chat for which nobody picks one." }),
  isDefaultDeviceGone: Schema.Boolean.annotate({
    description:
      "The default was a device that its owner removed, or that the space can no longer use. Until someone picks another default, new chats get `defaultHand`.",
  }),
  handProblem: Schema.optionalKey(Schema.String).annotate({
    description:
      "Why a new chat with the default hand has no file and shell tools. Omitted when it has them, or when the space picked none.",
  }),
  compute: Compute,
  memberCount: Schema.Int,
  membershipId: Schema.NullOr(MembershipID),
  factory: Factory.Info,
  canUpdate: Schema.Boolean,
  canJoin: Schema.Boolean.annotate({ description: "An admin who is not a member can join this shared space." }),
  canRequestJoin: Schema.Boolean.annotate({
    description:
      "A member of the organization who is not in this shared space and has no pending request can ask to join.",
  }),
  joinRequestId: Schema.NullOr(JoinRequestID).annotate({
    description: "The caller’s pending request to join this space. Null when there is none.",
  }),
  canAddMember: Schema.Boolean,
  canRemoveMember: Schema.Boolean,
  canArchive: Schema.Boolean,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
  archivedAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({ identifier: "Space.Info" })

export interface ListInput extends Schema.Schema.Type<typeof ListInput> {}
export const ListInput = Schema.Struct({
  joined: Schema.optional(Schema.Boolean),
  kind: Schema.optional(Kind),
  ...Pagination.fields(50),
}).annotate({ identifier: "Space.ListInput" })

const Page = Pagination.Page(Info).annotate({ identifier: "Space.Page" })

export interface CreateInput extends Schema.Schema.Type<typeof CreateInput> {}
export const CreateInput = Schema.Struct({
  name: Primitive.Name,
  slug: Schema.optional(Primitive.Slug).annotate({
    description: "Without it, Ren makes one from the name and adds -2, -3, … when it is taken.",
  }),
  description: Schema.optional(Schema.String),
}).annotate({ identifier: "Space.CreateInput" })

export interface UpdateInput extends Schema.Schema.Type<typeof UpdateInput> {}
export const UpdateInput = Schema.Struct({
  factory: Schema.optional(Factory.Info),
  name: Schema.optional(Primitive.Name),
  description: Schema.optional(Schema.NullOr(Schema.String)),
  icon: Schema.optional(Schema.NullOr(ResourceIcon.Descriptor)),
  brainScope: Schema.optional(Brain.Scope),
  brain: Schema.optional(BrainMachineInput),
  hand: Schema.optional(HandInput),
}).annotate({ identifier: "Space.UpdateInput" })

export const definition = Primitive.define({
  name: "space",
  plural: "spaces",
  id: ID,
  info: Info,
  list: { input: ListInput, page: Page },
  get: "slug",
  create: { input: CreateInput, result: Info },
  update: { input: UpdateInput, result: Info },
  archive: true,
  actions: { shutdown: { input: ShutdownInput, result: Info } },
})
