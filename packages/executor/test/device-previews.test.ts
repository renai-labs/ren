import { Preview } from "@ren/schema/preview"
import { PreviewDevice } from "@ren/schema/preview-device"
import { Session } from "@ren/schema/session"
import { expect } from "bun:test"
import { Effect, Queue, Stream } from "effect"
import { TestClock } from "effect/testing"
import { DeviceControl } from "../src/device-control.js"
import type { DeviceHub } from "../src/device-hub.js"
import { DeviceViews } from "../src/device-views.js"
import { TestApp } from "./lib/app.js"
import { TestDeviceHub } from "./lib/device-hub.js"
import { testEffect } from "./lib/effect.js"
import { TestServer } from "./lib/server.js"
import { ShownDevice } from "./lib/shown-device.js"

const { attach, freePort, hand, people, shown, startEmulatorHub, touch, touched, watch } = ShownDevice

const it = testEffect(TestServer.layer)

it.live("shows one emulator to two people, and only the first of two taps reaches it", () =>
  Effect.gen(function* () {
    const view = yield* shown()
    expect(view.model).toBe("Pixel 9, Android 16.0")
    const alex = yield* watch(view, view.alex.id)
    const sam = yield* watch(view, view.sam.id)
    for (const viewer of [alex, sam])
      expect(yield* viewer.nextFrame).toMatchObject({ kind: "key", bytes: new Uint8Array(TestDeviceHub.picture) })
    expect(yield* alex.nextControl).toMatchObject({ turn: 0, holder: null })
    expect(yield* sam.nextControl).toMatchObject({ turn: 0, holder: null })
    yield* alex.input(0, touch("down", 0.1), touch("up", 0.1))
    yield* sam.input(0, touch("down", 0.9), touch("up", 0.9))
    expect(yield* view.next).toMatchObject(touched("down", 0.1))
    expect(yield* view.next).toMatchObject(touched("up", 0.1))
    expect(yield* alex.nextControl).toMatchObject({ turn: 1, holder: { kind: "you" } })
    expect(yield* sam.nextControl).toMatchObject({ turn: 1, holder: { kind: "person", name: "Alex" } })
    yield* alex.input(1, touch("down", 0.2))
    expect(yield* view.next).toMatchObject(touched("down", 0.2))
  }),
)

it.live("lets two people who tap at the same moment act once", () =>
  Effect.gen(function* () {
    const view = yield* shown()
    const alex = yield* watch(view, view.alex.id)
    const sam = yield* watch(view, view.sam.id)
    yield* Effect.all([alex.nextControl, sam.nextControl])
    yield* Effect.all(
      [alex.input(0, touch("down", 0.1), touch("up", 0.1)), sam.input(0, touch("down", 0.9), touch("up", 0.9))],
      { concurrency: "unbounded" },
    )
    const holders = [(yield* alex.nextControl).holder?.kind, (yield* sam.nextControl).holder?.kind]
    expect(new Set(holders)).toEqual(new Set(["person", "you"]))
    const x = holders[0] === "you" ? 0.1 : 0.9
    expect(yield* view.next).toMatchObject(touched("down", x))
    expect(yield* view.next).toMatchObject(touched("up", x))
    yield* view.client["preview.lease"]({ runID: view.runID, grants: [] })
    expect(yield* view.next).toEqual({ inputClosed: true })
  }),
)

it.live("gives control from one person to another who asks, and lets go of what the first one held", () =>
  Effect.gen(function* () {
    const view = yield* shown()
    const alex = yield* watch(view, view.alex.id)
    const sam = yield* watch(view, view.sam.id)
    yield* Effect.all([alex.nextControl, sam.nextControl])
    yield* alex.input(0, touch("down", 0.1), { type: "key", phase: "down", code: "Enter", key: "Enter" })
    yield* Effect.all([view.next, view.next, alex.nextControl, sam.nextControl])
    yield* sam.send({ type: "take" })
    expect(yield* sam.nextControl).toMatchObject({ holder: { kind: "person" }, isRequested: true })
    const asked = yield* alex.nextControl
    expect(asked.requests).toMatchObject([{ name: "Sam" }])
    yield* alex.send({ type: "give", to: asked.requests[0]?.id ?? PreviewDevice.PartyID.create() })
    expect(yield* view.next).toMatchObject(touched("up", 0.1))
    expect(yield* view.next).toEqual({ inputClosed: true })
    expect(yield* sam.nextControl).toMatchObject({ turn: 2, holder: { kind: "you" } })
    yield* alex.input(1, touch("down", 0.3))
    yield* sam.input(1, touch("down", 0.4))
    yield* sam.input(2, touch("down", 0.5))
    expect(yield* view.next).toMatchObject(touched("down", 0.5))
  }),
)

it.live("lets a person take over from the agent, and tells the agent who controls the device", () =>
  Effect.gen(function* () {
    const view = yield* shown()
    const alex = yield* watch(view, view.alex.id)
    yield* alex.nextControl
    yield* view.client["preview.act"]({ runID: view.runID, action: { type: "tap", at: { x: 0.2, y: 0.5 } } })
    expect(yield* view.next).toMatchObject(touched("down", 0.2))
    expect(yield* view.next).toMatchObject(touched("up", 0.2))
    expect(yield* alex.nextControl).toMatchObject({ turn: 1, holder: { kind: "agent" } })
    yield* alex.input(1, touch("down", 0.9))
    yield* alex.send({ type: "take" })
    expect(yield* view.next).toEqual({ inputClosed: true })
    expect(yield* alex.nextControl).toMatchObject({ turn: 2, holder: { kind: "you" } })
    const refused = yield* Effect.flip(
      view.client["preview.act"]({ runID: view.runID, action: { type: "tap", at: { x: 0.2, y: 0.5 } } }),
    )
    expect(refused.message).toContain("Alex controls the device now")
    expect((yield* alex.nextControl).requests).toMatchObject([{ name: null }])
    yield* alex.send({ type: "release" })
    expect(yield* alex.nextControl).toMatchObject({ holder: { kind: "agent" } })
  }),
)

it.live("keeps the agent off the screen while a person picks an element on it", () =>
  Effect.gen(function* () {
    const view = yield* shown()
    const alex = yield* watch(view, view.alex.id)
    yield* alex.nextControl
    yield* alex.send({ type: "inspect", isOn: true }, { type: "read", id: 7 })
    const tree = yield* alex.next.pipe(Effect.repeat({ until: (message) => message.type === "tree" }))
    expect(tree).toMatchObject({
      id: 7,
      tree: {
        screen: "com.shop",
        elements: [
          { role: "group" },
          { role: "text", label: "Cart", stableId: "com.shop:id/title", frame: { x: 0.1, y: 0.05 } },
          { role: "textbox", label: "Password" },
        ],
      },
    })
    expect(JSON.stringify(tree)).not.toContain("hunter2")
    const tap = view.client["preview.act"]({ runID: view.runID, action: { type: "tap", at: { x: 0.2, y: 0.5 } } })
    expect((yield* Effect.flip(tap)).message).toContain("picks an element")
    yield* alex.send({ type: "inspect", isOn: false })
    yield* tap
    expect(yield* view.next).toMatchObject(touched("down", 0.2))
  }),
)

it.live("releases control and what is held when the person who controls the device leaves", () =>
  Effect.gen(function* () {
    const view = yield* shown()
    const alex = yield* watch(view, view.alex.id)
    const sam = yield* watch(view, view.sam.id)
    yield* Effect.all([alex.nextControl, sam.nextControl])
    yield* alex.input(0, touch("down", 0.1))
    yield* Effect.all([view.next, sam.nextControl])
    yield* alex.leave
    expect(yield* view.next).toMatchObject(touched("up", 0.1))
    expect(yield* view.next).toEqual({ inputClosed: true })
    expect(yield* sam.nextControl).toMatchObject({ turn: 2, holder: null })
    const again = yield* watch(view, view.alex.id)
    expect(yield* again.nextControl).toMatchObject({ turn: 2, holder: null })
    yield* again.input(0, touch("up", 0.1), touch("down", 0.1))
    yield* sam.input(2, touch("down", 0.6))
    expect(yield* view.next).toMatchObject(touched("down", 0.6))
  }),
)

it.live("ends the stream of a view that loses its access, and leaves the other one alone", () =>
  Effect.gen(function* () {
    const view = yield* shown()
    const alex = yield* watch(view, view.alex.id)
    const sam = yield* watch(view, view.sam.id)
    yield* Effect.all([alex.nextFrame, sam.nextFrame, alex.nextControl])
    yield* alex.input(0, touch("down", 0.1))
    yield* view.next
    yield* view.client["preview.lease"]({ runID: view.runID, grants: [view.sam] })
    expect(yield* alex.ended).toMatchObject({ type: "failed", reason: "grantEnded" })
    expect(yield* view.next).toMatchObject(touched("up", 0.1))
    yield* Effect.promise(() =>
      fetch(`http://127.0.0.1:${view.port}/test/frames`, {
        method: "POST",
        body: JSON.stringify({ count: 1, byteLength: 4 }),
      }),
    )
    expect(yield* sam.nextFrame).toMatchObject({ kind: "delta" })
  }),
)

it.live("reaches only the approved device, and no page or other address of its Hub", () =>
  Effect.gen(function* () {
    const view = yield* shown()
    const to = { runID: view.runID, grantID: view.alex.id }
    for (const path of ["/", "/api/devices", "/vendor/serve-emu/api?device=emulator-5554", PreviewDevice.path])
      expect(yield* TestApp.request(view.hand, { ...to, path })).toMatchObject({ status: 0, failure: "noAnswer" })
    for (const path of ["/vendor/serve-emu/ws?device=emulator-5554", "/device?device=emulator-5554"])
      expect(yield* (yield* watch(view, view.alex.id, path)).ended).toMatchObject({ reason: "noAnswer" })
    const other = yield* startEmulatorHub()
    const theirs = yield* attach(other, { device: other.device })
    expect(yield* (yield* watch({ ...view, runID: theirs.runID }, view.alex.id)).ended).toMatchObject({
      reason: "grantEnded",
    })
    expect(yield* view.logged).toEqual([])
    expect(yield* Effect.flip(attach(view, {}))).toMatchObject({ reason: "notOwned" })
  }),
)

it.live("lets a slow view skip pictures without holding up another view", () =>
  Effect.gen(function* () {
    const view = yield* shown()
    const alex = yield* watch(view, view.alex.id)
    const sam = yield* watch(view, view.sam.id)
    yield* Effect.all([alex.nextFrame, sam.nextFrame])
    const byteLength = 512 * 1024
    let seen = 0
    for (const _ of Array.from({ length: 8 })) {
      yield* Effect.promise(() =>
        fetch(`http://127.0.0.1:${view.port}/test/frames`, {
          method: "POST",
          body: JSON.stringify({ count: 1, byteLength }),
        }),
      )
      expect(yield* alex.nextFrame).toMatchObject({ kind: "delta" })
      seen += byteLength
      yield* alex.send({ type: "seen", byteCount: seen })
    }
    const kept = yield* Effect.all(Array.from({ length: 4 }, () => sam.nextFrame))
    expect(kept.map((frame) => frame.kind)).toEqual(["delta", "delta", "delta", "delta"])
    yield* sam.send({ type: "seen", byteCount: 4 * byteLength })
    expect(yield* sam.nextFrame).toMatchObject({ kind: "key" })
  }),
)

it.live("tells a view that the picture is gone, and shows it again when the Hub is back", () =>
  Effect.gen(function* () {
    const view = yield* shown()
    const alex = yield* watch(view, view.alex.id)
    yield* alex.nextFrame
    yield* Effect.promise(() => fetch(`http://127.0.0.1:${view.port}/test/drop`, { method: "POST", body: "{}" }))
    yield* alex.next.pipe(Effect.repeat({ until: (message) => message.type === "connection" && !message.isConnected }))
    expect(yield* alex.nextFrame).toMatchObject({ kind: "key" })
    expect(yield* alex.next).toEqual({ type: "connection", isConnected: true })
  }),
)

it.live("shows a device that the chat did not start only with consent, and never turns it off", () =>
  Effect.gen(function* () {
    const theirs = Bun.listen({ hostname: "127.0.0.1", port: yield* freePort, socket: { data: () => undefined } })
    yield* Effect.addFinalizer(() => Effect.sync(() => theirs.stop(true)))
    const hub = yield* startEmulatorHub({ serial: `emulator-${theirs.port}` })
    expect(yield* Effect.flip(attach(hub, { device: hub.device }))).toMatchObject({ reason: "notOwned" })
    const run = yield* attach(hub, { device: hub.device, mayUseRunningDevice: true })
    const rival = yield* startEmulatorHub({ serial: hub.device.id })
    expect((yield* Effect.flip(attach(rival, { device: hub.device, mayUseRunningDevice: true }))).message).toContain(
      "Another chat shows this emulator",
    )
    expect(yield* hub.client["preview.stop"]({ runID: run.runID })).toEqual({
      hasStoppedApp: true,
      hasStoppedDevice: false,
    })
    expect(yield* hub.logged).toEqual([])
  }),
)

// oxlint-disable-next-line ren/no-comments -- An emulator that the chat started and that people watch. `takeOver` ends it and starts one of somebody else with the same serial number.
const startedByChat = Effect.fnUntraced(function* () {
  const consolePort = yield* freePort
  const sessionID = Session.ID.create()
  const client = yield* TestServer.client()
  const listen = `Bun.listen({ hostname: "127.0.0.1", port: ${consolePort}, socket: { data() {} } }); console.log("on")`
  const emulator = yield* client["process.spawn"]({ command: process.execPath, arguments: ["-e", listen], sessionID })
  yield* client["process.output"]({ id: emulator.id }).pipe(
    Stream.takeUntil((event) => event.type === "stdout"),
    Stream.runDrain,
  )
  const hub = yield* startEmulatorHub({ sessionID, serial: `emulator-${consolePort}` })
  const run = yield* attach(hub, { device: hub.device })
  const [grant] = people.map((person) => ({ id: Preview.GrantID.create(), forMs: 60_000, person }))
  if (!grant) return yield* Effect.die(new Error("Somebody looks"))
  yield* client["preview.lease"]({ runID: run.runID, grants: [grant] })
  const viewer = yield* watch({ hand: yield* hand, runID: run.runID }, grant.id)
  yield* viewer.nextFrame
  const takeOver = Effect.gen(function* () {
    yield* client["process.kill"]({ id: emulator.id, signal: "SIGKILL" })
    yield* client["process.output"]({ id: emulator.id }).pipe(Stream.runDrain)
    yield* Effect.acquireRelease(
      Effect.sync(() => Bun.listen({ hostname: "127.0.0.1", port: consolePort, socket: { data: () => undefined } })),
      (theirs) => Effect.sync(() => theirs.stop(true)),
    )
  })
  return { ...hub, run, grant, viewer, takeOver }
})

it.live("ends every view of an emulator that somebody else started in the place of the chat’s, and asks again", () =>
  Effect.gen(function* () {
    const hub = yield* startedByChat()
    expect(hub.run.isOwnDevice).toBe(true)
    yield* hub.takeOver
    expect((yield* hub.viewer.ended.pipe(Effect.timeout("8 seconds"))).type).toBe("failed")
    yield* hub.viewer.input(0, touch("down", 0.3), touch("up", 0.3))
    const lease = hub.client["preview.lease"]({ runID: hub.run.runID, grants: [hub.grant] })
    expect(yield* Effect.flip(lease)).toMatchObject({ _tag: "PreviewRunGoneError" })
    expect(yield* Effect.flip(attach(hub, { device: hub.device }))).toMatchObject({ reason: "notOwned" })
    const agreed = yield* attach(hub, { device: hub.device, mayUseRunningDevice: true })
    expect(agreed).toMatchObject({ isOwnDevice: false })
    expect(agreed.runID).not.toBe(hub.run.runID)
    expect(yield* hub.client["preview.stop"]({ runID: agreed.runID })).toMatchObject({ hasStoppedDevice: false })
    expect(yield* hub.logged).toEqual([])
  }),
)

it.live("never acts on or turns off an emulator that somebody else started a moment ago", () =>
  Effect.gen(function* () {
    const stopped = yield* startedByChat()
    yield* stopped.takeOver
    expect(yield* stopped.client["preview.stop"]({ runID: stopped.run.runID })).toMatchObject({
      hasStoppedDevice: false,
    })
    expect(yield* stopped.logged).toEqual([])
    const driven = yield* startedByChat()
    yield* driven.takeOver
    const act = driven.client["preview.act"]({
      runID: driven.run.runID,
      action: { type: "tap", at: { x: 0.2, y: 0.5 } },
    })
    expect(yield* Effect.flip(act)).toMatchObject({ _tag: "PreviewRunGoneError" })
    expect(yield* driven.logged).toEqual([])
  }),
)

it.live(
  "keeps showing and turning off the emulator that the chat started",
  () =>
    Effect.gen(function* () {
      const hub = yield* startedByChat()
      yield* Effect.sleep("5 seconds")
      yield* hub.viewer.input(0, touch("down", 0.3))
      expect(yield* hub.next).toMatchObject(touched("down", 0.3))
      expect((yield* attach(hub, { device: hub.device })).runID).toBe(hub.run.runID)
      expect(yield* hub.client["preview.stop"]({ runID: hub.run.runID })).toMatchObject({ hasStoppedDevice: true })
    }),
  20_000,
)

const viewsOf = (sent: Queue.Queue<DeviceHub.Gesture | "closed">) =>
  DeviceViews.make({
    video: Stream.never,
    turned: Effect.succeed(null),
    tree: Effect.never,
    canType: () => true,
    openInput: () => ({
      send: (gesture) => void Queue.offerUnsafe(sent, gesture),
      reload: Effect.void,
      rotate: Effect.void,
      close: () => void Queue.offerUnsafe(sent, "closed"),
    }),
    start: Effect.void,
    restart: Effect.void,
    offered: Effect.succeed({ offers: [], appearance: null }),
    restartApp: () => Effect.void,
    setAppearance: () => Effect.void,
    openLink: () => Effect.void,
    shake: Effect.void,
    shutDown: Effect.void,
  })

it.effect("releases control after a minute without input, and lets go of what was held", () =>
  Effect.gen(function* () {
    const sent = yield* Queue.unbounded<DeviceHub.Gesture | "closed">()
    const views = yield* viewsOf(sent)
    const view = views.connect(PreviewDevice.PartyID.create(), people[0])
    const controls = yield* Queue.unbounded<string>()
    yield* view.frames.pipe(
      Stream.runForEach((frame) => Queue.offer(controls, new TextDecoder().decode(frame))),
      Effect.forkScoped,
    )
    yield* Queue.take(controls)
    yield* view.receive(JSON.stringify({ type: "input", turn: 0, input: touch("down", 0.1) }))
    expect(yield* Queue.take(sent)).toEqual(touch("down", 0.1))
    yield* TestClock.adjust(DeviceControl.personKeepsMs - 1000)
    expect(yield* Queue.size(sent)).toBe(0)
    yield* TestClock.adjust(2000)
    expect(yield* Queue.take(sent)).toEqual(touch("up", 0.1))
    expect(yield* Queue.take(sent)).toBe("closed")
    yield* view.receive(JSON.stringify({ type: "input", turn: 1, input: touch("down", 0.2) }))
    expect(yield* Queue.size(sent)).toBe(0)
  }),
)

it.effect("lets the agent go on when a person forgets that they pick an element", () =>
  Effect.gen(function* () {
    const sent = yield* Queue.unbounded<DeviceHub.Gesture | "closed">()
    const views = yield* viewsOf(sent)
    const view = views.connect(PreviewDevice.PartyID.create(), people[0])
    const frames = yield* Queue.unbounded<Uint8Array>()
    yield* view.frames.pipe(
      Stream.runForEach((frame) => Queue.offer(frames, frame)),
      Effect.forkScoped,
    )
    yield* Queue.take(frames)
    yield* view.receive(JSON.stringify({ type: "inspect", isOn: true }))
    const press = views.act({ type: "button", button: "home" })
    expect(yield* Effect.flip(press)).toMatchObject({ message: expect.stringContaining("picks an element") })
    yield* TestClock.adjust(DeviceControl.inspectionLastsMs + 1000)
    yield* press
    expect(yield* Queue.take(sent)).toEqual({ type: "button", button: "home" })
  }),
)
