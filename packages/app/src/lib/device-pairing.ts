export * as DevicePairing from "./device-pairing.js"

import { Device } from "@ren/schema/device"
import { queryOptions } from "@tanstack/react-query"
import { Option, Schema } from "effect"
import type { Platform } from "../platform/platform.js"
import type { Runtime } from "./runtime.js"

const storageKey = "device-code.v1"

const key = (code: string) => ["device-pairing", code] as const

export const parse = (text: string) =>
  Option.getOrUndefined(Schema.decodeUnknownOption(Device.Code)(text.trim().toUpperCase()))

export const remember = (platform: Platform.Info, code: string) => platform.windowStorage?.set(storageKey, code)

export const remembered = (platform: Platform.Info) => parse(platform.windowStorage?.get(storageKey) ?? "")

export const forget = (platform: Platform.Info) => platform.windowStorage?.remove(storageKey)

export const options = (client: Runtime.Context["client"], code: string) =>
  queryOptions({
    queryKey: key(code),
    queryFn: (context) => client.devicePairing.find({ code }, { signal: context.signal }),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  })
