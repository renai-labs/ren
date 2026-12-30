export * as SessionHand from "./session-hand.js"

import { Schema } from "effect"
import { Device } from "./device.js"
import { Identifier } from "./identifier.js"
import { MachineTemplate } from "./machine-template.js"
import { SessionFiles } from "./session-files.js"

export const ID = Identifier.make("shd", "SessionHand.ID")
export type ID = typeof ID.Type

export const Choice = Schema.Union([
  Schema.Struct({ placement: Schema.Literal("colocated") }),
  Schema.Struct({ placement: Schema.Literal("remote"), machineTemplateId: MachineTemplate.ID }),
  Schema.Struct({ placement: Schema.Literal("standard") }),
  Schema.Struct({ placement: Schema.Literal("device"), deviceId: Device.ID }),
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
  move: Schema.NullOr(Move),
  failedMove: Schema.NullOr(FailedMove),
  checkpoint: Schema.NullOr(Checkpoint).annotate({
    description: "Null for a hand that is no device, and when the owner turned copies off.",
  }),
}).annotate({ identifier: "SessionHand.Info" })
