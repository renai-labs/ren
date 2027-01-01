export * as DeviceToken from "./device-token.js"

import { Device } from "@ren/schema/device"
import { Machine } from "@ren/schema/machine"
import { Schema } from "effect"

export interface ConnectClaims extends Schema.Schema.Type<typeof ConnectClaims> {}
export const ConnectClaims = Schema.Struct({
  typ: Schema.Literal("device-connect"),
  kid: Schema.NonEmptyString,
  device: Device.ID,
  machine: Machine.ID,
  generation: Schema.Int,
  connection: Schema.NonEmptyString,
  exp: Schema.Int,
}).annotate({ identifier: "DeviceToken.ConnectClaims" })

export interface ReportClaims extends Schema.Schema.Type<typeof ReportClaims> {}
export const ReportClaims = Schema.Struct({
  typ: Schema.Literal("device-report"),
  kid: Schema.NonEmptyString,
  device: Device.ID,
  connection: Schema.NonEmptyString,
  exp: Schema.Int,
}).annotate({ identifier: "DeviceToken.ReportClaims" })

export interface RelayClaims extends Schema.Schema.Type<typeof RelayClaims> {}
export const RelayClaims = Schema.Struct({
  typ: Schema.Literal("device-relay"),
  kid: Schema.NonEmptyString,
  device: Device.ID,
  exp: Schema.Int,
}).annotate({ identifier: "DeviceToken.RelayClaims" })

export const lifetimeSeconds = { connect: 5 * 60, relay: 5 * 60, report: 30 * 24 * 60 * 60 } as const
