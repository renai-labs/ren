export * as SessionHand from "./session-hand.js"

import { Schema } from "effect"
import { Auth } from "./auth.js"
import { DeviceIdentity } from "./device/identity.js"
import { Identifier } from "./identifier.js"
import { MachineTemplate } from "./machine-template.js"
import { PreviewPlatform } from "./preview-platform.js"
import { SessionFiles } from "./session-files.js"
import { SessionMessage } from "./session/message.js"

export const ID = Identifier.make("shd", "SessionHand.ID")
export type ID = typeof ID.Type

export const Choice = Schema.Union([
  Schema.Struct({ placement: Schema.Literal("colocated") }),
  Schema.Struct({ placement: Schema.Literal("remote"), machineTemplateId: MachineTemplate.ID }),
  Schema.Struct({ placement: Schema.Literal("standard") }),
  Schema.Struct({ placement: Schema.Literal("device"), deviceId: DeviceIdentity.ID }),
  Schema.Struct({ placement: Schema.Literal("none") }),
]).annotate({
  identifier: "SessionHand.Choice",
  description: "Which hand a chat uses. The default hand of a space has the same form.",
})
export type Choice = typeof Choice.Type

export const Step = Schema.Literals(["check", "prepare", "stop", "pack", "unpack", "switch", "continue"]).annotate({
  identifier: "SessionHand.Step",
})
export type Step = typeof Step.Type

export const Files = Schema.Literals(["move", "checkpoint", "leave"]).annotate({
  identifier: "SessionHand.Files",
  description: "`move`: the unpushed work moves. `checkpoint`: the last copy moves. `leave`: nothing moves.",
})
export type Files = typeof Files.Type

export interface Move extends Schema.Schema.Type<typeof Move> {}
export const Move = Schema.Struct({
  id: SessionFiles.MoveID,
  to: Choice,
  name: Schema.String,
  folder: Schema.NullOr(Schema.String),
  step: Step,
  isWaitingForDevice: Schema.Boolean.annotate({
    description: "“Move when it’s back”: it starts when the old device is online.",
  }),
  canCancel: Schema.Boolean,
}).annotate({ identifier: "SessionHand.Move" })

export interface FailedMove extends Schema.Schema.Type<typeof FailedMove> {}
export const FailedMove = Schema.Struct({
  id: SessionFiles.MoveID,
  to: Choice,
  name: Schema.String,
  step: Step,
  reason: Schema.String,
  canLeaveFiles: Schema.Boolean.annotate({ description: "Offer “Move without files”." }),
  at: Schema.DateTimeUtc,
}).annotate({ identifier: "SessionHand.FailedMove" })

export const Status = Schema.Union([
  Schema.Struct({ status: Schema.Literal("ready") }),
  Schema.Struct({ status: Schema.Literal("asleep") }),
  Schema.Struct({ status: Schema.Literal("starting"), since: Schema.DateTimeUtc }),
  Schema.Struct({ status: Schema.Literal("offline"), since: Schema.DateTimeUtc, isWaiting: Schema.Boolean }),
  Schema.Struct({ status: Schema.Literal("removed"), reason: Schema.Literals(["device", "space", "type"]) }),
  Schema.Struct({
    status: Schema.Literal("failed"),
    reason: Schema.String,
    retryAt: Schema.NullOr(Schema.DateTimeUtc),
  }),
  Schema.Struct({ status: Schema.Literal("capacity"), retryAt: Schema.DateTimeUtc }),
]).annotate({ identifier: "SessionHand.Status" })
export type Status = typeof Status.Type

export interface Checkpoint extends Schema.Schema.Type<typeof Checkpoint> {}
export const Checkpoint = Schema.Struct({
  at: Schema.NullOr(Schema.DateTimeUtc),
  failure: Schema.NullOr(Schema.String),
}).annotate({ identifier: "SessionHand.Checkpoint" })

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  hand: Choice,
  name: Schema.String.annotate({
    description: "What the app shows, such as “Node 24”, “Space device” or “No device”.",
  }),
  folder: Schema.NullOr(Schema.String),
  state: Status,
  replacedName: Schema.optionalKey(Schema.NullOr(Schema.String)).annotate({
    description:
      "The device type that this chat used until an admin removed it. The chat got `hand` then, and the files on the old device are gone.",
  }),
  move: Schema.NullOr(Move),
  failedMove: Schema.NullOr(FailedMove),
  checkpoint: Schema.NullOr(Checkpoint).annotate({
    description: "Null for a hand that is no device, and when the owner turned copies off.",
  }),
}).annotate({ identifier: "SessionHand.Info" })

export interface Offer extends Schema.Schema.Type<typeof Offer> {}
export const Offer = Schema.Struct({
  hand: Choice,
  group: Schema.Literals(["cloud", "own", "shared", "none"]),
  name: Schema.String,
  ownerName: Schema.NullOr(Schema.String),
  isDefault: Schema.Boolean,
  isOnline: Schema.Boolean,
  offlineSince: Schema.NullOr(Schema.DateTimeUtc),
  sessionsPerMachine: Schema.NullOr(Schema.Int).annotate({ description: "Null for a hand with no limit." }),
  os: Schema.optionalKey(DeviceIdentity.Os),
  arch: Schema.optionalKey(DeviceIdentity.Arch),
  platforms: Schema.optionalKey(Schema.Array(PreviewPlatform.Name)).annotate({
    description:
      "The platforms that its machine template declares for previews. Ren did not check them. Left out: nobody declared them.",
  }),
}).annotate({
  identifier: "SessionHand.Offer",
  description: "One row of the device menu. `os` and `arch` are left out when Ren does not know them.",
})

export const Offers = Schema.Array(Offer).annotate({ identifier: "SessionHand.Offers" })
export type Offers = typeof Offers.Type

export interface SetInput extends Schema.Schema.Type<typeof SetInput> {}
export const SetInput = Schema.Struct({
  hand: Choice,
  files: Schema.optional(Files).annotate({
    description: "Without it: `move`, or `checkpoint` when the old device is offline and has one.",
  }),
  whenDeviceIsBack: Schema.optional(Schema.Boolean),
}).annotate({ identifier: "SessionHand.SetInput" })

export interface CancelInput extends Schema.Schema.Type<typeof CancelInput> {}
export const CancelInput = Schema.Struct({ moveId: SessionFiles.MoveID }).annotate({
  identifier: "SessionHand.CancelInput",
})

export interface Preview extends Schema.Schema.Type<typeof Preview> {}
export const Preview = Schema.Struct({
  folder: Schema.NullOr(Schema.String),
  unpushedCommits: Schema.Int,
  changedFiles: Schema.Int,
  leftBehind: Schema.Array(Schema.String).annotate({ description: "Names such as .env and node_modules." }),
  keysNotAvailable: Schema.Array(Schema.String),
  appsNotAvailable: Schema.Array(Schema.String),
  checkpointAt: Schema.NullOr(Schema.DateTimeUtc),
  allowed: Schema.Array(Files),
  canWaitForDevice: Schema.Boolean,
}).annotate({ identifier: "SessionHand.Preview", description: "What the move dialog shows." })

export const Asker = Schema.Union([
  Schema.Struct({ type: Schema.Literal("person"), userId: Auth.UserID }),
  Schema.Struct({
    type: Schema.Literal("agent"),
    userId: Auth.UserID,
    messageId: SessionMessage.ID,
    reason: Schema.Literals(["asked", "offline"]),
  }),
  Schema.Struct({ type: Schema.Literal("ren"), reason: Schema.Literals(["brainChange", "deviceIsBack"]) }),
]).annotate({ identifier: "SessionHand.Asker" })
export type Asker = typeof Asker.Type
