import { PreviewDevice } from "@ren/schema/preview-device"
import { Session } from "@ren/schema/session"
import { expect, test } from "bun:test"
import { Effect, Fiber, Schema } from "effect"
import { TestClock } from "effect/testing"
import { DeviceEmulator } from "../src/device-emulator.js"
import { PreviewPlatforms } from "../src/preview-platforms.js"
import { TestApp } from "./lib/app.js"
import { testEffect } from "./lib/effect.js"
import { RunningApp } from "./lib/running-app.js"
import { TestServer } from "./lib/server.js"
import { ShownDevice } from "./lib/shown-device.js"
import { TestComputer } from "./lib/test-computer.js"

const { attach, shown, watch } = ShownDevice

const { having, mac, without } = TestComputer

const adb = (serial: string, command: string) => `${TestComputer.macSdk}/platform-tools/adb -s ${serial} ${command}`

const view = (serial: string, url: string) => adb(serial, `shell am start -a android.intent.action.VIEW -d '${url}'`)

const link = "shop://cart?a=1&b=$(id)"

const ready = (serial: string) =>
  having(mac, {
    commands: {
      [adb(serial, "get-state")]: "device\n",
      [adb(serial, "emu sensor get acceleration")]: "acceleration = 0:9.77:0.81\nOK\n",
      [adb(serial, "emu sensor set acceleration 25:0:0")]: "OK\n",
      [adb(serial, "emu sensor set acceleration -25:0:0")]: "OK\n",
      [adb(serial, "emu sensor set acceleration 0:9.77:0.81")]: "OK\n",
      [view(serial, link)]: "Starting: Intent { act=android.intent.action.VIEW }\n",
      [view(serial, "other://cart")]: {
        exitCode: 0,
        stderr: "Error: Activity not started, unable to resolve Intent { act=android.intent.action.VIEW }\n",
      },
    },
  })

const fake = TestComputer.make(mac)

const it = testEffect(TestServer.on(fake.computer))

it.live("offers what the emulator and its tools can do, and does it for the person who controls it", () =>
  Effect.gen(function* () {
    const device = yield* shown({ app: "com.shop" })
    fake.become(ready(device.device.id))
    const alex = yield* watch(device, device.alex.id)
    expect(yield* alex.nextOffers).toEqual({ type: "offers", offers: ["restartApp"], appearance: null })
    expect(yield* alex.nextOffers).toEqual({
      type: "offers",
      offers: ["restartApp", "appearance", "openLink", "shake"],
      appearance: "light",
    })
    yield* alex.input(0, { type: "appearance", appearance: "dark" })
    expect(yield* device.next).toEqual({ night: "yes" })
    expect(yield* alex.nextOffers).toMatchObject({ appearance: "dark" })
    yield* alex.input(1, { type: "restartApp" })
    expect(yield* device.next).toEqual({ forceStopped: "com.shop" })
    expect(yield* device.next).toEqual({ launched: "com.shop" })
    const act = (action: PreviewDevice.Action) => device.client["preview.act"]({ runID: device.runID, action })
    expect((yield* Effect.flip(act({ type: "restartApp" }))).message).toContain("Alex controls the device now")
    yield* alex.send({ type: "release" })
    yield* act({ type: "openLink", url: link })
    expect(fake.ran).toContain(view(device.device.id, link))
    expect((yield* Effect.flip(act({ type: "openLink", url: "other://cart" }))).message).toBe(
      "No app on this device opens this address.",
    )
    yield* act({ type: "shake" })
    const shakes = fake.ran.filter((line) => line.includes("sensor set acceleration"))
    expect(shakes.length).toBeGreaterThan(8)
    expect(shakes.at(-1)).toBe(adb(device.device.id, "emu sensor set acceleration 0:9.77:0.81"))
  }),
)

it.live("does not offer what the emulator does not answer to, or to restart an app that nobody named", () =>
  Effect.gen(function* () {
    const device = yield* shown()
    fake.become(mac)
    const alex = yield* watch(device, device.alex.id)
    expect((yield* alex.nextOffers).offers).toEqual([])
    expect((yield* alex.nextOffers).offers).toEqual(["appearance"])
    const restart = device.client["preview.act"]({ runID: device.runID, action: { type: "restartApp" } })
    expect((yield* Effect.flip(restart)).message).toContain("does not know which app")
    yield* attach(device, { device: { ...device.device, app: "com.gone" } })
    expect((yield* alex.nextOffers).offers).toEqual(["restartApp", "appearance"])
    expect((yield* Effect.flip(restart)).message).toBe("com.gone did not start again. Check that it is installed.")
  }),
)

test("an address reaches the emulator as one word, whatever a shell would make of it", async () => {
  const words: Array<string> = []
  const emulator = DeviceEmulator.open("http://127.0.0.1:1", "emulator-5554", {
    adb: Effect.succeed("adb"),
    run: (...command) =>
      Effect.promise(async () => {
        const line = command.slice(command.indexOf("shell") + 1).join(" ")
        const child = Bun.spawn(["sh", "-c", `am() { printf '%s\\n' "$@"; }; ${line}`], { stdout: "pipe" })
        words.push(...(await new Response(child.stdout).text()).trimEnd().split("\n"))
        return { exitCode: await child.exited, stdout: "", stderr: "" }
      }),
  })
  const url = "shop://cart?a='$(id)'&b=`id`;id|id>x\\"
  await Effect.runPromise(emulator.openLink(url))
  expect(words).toEqual(["start", "-a", "android.intent.action.VIEW", "-d", url])
})

test("only a whole address without spaces is a link, and none that reads files or runs code", () => {
  const isLink = Schema.is(PreviewDevice.Link)
  for (const url of ["https://example.com/a?b=1#c", "http://localhost:8081", "shop://cart/1", "exp+shop://expo?url=a"])
    expect(isLink(url)).toBe(true)
  for (const url of [
    "",
    "example.com",
    "-a shop://cart",
    "shop://cart 1",
    "shop://cart\nid",
    "javascript:alert(1)",
    "file:///notes.txt",
    "content://settings",
    "intent://cart#Intent;scheme=shop;end",
  ])
    expect(isLink(url)).toBe(false)
})

it.live("a launch says what the computer lacks in the words of the check, and looks anew each time", () =>
  Effect.gen(function* () {
    const client = yield* TestServer.client()
    const launch = attach(
      { client, sessionID: Session.ID.create(), port: yield* ShownDevice.freePort },
      { device: { platform: "android", id: "emulator-5554" } },
    )
    const lacks = (part: string) => fake.become(without(mac, part))
    lacks("system-images")
    const refused = yield* Effect.flip(launch)
    const found = yield* client["preview.platforms"]({ checkAgain: false, waitMs: 1000 })
    const readiness = found.find((each) => each.platform === "android")
    expect(readiness).toMatchObject({ state: "setupRequired", detail: "Android system image is missing." })
    expect(refused).toMatchObject({ reason: "unsupported", message: readiness?.detail, readiness })
    lacks("platform-tools")
    expect(yield* Effect.flip(launch)).toMatchObject({ message: "Android Platform Tools is missing." })
    fake.become(mac)
    expect(yield* Effect.flip(launch)).toMatchObject({ reason: "notRunning" })
  }),
)

it.effect("only the launch waits for the check of its platform", () =>
  Effect.gen(function* () {
    fake.become(having(mac, { commands: { [TestComputer.commandOf.android]: TestComputer.hangs } }))
    const client = yield* TestServer.client()
    const target = { client, sessionID: Session.ID.create(), port: yield* ShownDevice.freePort }
    const launch = yield* attach(target, { device: { platform: "android", id: "emulator-5554" } }).pipe(
      Effect.flip,
      Effect.forkScoped,
    )
    const app = yield* RunningApp.opened()
    expect(yield* TestApp.request(app.hand, { ...app.to, path: "/" })).toMatchObject({ status: 200, isWhole: true })
    expect(launch.pollUnsafe()).toBeUndefined()
    yield* TestClock.adjust(PreviewPlatforms.checkWithin)
    expect(yield* Fiber.join(launch)).toMatchObject({ reason: "notRunning" })
  }),
)
