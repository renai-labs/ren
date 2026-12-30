export * as DeviceProcess from "./device-process.js"

import { Schema } from "effect"
import { Device } from "./device.js"

export interface StoredDevice extends Schema.Schema.Type<typeof StoredDevice> {}
export const StoredDevice = Schema.Struct({
  deviceId: Device.ID,
  deviceToken: Schema.RedactedFromValue(Schema.String),
  url: Schema.String,
}).annotate({ identifier: "DeviceProcess.StoredDevice", description: "~/.ren/device.json, mode 0600." })
