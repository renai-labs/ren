export * as DeviceRelayUsage from "./device-relay-usage.js"

import { Effect, Option } from "effect"
import { Deployment } from "./deployment.js"
import { CloudflareUsage } from "./machine-provider/cloudflare-usage.js"

// oxlint-disable-next-line ren/no-comments -- What the relay of people's computers costs Ren, for each place where it can run. After a change to another relay, computers use the one on Cloudflare for up to a day longer, so its usage is read for as long as its settings are there.
export const meters = Effect.gen(function* () {
  const kind = yield* Deployment.deviceRelay
  const isInUse = Option.contains(kind, "cloudflare")
  const meter = yield* CloudflareUsage.relay({ isInUse })
  return [
    ...(Option.contains(kind, "server")
      ? [
          {
            provider: "server",
            meter: { _tag: "Unmetered" as const, part: "the relay of computers", reason: "It runs in Ren’s server" },
          },
        ]
      : []),
    ...(isInUse || meter._tag === "Metered" ? [{ provider: "cloudflare", meter }] : []),
  ]
})
