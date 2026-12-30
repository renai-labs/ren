export * as Lines from "./lines.js"

import type { Device } from "@ren/schema/device"
import type { Machine } from "@ren/schema/machine"
import { Context, Effect, Layer, Option } from "effect"

export interface Socket {
  readonly send: (frame: string | Uint8Array) => Effect.Effect<void>
  readonly close: (code: number, reason: string) => Effect.Effect<void>
}

export interface Line {
  readonly socket: Socket
  readonly connection: string
  readonly machineId: Machine.ID
  readonly generation: number
  readonly reportToken: string
}

export interface Interface {
  readonly open: (device: Device.ID, line: Line) => Effect.Effect<void>
  readonly current: (device: Device.ID) => Effect.Effect<Option.Option<Line>>
  readonly forget: (device: Device.ID, connection: string) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/relay/Lines") {}

export const layerMemory = Layer.sync(Service, () => {
  const lines = new Map<Device.ID, Line>()
  return Service.of({
    open: (device, line) => Effect.sync(() => lines.set(device, line)),
    current: (device) => Effect.sync(() => Option.fromNullishOr(lines.get(device))),
    forget: (device, connection) =>
      Effect.sync(() => {
        if (lines.get(device)?.connection === connection) lines.delete(device)
      }),
  })
})
