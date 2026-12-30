export * as DeviceRelayUsage from "./device-relay-usage.js"

import { Effect, Option } from "effect"
import { Deployment } from "./deployment.js"
import { CloudflareUsage } from "./machine-provider/cloudflare-usage.js"

// oxlint-disable-next-line ren/no-comments -- What the relay of people's computers costs Ren, for each place where it can run. Nothing on a Ren without a relay.
export const meters = Effect.gen(function* () {
  const kind = yield* Deployment.deviceRelay
  if (Option.isNone(kind)) return []
  switch (kind.value) {
    case "server":
      return [
        {
          provider: "server",
          meter: { _tag: "Unmetered" as const, part: "the relay of computers", reason: "It runs in Ren’s server" },
        },
      ]
    case "cloudflare":
      return [{ provider: "cloudflare", meter: yield* CloudflareUsage.relay }]
  }
})
