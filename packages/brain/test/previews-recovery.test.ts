import { expect, setDefaultTimeout } from "bun:test"
import { TestApp, TestDeviceHub, TestHand, testEffect } from "@ren/executor/testing"
import { DeviceExecutor } from "@ren/executor/device/device"
import { HandClient } from "@ren/hand-api/hand-client"
import { Machine } from "@ren/schema/machine"
import type { Preview } from "@ren/schema/preview"
import { Session } from "@ren/schema/session"
import { Context, Effect, Layer, Option, Redacted, Schema, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { TestClock } from "effect/testing"
import { mkdtemp, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Brain } from "../src/brain.js"
import { BrainStorage } from "../src/brain-storage.js"
import { Env } from "../src/env.js"
import { HandConnections } from "../src/hand/connections.js"
import { HandError } from "../src/hand/error.js"
import { Previews } from "../src/previews.js"
import { TestToken } from "./lib/token.js"

setDefaultTimeout(60_000)

const it = testEffect(TestClock.layer())

const sessionID = Session.ID.create()

const viewer = { userID: "user_ana" }

const offline = HandError.failed("offline", "Ana’s Mac offline since 2026-12-31T17:38:46.250Z.")

const silent = HandError.failed("noAnswer", "The device does not answer.")

const freePort = async () => {
  const taken = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
  const port = taken.port ?? 0
  await taken.stop(true)
  return port
}

const startApp = (directory: string) =>
  Effect.promise(async () => {
    const port = await freePort()
    const run = async () => {
      const child = Bun.spawn([process.execPath, "-e", TestApp.source], {
        cwd: directory,
        env: { ...process.env, APP_PORT: String(port), APP_NAME: "Shop" },
        stdout: "pipe",
      })
      await child.stdout.getReader().read()
      return child
    }
    const running = { child: await run() }
    const stop = async () => {
      running.child.kill("SIGKILL")
      await running.child.exited
    }
    return {
      port,
      stop: Effect.promise(stop),
      start: Effect.promise(async () => {
        running.child = await run()
      }),
    }
  }).pipe((started) => Effect.acquireRelease(started, (app) => app.stop))

const cloud = { canGetKeys: true, abilities: Machine.cloudAbilities({ canMount: true }) }

// oxlint-disable-next-line ren/no-comments -- What Ren says of each kind of machine when a brain connects to it.
const machines = { laptop: { canGetKeys: false, abilities: DeviceExecutor.abilities }, cloud, own: cloud }

// oxlint-disable-next-line ren/no-comments -- The previews of a brain on a real device whose app really runs. The test decides whether the device can be reached, and what time it is for the brain.
const setup = Effect.fnUntraced(function* (
  options: { readonly machine: keyof typeof machines } = { machine: "laptop" },
) {
  const directory = yield* Effect.promise(async () => realpath(await mkdtemp(join(tmpdir(), "ren-recovery-"))))
  const brainId = Brain.ID.create()
  const machineId = options.machine === "own" ? Machine.ofBrain(brainId) : Machine.ID.create()
  const url = yield* TestHand.url.pipe(
    Effect.provide(yield* Layer.build(TestHand.layer({ machineId, workspace: directory }))),
    TestClock.withLive,
  )
  const access = yield* TestHand.access({ url, machineId, brain: brainId, directory })
  const client = yield* HandClient.make({ url: access.url, token: Effect.succeed(Redacted.value(access.token)) }).pipe(
    Effect.provide(FetchHttpClient.layer),
  )
  const hello = yield* client["executor.hello"]()
  const device: { failure: HandError.Failed | undefined; asked: number } = { failure: undefined, asked: 0 }
  const connections = HandConnections.Service.of({
    connect: (sessionId) =>
      Effect.suspend(() => {
        device.asked += 1
        if (device.failure) return new HandConnections.Unavailable({ sessionId, failure: device.failure })
        return Effect.succeed({
          hello,
          client,
          directory,
          preview: () => {
            throw new Error("No test here opens the app")
          },
          generation: 1,
          egress: false,
          ...machines[options.machine],
          template: undefined,
        })
      }),
    answers: () => Effect.succeed(true),
    release: () => Effect.void,
    drop: () => Effect.void,
    checkpoint: () => Effect.void,
    reset: Effect.void,
    keepAwake: () => Effect.succeed(false),
    lost: HandConnections.makeLost(),
  })
  const stored = new Map<string, string>()
  const startBrain = Layer.build(
    Layer.fresh(Previews.layer).pipe(
      Layer.provide(Layer.succeed(HandConnections.Service, connections)),
      Layer.provide(
        Layer.succeed(BrainStorage.Service, {
          get: async (key) => stored.get(key),
          put: async (key, value) => void stored.set(key, value),
          delete: async (key) => stored.delete(key),
        }),
      ),
      Layer.provide(
        Layer.succeed(Brain.Info, {
          nextAlarm: Effect.succeedNone,
          brainId,
          generation: 1,
          version: "test",
          vars: Schema.decodeUnknownSync(Env.Vars)(TestToken.vars),
        }),
      ),
    ),
  ).pipe(Effect.map((context) => Context.get(context, Previews.Service)))
  const app = yield* startApp(directory)
  const previews = yield* startBrain
  const shown = yield* previews.show(sessionID, { kind: "web", name: "Shop", port: app.port, path: "/" })
  const open = (each: Previews.Interface) =>
    each.open(sessionID, shown.id, {
      viewer,
      path: undefined,
      isTab: false,
      hostOrigin: null,
      brainUrl: new URL("http://localhost:4000"),
    })
  return { previews, app, device, shown, open, startBrain, client }
})

const look = (previews: Previews.Interface) =>
  Effect.map(previews.look(sessionID), ([preview]) => Option.getOrThrow(Option.fromUndefinedOr(preview)))

// oxlint-disable-next-line ren/no-comments -- A page that looks again and again and presses no button.
const sees = Effect.fnUntraced(function* (previews: Previews.Interface, state: Preview.State) {
  for (let seen = yield* look(previews); ; seen = yield* look(previews)) {
    if (seen.state === state) return seen
    yield* TestClock.adjust("2 seconds")
    yield* TestClock.withLive(Effect.sleep("50 millis"))
  }
})

it.effect("a device that comes back shows its app again by itself, with the views that people had", () =>
  Effect.gen(function* () {
    const { previews, device, shown, open } = yield* setup()
    const opened = yield* open(previews)
    device.failure = offline
    expect(
      yield* previews.renew(sessionID, shown.id, { viewer, grantID: opened.grantID, isVisible: true }),
    ).toMatchObject({ state: "offline", detail: null })
    yield* sees(previews, "offline")
    device.failure = undefined
    expect(yield* sees(previews, "live")).toMatchObject({ runID: opened.runID, viewers: 1, detail: null })
  }),
)

it.effect("an app that stopped is looked for once for everybody, and called failed when it does not come back", () =>
  Effect.gen(function* () {
    const { previews, app, device, shown, open } = yield* setup()
    const opened = yield* open(previews)
    yield* app.stop
    const lost = yield* previews.renew(sessionID, shown.id, { viewer, grantID: opened.grantID, isVisible: false })
    expect(lost).toMatchObject({ state: "reconnecting", detail: "The app stopped." })
    const before = device.asked
    yield* Effect.all([look(previews), look(previews), look(previews)], { concurrency: "unbounded" })
    const failed = yield* sees(previews, "failed")
    expect(device.asked - before).toBe(1)
    expect(failed.detail).toContain(String(app.port))
    yield* look(previews)
    expect(device.asked - before).toBe(1)
  }),
)

it.effect("an app that starts again is live again without a button", () =>
  Effect.gen(function* () {
    const { previews, app, shown, open } = yield* setup()
    const opened = yield* open(previews)
    yield* app.stop
    yield* previews.renew(sessionID, shown.id, { viewer, grantID: opened.grantID, isVisible: false })
    yield* look(previews)
    yield* app.start
    const back = yield* sees(previews, "live")
    expect(back.runID).not.toBe(opened.runID)
  }),
)

it.effect("a device that is back without its app says so", () =>
  Effect.gen(function* () {
    const { previews, app, device, shown, open } = yield* setup()
    const opened = yield* open(previews)
    device.failure = offline
    yield* previews.renew(sessionID, shown.id, { viewer, grantID: opened.grantID, isVisible: false })
    yield* app.stop
    device.failure = undefined
    expect(yield* sees(previews, "failed")).toMatchObject({ viewers: 0, runID: null })
  }),
)

it.effect("Ren does not look for ever for a device that never answers, and a new try starts anew", () =>
  Effect.gen(function* () {
    const { previews, device, shown, open } = yield* setup()
    const opened = yield* open(previews)
    device.failure = silent
    yield* previews.renew(sessionID, shown.id, { viewer, grantID: opened.grantID, isVisible: false })
    yield* TestClock.adjust("50 seconds")
    yield* look(previews)
    expect((yield* look(previews)).state).toBe("reconnecting")
    expect((yield* sees(previews, "failed")).detail).toBe(silent.what)
    expect((yield* previews.check(sessionID, shown.id)).state).toBe("reconnecting")
    device.failure = undefined
    yield* sees(previews, "live")
  }),
)

it.effect("a stop ends the search for a lost app", () =>
  Effect.gen(function* () {
    const { previews, app, device, shown, open } = yield* setup()
    const opened = yield* open(previews)
    yield* app.stop
    yield* previews.renew(sessionID, shown.id, { viewer, grantID: opened.grantID, isVisible: false })
    yield* look(previews)
    expect(yield* previews.stop(sessionID, shown.id, viewer)).toMatchObject({ state: "stopped" })
    yield* app.start
    yield* previews.check(sessionID, shown.id)
    const before = device.asked
    yield* TestClock.adjust("1 minute")
    expect(yield* look(previews)).toMatchObject({ state: "stopped" })
    expect(device.asked).toBe(before)
  }),
)

it.effect(
  "a look at an old chat does not start its paused machine, but one that a person still watches comes back",
  () =>
    Effect.gen(function* () {
      const { previews, device, shown, open, startBrain } = yield* setup({ machine: "cloud" })
      const nobody = yield* startBrain
      const before = device.asked
      expect(yield* look(nobody)).toMatchObject({ state: "sleeping" })
      yield* TestClock.adjust("1 minute")
      expect(yield* look(nobody)).toMatchObject({ state: "sleeping" })
      expect(device.asked).toBe(before)
      expect(yield* nobody.check(sessionID, shown.id)).toMatchObject({ state: "live" })
      yield* open(previews)
      const watched = yield* startBrain
      expect((yield* look(watched)).state).toBe("reconnecting")
      yield* sees(watched, "live")
    }),
)

for (const machine of ["laptop", "own"] as const)
  it.effect(`a look at an old chat finds the app on a machine that Ren does not pause: ${machine}`, () =>
    Effect.gen(function* () {
      const { shown, startBrain } = yield* setup({ machine })
      const nobody = yield* startBrain
      expect(yield* look(nobody)).toMatchObject({ state: "reconnecting", viewers: 0 })
      expect(yield* sees(nobody, "live")).toMatchObject({ runID: shown.runID })
    }),
  )

it.effect("an agreement that the chat did not need does not count for a device that a person starts later", () =>
  Effect.gen(function* () {
    const { previews, client } = yield* setup()
    const [consolePort, port] = yield* Effect.promise(() => Promise.all([freePort(), freePort()]))
    const listen = `Bun.listen({ hostname: "127.0.0.1", port: ${consolePort}, socket: { data() {} } }); console.log("on")`
    const start = Effect.fnUntraced(function* (input: {
      readonly command: string
      readonly arguments: ReadonlyArray<string>
      readonly variables?: Readonly<Record<string, string>>
    }) {
      const { id } = yield* client["process.spawn"]({ ...input, sessionID })
      yield* Effect.addFinalizer(() => client["process.kill"]({ id, signal: "SIGKILL" }).pipe(Effect.ignore))
      yield* client["process.output"]({ id }).pipe(
        Stream.takeUntil((event) => event.type === "stdout"),
        Stream.runDrain,
      )
      return id
    })
    const emulator = yield* start({ command: process.execPath, arguments: ["-e", listen] })
    const serial = `emulator-${consolePort}`
    yield* start({
      command: "sh",
      arguments: TestDeviceHub.command,
      variables: {
        HUB_SOURCE: TestDeviceHub.source,
        HUB_CONSOLE_PORT: String(consolePort),
        HUB_SERIAL: serial,
        HUB_PORT: String(port),
      },
    })
    const phone = yield* previews.show(sessionID, {
      kind: "android",
      name: "Phone",
      port,
      path: "/",
      device: { platform: "android", id: serial },
      mayUseRunningDevice: true,
    })
    expect(phone.state).toBe("live")
    yield* client["process.kill"]({ id: emulator, signal: "SIGKILL" })
    yield* client["process.output"]({ id: emulator }).pipe(Stream.runDrain)
    yield* Effect.acquireRelease(
      Effect.sync(() => Bun.listen({ hostname: "127.0.0.1", port: consolePort, socket: { data: () => undefined } })),
      (theirs) => Effect.sync(() => theirs.stop(true)),
    )
    const asked = yield* previews.check(sessionID, phone.id)
    expect(asked).toMatchObject({ state: "failed", viewers: 0 })
    expect(asked.detail).toContain("only if a person in this chat agrees")
  }),
)
