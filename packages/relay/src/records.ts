export * as Records from "./records.js"

import { HandApi } from "@ren/hand-api/hand-api"
import type { Device } from "@ren/schema/device"
import { Machine } from "@ren/schema/machine"
import { Context, Effect, Layer, Schema } from "effect"

const UntilMs = { untilMs: Schema.Int }

export type Info = typeof Info.Type
export const Info = Schema.Struct({
  line: Schema.NullOr(
    Schema.Struct({
      connection: Schema.String,
      stage: Schema.Literals(["opened", "greeted", "online"]),
      openedAtMs: Schema.Int,
      heardAtMs: Schema.Int,
    }),
  ),
  machine: Schema.NullOr(Schema.Struct({ machineId: Machine.ID, generation: Schema.Int })),
  offlineSinceMs: Schema.NullOr(Schema.Int),
  usedConnections: Schema.Array(Schema.Struct({ connection: Schema.String, ...UntilMs })),
  refusals: Schema.Array(Schema.Struct({ ...HandApi.RefuseInput.fields, ...UntilMs })),
  reported: Schema.Array(Schema.Struct({ connection: Schema.String, reportToken: Schema.String, ...UntilMs })).annotate(
    {
      description: "The connections that Ren may show as online.",
    },
  ),
  reportAfterMs: Schema.Int,
  lastCall: Schema.Int.annotate({ description: "No call of the open line has a higher number." }),
  removedUntilMs: Schema.NullOr(Schema.Int),
}).annotate({
  identifier: "Relay.Record",
  description: "What the relay keeps of one device. It has no command and no output.",
})

export const empty: Info = {
  line: null,
  machine: null,
  offlineSinceMs: null,
  usedConnections: [],
  refusals: [],
  reported: [],
  reportAfterMs: 0,
  lastCall: 0,
  removedUntilMs: null,
}

export interface Interface {
  readonly modify: <A>(device: Device.ID, change: (info: Info) => readonly [A, Info]) => Effect.Effect<A>
}

export class Service extends Context.Service<Service, Interface>()("@ren/relay/Records") {}

export const layerMemory = Layer.sync(Service, () => {
  const records = new Map<Device.ID, Info>()
  return Service.of({
    modify: (device, change) =>
      Effect.sync(() => {
        const [result, next] = change(records.get(device) ?? empty)
        if (next === empty) records.delete(device)
        else records.set(device, next)
        return result
      }),
  })
})
