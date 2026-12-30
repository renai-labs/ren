export * as RelayApi from "./relay-api.js"

import type { Device } from "@ren/schema/device"
import { HandApi } from "./hand-api.js"

export const paths = {
  connect: (device: Device.ID) => `/devices/${device}/connect`,
  call: (device: Device.ID) => `/devices/${device}/v1/rpc`,
  disconnect: (device: Device.ID) => `/devices/${device}/disconnect`,
  refuse: (device: Device.ID) => `/devices/${device}/refuse`,
} as const

export const RefuseInput = HandApi.RefuseInput
