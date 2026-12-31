export * as DeviceIdentity from "./identity.js"

import { Schema } from "effect"
import { Identifier } from "../identifier.js"

export const ID = Identifier.make("dev", "Device.ID")
export type ID = typeof ID.Type

export const Os = Schema.Literals(["macos", "linux"]).annotate({ identifier: "Device.Os" })
export type Os = typeof Os.Type

export const Arch = Schema.Literals(["arm64", "x64"]).annotate({ identifier: "Device.Arch" })
export type Arch = typeof Arch.Type
