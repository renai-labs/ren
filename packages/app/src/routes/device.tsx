import { createFileRoute, redirect } from "@tanstack/react-router"
import { DevicePairing } from "../lib/device-pairing.js"

// oxlint-disable-next-line ren/no-comments -- The terminal opens /device#<code>. The code leaves the address at once, so the browser's history, the sign-in link and analytics never have it.
export const Route = createFileRoute("/device")({
  head: () => ({ meta: [{ title: "Connect a device · Ren" }] }),
  beforeLoad: (options) => {
    const code = DevicePairing.parse(options.location.hash)
    // oxlint-disable-next-line ren/no-comments -- Without a code the person came to enter one, so a code from before does not count any more.
    if (code) DevicePairing.remember(options.context.platform, code)
    else DevicePairing.forget(options.context.platform)
    throw redirect({ to: "/devices/approve", hash: "", replace: true })
  },
})
