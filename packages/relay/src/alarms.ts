export * as Alarms from "./alarms.js"

import type { Device } from "@ren/schema/device"
import { Context, type Effect, type Option } from "effect"

export interface Interface {
  readonly set: (device: Device.ID, atMs: Option.Option<number>) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/relay/Alarms") {}
