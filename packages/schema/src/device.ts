export * as Device from "./device.js"

import { Identifier } from "./identifier.js"

export const ID = Identifier.make("dev", "Device.ID")
export type ID = typeof ID.Type
