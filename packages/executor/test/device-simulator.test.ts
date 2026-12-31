import { Preview } from "@ren/schema/preview"
import { Session } from "@ren/schema/session"
import { expect } from "bun:test"
import { Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"
import { DeviceSimulator } from "../src/device-simulator.js"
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

const listOf = (time: string | undefined) => ({
  [simctl("list -j devices")]: JSON.stringify({
    devices: {
      "com.apple.CoreSimulator.SimRuntime.iOS-27-0": [
        { udid: "another", state: "Booted", lastBootedAt: "2026-12-31T07:00:00Z" },
        { udid: simulatorID, state: time ? "Booted" : "Shutdown", lastBootedAt: time ?? "2026-12-30T07:00:00Z" },
      ],
    },
  }),
})

const morning = "2026-12-31T08:00:00Z"

const noon = "2026-12-31T12:00:00Z"

const ready = having(mac, {
  commands: {
    ...listOf(morning),
    [simctl(`ui ${simulatorID} appearance`)]: "light\n",
    [simctl(`ui ${simulatorID} appearance dark`)]: "",
    [simctl(`launch --terminate-running-process ${simulatorID} com.example.shop`)]: "com.example.shop: 4242\n",
    [simctl(`openurl ${simulatorID} ${link}`)]: "",
  },
})

const bootedAt = (time: string | undefined) => having(ready, { commands: listOf(time) })

const tell = (
  port: number,
  state: { readonly isBroken?: boolean; readonly isBooted?: boolean; readonly isHeld?: boolean },
) =>
  Effect.promise(() =>
    fetch(`http://127.0.0.1:${port}/test/simulator`, { method: "POST", body: JSON.stringify(state) }),
  )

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
      offers: ["restartApp", "appearance", "openLink"],
      appearance: "light",
    })
    const act = (action: Parameters<(typeof hub.client)["preview.act"]>[0]["action"]) =>
      hub.client["preview.act"]({ runID: run.runID, action })
    const before = fake.ran.length
    yield* act({ type: "restartApp" })
    yield* act({ type: "openLink", url: link })
    expect((yield* Effect.flip(act({ type: "shake" }))).message).toBe("Ren cannot shake an iOS simulator.")
    yield* act({ type: "appearance", appearance: "dark" })
    expect(fake.ran.slice(before)).toEqual(
      expect.arrayContaining([
        simctl(`launch --terminate-running-process ${simulatorID} com.example.shop`),
        simctl(`openurl ${simulatorID} ${link}`),
        simctl(`ui ${simulatorID} appearance dark`),
      ]),
    )
  }),
)

it.live("asks before it shows a simulator that a person turned on after a start of the chat failed", () =>
  Effect.gen(function* () {
    fake.become(bootedAt(undefined))
    const hub = yield* startHub({ HUB_SIMULATOR: simulatorID }, Session.ID.create())
    yield* tell(hub.port, { isBroken: true })
    expect(yield* Effect.flip(attach(hub, { device }))).toMatchObject({ reason: "noAnswer" })
    fake.become(bootedAt(morning))
    yield* tell(hub.port, { isBroken: false, isBooted: true })
    expect(yield* Effect.flip(attach(hub, { device }))).toMatchObject({ reason: "notOwned" })
    const run = yield* attach(hub, { device, mayUseRunningDevice: true })
    expect(yield* Effect.flip(attach(hub, { device }))).toMatchObject({ reason: "notOwned" })
    expect(yield* hub.client["preview.stop"]({ runID: run.runID })).toMatchObject({ hasStoppedDevice: false })
    expect(yield* hub.logged).toEqual([])
  }),
)

it.live("shows its own simulator again without a question, until a person turns it off and on", () =>
  Effect.gen(function* () {
    fake.become(bootedAt(morning))
    const hub = yield* startHub({ HUB_SIMULATOR: simulatorID }, Session.ID.create())
    const run = yield* attach(hub, { device })
    expect((yield* attach(hub, { device })).runID).toBe(run.runID)
    fake.become(bootedAt(noon))
    expect(yield* Effect.flip(attach(hub, { device }))).toMatchObject({ reason: "notOwned" })
  }),
)

it.live("keeps its own simulator when Ren itself turns it off and on", () =>
  Effect.gen(function* () {
    fake.become(bootedAt(morning))
    const hub = yield* startHub({ HUB_SIMULATOR: simulatorID }, Session.ID.create())
    const run = yield* attach(hub, { device })
    yield* Effect.repeat(hub.next, { until: (entry) => entry.booted === simulatorID })
    yield* tell(hub.port, { isHeld: true })
    const restarting = yield* hub.client["preview.act"]({
      runID: run.runID,
      action: { type: "restartDevice" },
    }).pipe(Effect.forkChild)
    expect(yield* hub.next).toEqual({ shutdown: simulatorID })
    fake.become(bootedAt(noon))
    yield* tell(hub.port, { isHeld: false })
    yield* Fiber.join(restarting)
    expect((yield* attach(hub, { device })).runID).toBe(run.runID)
    expect(yield* hub.client["preview.stop"]({ runID: run.runID })).toMatchObject({ hasStoppedDevice: true })
  }),
)

// oxlint-disable-next-line ren/no-comments -- A simulator that the chat started and that a person watches. `takeOver` is a person who turns it off and on.
const watched = Effect.fnUntraced(function* () {
  fake.become(bootedAt(morning))
  const hub = yield* startHub({ HUB_SIMULATOR: simulatorID }, Session.ID.create())
  const run = yield* attach(hub, { device })
  const grant = { id: Preview.GrantID.create(), forMs: 60_000 }
  yield* hub.client["preview.lease"]({ runID: run.runID, grants: [grant] })
  const viewer = yield* watch({ hand: yield* hand, runID: run.runID }, grant.id)
  yield* viewer.nextFrame
  yield* hub.logged
  return { ...hub, run, grant, viewer, takeOver: Effect.sync(() => fake.become(bootedAt(noon))) }
})

it.live("ends every view of a simulator that a person turned off and on, and asks again", () =>
  Effect.gen(function* () {
    const hub = yield* watched()
    expect(hub.run.isOwnDevice).toBe(true)
    yield* hub.takeOver
    expect((yield* hub.viewer.ended.pipe(Effect.timeout("4 seconds"))).type).toBe("failed")
    yield* hub.viewer.input(0, touch("down", 0.3), touch("up", 0.3))
    const lease = hub.client["preview.lease"]({ runID: hub.run.runID, grants: [hub.grant] })
    expect(yield* Effect.flip(lease)).toMatchObject({ _tag: "PreviewRunGoneError" })
    expect(yield* Effect.flip(attach(hub, { device }))).toMatchObject({ reason: "notOwned" })
    expect(yield* hub.logged).toEqual([])
  }),
)

it.live("never acts on or turns off a simulator that a person turned on a moment ago", () =>
  Effect.gen(function* () {
    const driven = yield* watched()
    yield* driven.takeOver
    const act = driven.client["preview.act"]({
      runID: driven.run.runID,
      action: { type: "tap", at: { x: 0.2, y: 0.5 } },
    })
    expect(yield* Effect.flip(act)).toMatchObject({ _tag: "PreviewRunGoneError" })
    expect(yield* driven.logged).toEqual([])
    const stopped = yield* watched()
    yield* stopped.takeOver
    expect(yield* stopped.client["preview.stop"]({ runID: stopped.run.runID })).toMatchObject({
      hasStoppedDevice: false,
    })
    expect(yield* stopped.logged).toEqual([])
  }),
)

it.live("leaves a simulator off that a person turned off, until somebody asks for it", () =>
  Effect.gen(function* () {
    const hub = yield* watched()
    yield* tell(hub.port, { isBooted: false })
    fake.become(bootedAt(undefined))
    expect((yield* hub.viewer.ended.pipe(Effect.timeout("4 seconds"))).type).toBe("failed")
    expect(yield* Effect.flip(attach(hub, { device, onlyRunning: true }))).toMatchObject({
      reason: "notRunning",
      message: "iPhone 17 is turned off.",
    })
    expect(yield* hub.logged).toEqual([])
    fake.become(bootedAt(noon))
    expect(yield* attach(hub, { device })).toMatchObject({ isOwnDevice: true })
    expect(yield* hub.next).toEqual({ booted: simulatorID })
  }),
)

it.live("never turns off a simulator whose boot this Xcode does not name", () =>
  Effect.gen(function* () {
    fake.become(having(ready, { commands: { [simctl("list -j devices")]: JSON.stringify({ devices: {} }) } }))
    const hub = yield* startHub({ HUB_SIMULATOR: simulatorID }, Session.ID.create())
    const run = yield* attach(hub, { device })
    expect(run.isOwnDevice).toBe(false)
    expect(yield* hub.client["preview.stop"]({ runID: run.runID })).toMatchObject({ hasStoppedDevice: false })
  }),
)

const commandR = [
  { tag: 6, type: "down", usage: 0xe3 },
  { tag: 6, type: "down", usage: 0x15 },
  { tag: 6, type: "up", usage: 0x15 },
  { tag: 6, type: "up", usage: 0xe3 },
]

it.live("reloads with Command-R", () =>
  Effect.gen(function* () {
    fake.become(ready)
    const hub = yield* startHub({ HUB_SIMULATOR: simulatorID }, Session.ID.create())
    const run = yield* attach(hub, { device })
    expect(yield* hub.next).toEqual({ booted: simulatorID })
    yield* hub.client["preview.act"]({ runID: run.runID, action: { type: "reload" } })
    const inputs = yield* Effect.all(commandR.map(() => hub.next))
    expect(inputs.map((entry) => entry.input)).toEqual(commandR)
  }),
)

it.live("lets go of Command and R when a reload is interrupted", () =>
  Effect.gen(function* () {
    const hub = yield* startHub({ HUB_SIMULATOR: simulatorID }, Session.ID.create())
    const line = DeviceSimulator.open(`http://127.0.0.1:${hub.port}`, simulatorID, {
      adb: Effect.succeed("adb"),
      run: () => Effect.die(new Error("A reload runs no command")),
    }).openInput(() => undefined)
    const reloading = yield* line.reload.pipe(Effect.provide(TestClock.layer()), Effect.forkChild)
    const pressed = yield* Effect.all([hub.next, hub.next])
    yield* Fiber.interrupt(reloading)
    const released = yield* Effect.all([hub.next, hub.next])
    expect([...pressed, ...released].map((entry) => entry.input)).toEqual(commandR)
    line.close()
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
