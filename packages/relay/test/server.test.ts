import { BunSocket } from "@effect/platform-bun"
import { Relay, testEffect } from "@ren/executor/testing"
import { RelayApi } from "@ren/hand-api/relay-api"
import { RelayFrames } from "@ren/hand-api/relay-frames"
import { Brain } from "@ren/schema/brain"
import { expect } from "bun:test"
import { Effect, Queue } from "effect"
import { RelayHost } from "./lib/host.js"
import { RawDevice } from "./lib/raw-device.js"
import { TestRen } from "./lib/ren.js"
import { RelaySuite } from "./lib/suite.js"

RelaySuite.run("the Ren server", RelayHost.server)

testEffect(BunSocket.layerWebSocketConstructor).live(
  "closes the line of a device that takes nothing any more, before a frame is lost",
  () =>
    Effect.gen(function* () {
      const renUrl = yield* TestRen.serve
      const host = yield* RelayHost.server(renUrl)
      const proxy = yield* Relay.make(Number(new URL(host.url).port))
      const computer = yield* TestRen.computer(renUrl, `${proxy.url}/relay`)
      const device = yield* RawDevice.open(computer)
      yield* device.hello
      expect(yield* Queue.take(computer.reports)).toMatchObject({ isOnline: true })
      yield* proxy.freeze
      const token = yield* TestRen.handToken(computer, Brain.ID.create())
      const body = new Uint8Array(RelayFrames.limits.windowBytes)
      const answers = yield* Effect.forEach(
        Array.from({ length: 160 }),
        () =>
          Effect.promise(async () => {
            const url = `${host.url}${RelayApi.paths.call(computer.device)}`
            const response = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}` }, body })
            return response.status
          }),
        { concurrency: "unbounded" },
      )
      expect(answers.filter((status) => status === RelayFrames.refusalStatus.lineDropped).length).toBeGreaterThan(0)
      expect(yield* Queue.take(computer.reports)).toMatchObject({ isOnline: false })
    }),
  20_000,
)
