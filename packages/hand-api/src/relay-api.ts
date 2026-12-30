export * as RelayApi from "./relay-api.js"

import type { Device } from "@ren/schema/device"
import { Schema } from "effect"
import { HandApi } from "./hand-api.js"

export const paths = {
  connect: (device: Device.ID) => `/devices/${device}/connect`,
  call: (device: Device.ID) => `/devices/${device}/v1/rpc`,
  disconnect: (device: Device.ID) => `/devices/${device}/disconnect`,
  refuse: (device: Device.ID) => `/devices/${device}/refuse`,
} as const

export interface RefuseInput extends Schema.Schema.Type<typeof RefuseInput> {}
export const RefuseInput = Schema.Struct({ refusals: Schema.Array(HandApi.RefuseInput) }).annotate({
  identifier: "RelayApi.RefuseInput",
})
