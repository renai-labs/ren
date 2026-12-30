export * as DeviceProcess from "./device-process.js"

import { Schema } from "effect"
import { Device } from "./device.js"

export interface StoredDevice extends Schema.Schema.Type<typeof StoredDevice> {}
export const StoredDevice = Schema.Struct({
  deviceId: Device.ID,
  deviceToken: Schema.RedactedFromValue(Schema.String),
  url: Schema.String,
  name: Schema.optionalKey(Schema.String),
  organization: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "DeviceProcess.StoredDevice", description: "~/.ren/device.json, mode 0600." })

// oxlint-disable-next-line ren/no-comments -- The program ends with this code when it made room for a new version.
export const updateExitCode = 75

export const variables = { home: "REN_DEVICE_HOME", root: "REN_DEVICE_ROOT" } as const

export const ToExecutor = Schema.Union([
  Schema.Struct({ type: Schema.Literal("updateReady"), version: Schema.String }),
  Schema.Struct({ type: Schema.Literal("stop") }),
]).annotate({ identifier: "DeviceProcess.ToExecutor" })
export type ToExecutor = typeof ToExecutor.Type

// oxlint-disable-next-line ren/no-comments -- Each side drops a message that it does not know, so a new `ren` works with an older program and the other way round.
export const FromExecutor = Schema.Union([
  Schema.Struct({ type: Schema.Literal("online") }),
  Schema.Struct({ type: Schema.Literal("offline"), reason: Schema.String }),
  Schema.Struct({ type: Schema.Literal("canSleep"), message: Schema.String }),
  Schema.Struct({ type: Schema.Literal("replaced"), reason: Schema.String }),
  Schema.Struct({ type: Schema.Literal("removed") }),
  Schema.Struct({ type: Schema.Literal("tooOld"), minimum: Schema.String }),
  Schema.Struct({ type: Schema.Literal("commands"), pids: Schema.Array(Schema.Int) }).annotate({
    description:
      "The process groups that run now. If the program dies without a stop, `ren` ends them, because nobody else would.",
  }),
]).annotate({ identifier: "DeviceProcess.FromExecutor" })
export type FromExecutor = typeof FromExecutor.Type
