import { Preview } from "@ren/schema/preview"
import { Session } from "@ren/schema/session"
import { expect } from "bun:test"
import { Effect } from "effect"
import { testEffect } from "./lib/effect.js"
import { TestServer } from "./lib/server.js"
import { ShownDevice } from "./lib/shown-device.js"
import { TestComputer } from "./lib/test-computer.js"

const { attach, hand, startHub, touch, watch } = ShownDevice

const { having, mac, without } = TestComputer

const simulatorID = "0A1B2C3D-0000-4000-8000-0123456789AB"

const device = { platform: "ios", id: simulatorID } as const

const simctl = (command: string) => `/usr/bin/xcrun simctl ${command}`

const link = "shop://cart?a=1&b=$(id)"

const ready = having(mac, {
  commands: {
    [simctl(`ui ${simulatorID} appearance`)]: "light\n",
    [simctl(`ui ${simulatorID} appearance dark`)]: "",
    [simctl(`launch --terminate-running-process ${simulatorID} com.example.shop`)]: "com.example.shop: 4242\n",
    [simctl(`openurl ${simulatorID} ${link}`)]: "",
    [simctl(`spawn ${simulatorID} notifyutil -p com.apple.UIKit.SimulatorShake`)]: "",
  },
})

const fake = TestComputer.make(ready)

const it = testEffect(TestServer.on(fake.computer))

it.live("starts a simulator, drives it, and turns off what it started", () =>
  Effect.gen(function* () {
    fake.become(ready)
    const hub = yield* startHub({ HUB_SIMULATOR: simulatorID }, Session.ID.create())
    const run = yield* attach(hub, { device })
    expect(run.model).toBe("iPhone 17, iOS 27.0")
    expect(yield* hub.next).toEqual({ booted: simulatorID })
    const grantID = Preview.GrantID.create()
    yield* hub.client["preview.lease"]({ runID: run.runID, grants: [{ id: grantID, forMs: 60_000 }] })
    const viewer = yield* watch({ hand: yield* hand, runID: run.runID }, grantID)
    expect(yield* viewer.nextFrame).toMatchObject({ kind: "description", bytes: new Uint8Array([1, 100, 0, 31]) })
    expect(yield* viewer.nextFrame).toMatchObject({ kind: "key", bytes: new Uint8Array([7, 7]) })
    yield* viewer.input(0, touch("down", 0.3), touch("up", 0.3), { type: "text", text: "A" }, { type: "rotate" })
    const inputs = yield* Effect.all(Array.from({ length: 7 }, () => hub.next))
    expect(inputs.map((entry) => entry.input)).toMatchObject([
      { tag: 3, type: "begin", x: 0.3 },
      { tag: 3, type: "end" },
      { tag: 6, type: "down", usage: 0xe1 },
      { tag: 6, type: "down", usage: 0x04, key: "A", shifted: true },
      { tag: 6, type: "up", usage: 0x04 },
      { tag: 6, type: "up", usage: 0xe1 },
      { tag: 7, orientation: "landscape_left" },
    ])
    const looked = yield* hub.client["preview.act"]({ runID: run.runID, action: { type: "look" } })
    expect(looked.tree?.elements).toEqual([
      { role: "textbox", label: "Password", frame: { x: 0.1, y: 0.1, width: 0.5, height: expect.closeTo(0.05) } },
    ])
    expect(yield* hub.client["preview.stop"]({ runID: run.runID })).toEqual({
      hasStoppedApp: true,
      hasStoppedDevice: true,
    })
    expect((yield* viewer.ended).type).toBe("failed")
  }),
)

it.live("offers what the simulator can do, and does it", () =>
  Effect.gen(function* () {
    fake.become(ready)
    const hub = yield* startHub({ HUB_SIMULATOR: simulatorID }, Session.ID.create())
    const run = yield* attach(hub, { device: { ...device, app: "com.example.shop" } })
    const grantID = Preview.GrantID.create()
    yield* hub.client["preview.lease"]({ runID: run.runID, grants: [{ id: grantID, forMs: 60_000 }] })
    const viewer = yield* watch({ hand: yield* hand, runID: run.runID }, grantID)
    expect((yield* viewer.nextOffers).offers).toEqual(["restartApp"])
    expect(yield* viewer.nextOffers).toEqual({
      type: "offers",
      offers: ["restartApp", "appearance", "openLink", "shake"],
      appearance: "light",
    })
    const act = (action: Parameters<(typeof hub.client)["preview.act"]>[0]["action"]) =>
      hub.client["preview.act"]({ runID: run.runID, action })
    const before = fake.ran.length
    yield* act({ type: "restartApp" })
    yield* act({ type: "openLink", url: link })
    yield* act({ type: "shake" })
    yield* act({ type: "appearance", appearance: "dark" })
    expect(fake.ran.slice(before)).toEqual(
      expect.arrayContaining([
        simctl(`launch --terminate-running-process ${simulatorID} com.example.shop`),
        simctl(`openurl ${simulatorID} ${link}`),
        simctl(`spawn ${simulatorID} notifyutil -p com.apple.UIKit.SimulatorShake`),
        simctl(`ui ${simulatorID} appearance dark`),
      ]),
    )
  }),
)

it.live("starts no simulator on a computer that lacks its tools, and says what is missing", () =>
  Effect.gen(function* () {
    fake.become(without(mac, "Xcode.app"))
    const hub = yield* startHub({ HUB_SIMULATOR: simulatorID }, Session.ID.create())
    expect(yield* Effect.flip(attach(hub, { device }))).toMatchObject({
      reason: "unsupported",
      message: "Xcode and iOS simulator runtime are missing.",
      readiness: { platform: "ios", state: "setupRequired" },
    })
    expect(yield* hub.logged).toEqual([])
  }),
)
