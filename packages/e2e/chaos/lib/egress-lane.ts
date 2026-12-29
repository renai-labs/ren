export * as EgressLane from "./egress-lane.js"

import { EgressHarness } from "@ren/server/testing"
import { Link } from "./faults/link.js"
import { Owned } from "./owned.js"

export const start = () =>
  Owned.start(async (owned) => {
    const binary = await EgressHarness.build()
    const certificates = await EgressHarness.certificates()
    owned.defer(() => EgressHarness.cleanup(certificates))
    const renPort = EgressHarness.freePort()
    const tunnelPort = EgressHarness.freePort()
    const run = () =>
      EgressHarness.start({ binary, certificates, hook: `https://localhost:${renPort}`, tunnelPort, drain: "0s" })
    const state = { running: await run() }
    const crash = () => state.running.stop()
    owned.defer(crash)
    const tunnel = await Link.make(`http://127.0.0.1:${tunnelPort}`)
    owned.defer(tunnel.stop)
    const control = await Link.make(`https://127.0.0.1:${state.running.control}`)
    owned.defer(control.stop)
    return {
      host: "ren.test",
      tunnel,
      crash,
      start: async () => {
        state.running = await run()
        control.target(`https://127.0.0.1:${state.running.control}`)
      },
      env: {
        EGRESS_PROXY_ADDRESS: new URL(tunnel.url).host,
        EGRESS_CA_FILE: certificates.mitmCa,
        EGRESS_PORT: String(renPort),
        EGRESS_TLS_CERT: certificates.serverCert,
        EGRESS_TLS_KEY: certificates.serverKey,
        EGRESS_TLS_CA: certificates.ca,
        EGRESS_CONTROL_URLS: control.url,
        EGRESS_CONTROL_TLS_CERT: certificates.clientCert,
        EGRESS_CONTROL_TLS_KEY: certificates.clientKey,
        EGRESS_CONTROL_TLS_CA: certificates.ca,
      },
    }
  })

export type Instance = Awaited<ReturnType<typeof start>>
