export * as DeviceToken from "./device-token.js"

import { Device } from "@ren/schema/device"
import { Machine } from "@ren/schema/machine"
import { Schema } from "effect"
import { DeviceApi } from "./device-api.js"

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

// oxlint-disable-next-line ren/no-comments -- What a computer said about itself when it asked for a line, and the address of that line. The report brings it back, so Ren takes it over only for a line that opened. A Ren from before this gives a token without it.
export interface Facts extends Schema.Schema.Type<typeof Facts> {}
export const Facts = Schema.Struct({ ...DeviceApi.ConnectInput.fields, url: Schema.String }).annotate({
  identifier: "DeviceToken.Facts",
})

export interface ReportClaims extends Schema.Schema.Type<typeof ReportClaims> {}
export const ReportClaims = Schema.Struct({
  typ: Schema.Literal("device-report"),
  kid: Schema.NonEmptyString,
  device: Device.ID,
  connection: Schema.NonEmptyString,
  facts: Schema.optionalKey(Facts),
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
