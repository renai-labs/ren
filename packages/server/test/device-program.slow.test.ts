import { BunHttpServer, BunServices, BunSocket } from "@effect/platform-bun"
import { TestBundles } from "@ren/core/testing"
import { Testing } from "@ren/db/testing"
import { Relay } from "@ren/executor/testing"
import { HandClient } from "@ren/hand-api/hand-client"
import { HandToken } from "@ren/hand-api/hand-token"
import { RelayServer } from "@ren/relay/server"
import { Brain } from "@ren/schema/brain"
import { Bundle } from "@ren/schema/bundle"
import { Machine } from "@ren/schema/machine"
import { Signature } from "@ren/schema/signature"
import { afterAll, afterEach, expect, test } from "bun:test"
import { Effect, Exit, Layer, Schema, Scope, Stream } from "effect"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { mkdtemp, readdir, readFile, realpath, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DeviceRelayRoutes } from "../src/device-relay-routes.js"
import { Routes } from "../src/routes.js"
import { authRequest, environment, origin, services, sessionCookie } from "./lib/app.js"
import { TestLaptop } from "./lib/test-laptop.js"

const key = await Effect.runPromise(Signature.generate("hands"))

const port = (() => {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() })
  const free = probe.port ?? 0
  void probe.stop(true)
  return free
})()

const scope = Scope.makeUnsafe()

afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)), 30_000)

// oxlint-disable-next-line ren/no-comments -- Everything goes through this, so the test can cut the network of the laptop.
const network = await Effect.runPromise(Relay.make(port).pipe(Scope.provide(scope)))

const url = network.url

const bucket = await Effect.runPromise(TestBundles.bucket.pipe(Scope.provide(scope)))

const served = DeviceRelayRoutes.reconnectBeforeStop.pipe(
  Layer.provideMerge(HttpRouter.serve(Routes.layer, { disableListenLog: true, disableLogger: true })),
  Layer.provide(RelayServer.withoutHttpSpans),
  Layer.provide(services),
  Layer.provide(Testing.layer),
  Layer.provide([FetchHttpClient.layer, BunServices.layer]),
  Layer.provide(BunHttpServer.layer({ port, hostname: "127.0.0.1", idleTimeout: 10 })),
  Layer.provide(
    environment(url, {
      DEVICE_RELAY: "server",
      REN_URL: url,
      ENVIRONMENT_KEYS: Schema.encodeSync(Signature.PrivateKeys)([key.privateKey]),
      ...bucket.config,
    }),
  ),
)

const running = await Effect.runPromise(Layer.build(served).pipe(Scope.provide(scope), Effect.as(true)))

// oxlint-disable-next-line ren/no-comments -- Publishes a program and waits until Ren names it.
const release = async (run: number, source: string, content?: string) => {
  const real = await TestLaptop.publish(bucket, { run, source, ...(content && { content }) })
  const query = new URLSearchParams(TestLaptop.computer)
  await TestLaptop.until(async () => {
    const named = await (await fetch(`${url}/device-program?${query}`)).json()
    return named.version === real.version || undefined
  }, `Ren to name version ${real.version}`)
  return real
}

const version = (name: string) =>
  `globalThis.release = ${JSON.stringify(name)}\nawait import(${JSON.stringify(TestLaptop.programSource)})`

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  })

const signUp = async (email: string) => {
  const cookie = sessionCookie(
    await fetch(
      authRequest("/sign-up/email", { email, password: "correct horse battery staple", name: "Ada" }, "", url),
    ),
  )
  const me = await (await fetch(`${url}/me`, { headers: { cookie } })).json()
  return { cookie, organizationId: String(me.organization.id) }
}

const connect = (home: string) => TestLaptop.openTerminal({ url, home, env: { OF_THE_TERMINAL: "yes" } })

const programs = async (home: string) =>
  (await readdir(join(home, ".ren", "bin"))).filter((name) => name.startsWith("ren-device-"))

const stops: Array<() => void> = []

afterEach(() => {
  for (const stop of stops.splice(0)) stop()
})

const pair = async (email: string) => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "ren-laptop-")))
  const person = await signUp(email)
  const laptop = connect(home)
  stops.push(() => laptop.child.kill("SIGKILL"))
  const approved = await TestLaptop.approve({
    url,
    code: await TestLaptop.codeOf(laptop),
    headers: { cookie: person.cookie, origin },
    organizationId: person.organizationId,
  })
  expect(approved.status).toBe(200)
  const connected = await TestLaptop.confirm(laptop)
  const device = async () =>
    (await (await fetch(`${url}/devices`, { headers: { cookie: person.cookie } })).json()).items.at(0)
  const crash = async () => process.kill(TestLaptop.programsOf(home).at(0) ?? 0, "SIGKILL")
  const proven = (version: string) =>
    TestLaptop.until(async () => {
      const file = Bun.file(join(home, ".ren", "device-program.json"))
      return ((await file.exists()) && (await file.json()).current.version === version) || undefined
    }, `version ${version} to prove itself`)
  return { home, laptop, connected, device, crash, proven }
}

test("a person connects a computer, a chat runs a command on it, and the program updates, comes back and never runs a broken version", async () => {
  expect(running).toBe(true)
  await Effect.runPromise(bucket.put(Bundle.manifestKey, JSON.stringify({ kept: { by: "another job" } })))
  const first = await release(1, version("one"))
  const { home, laptop, connected, device, crash, proven } = await pair("ada@program.dev")
  expect(laptop.screen()).not.toContain("This device can go to sleep")
  const { deviceToken } = await Bun.file(join(home, ".ren", "device.json")).json()
  expect(await device()).toMatchObject({ isOnline: true, executorVersion: first.version })

  const deviceId = String((await device()).id)
  // oxlint-disable-next-line ren/no-comments -- Only the program gets the id of its machine from Ren, so this asks in its name.
  const answer = await post(
    "/device/connect",
    { executorVersion: first.version, ...TestLaptop.computer, root: "/", abilities: [], browsers: [] },
    { authorization: `Bearer ${deviceToken}` },
  )
  const machineId = Machine.ID.make(String((await answer.json()).machineId))
  const brain = Brain.ID.create()
  const asBrain = <A, E>(use: (client: HandClient.Client) => Effect.Effect<A, E>) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const client = yield* HandClient.make({
          url: new URL(`${url}/relay/devices/${deviceId}`),
          token: Effect.suspend(() => {
            const now = Math.floor(Date.now() / 1000)
            return Signature.sign(
              key.privateKey,
              HandToken.payload({
                machine: machineId,
                generation: 1,
                brain,
                brainGeneration: 1,
                iat: now,
                exp: now + 60,
              }),
            )
          }),
        })
        return yield* use(client)
      }).pipe(
        Effect.scoped,
        Effect.provide([BunServices.layer, FetchHttpClient.layer, BunSocket.layerWebSocketConstructor]),
      ),
    )
  const spawn = (client: HandClient.Client, text: string) =>
    Effect.andThen(
      client["files.mkdir"]({ path: "sales-report-81f2" }),
      client["process.spawn"]({ command: "sh", arguments: ["-c", text], directory: "sales-report-81f2" }),
    )
  const start = (text: string) => asBrain((client) => spawn(client, text))
  const command = (text: string) =>
    asBrain((client) =>
      Effect.gen(function* () {
        const spawned = yield* spawn(client, text)
        const events = yield* client["process.output"]({ id: spawned.id }).pipe(Stream.runCollect)
        return Buffer.concat(events.flatMap((event) => ("bytes" in event ? [event.bytes] : []))).toString()
      }),
    )
  const chats = join(home, ".ren", "chats")
  const said = await command("pwd; env")
  expect(said).toStartWith(`${join(chats, "sales-report-81f2")}\n`)
  expect(said).toContain("OF_THE_TERMINAL=yes")
  expect(said).not.toMatch(/REN_DEVICE_|NODE_CHANNEL_|EXECUTOR_/u)
  expect(said).not.toContain(deviceToken)
  expect((await stat(join(home, ".ren"))).mode & 0o777).toBe(0o700)
  expect((await stat(chats)).mode & 0o777).toBe(0o700)

  const second = connect(home)
  expect(await second.child.exited).toBe(1)
  expect(second.screen()).toContain("runs already on this computer")

  const next = await release(2, version("two"))
  expect(next.version).not.toBe(first.version)
  expect(JSON.parse((await Effect.runPromise(bucket.text(Bundle.manifestKey))) ?? "{}").kept).toEqual({
    by: "another job",
  })
  const report = join(chats, "report.txt")
  await start(`sleep 8; echo finished > ${report}`)
  await Effect.runPromise(network.cut)
  const lost = await laptop.sees("○ Connection lost", connected)
  const again = await laptop.sees("● Connected", lost)
  await TestLaptop.until(async () => (await programs(home)).length === 2, "the download of the update")
  expect(await readdir(chats)).not.toContain("report.txt")
  const updated = await laptop.sees("Ren updates the program", again)
  expect(await readFile(report, "utf8")).toBe("finished\n")
  const back = await laptop.sees("● Connected", updated)
  expect((await device()).executorVersion).toBe(next.version)
  expect(await command("echo still here")).toBe("still here\n")
  expect(await programs(home)).toContain(`ren-device-${first.version}`)
  await proven(next.version)
  expect(await programs(home)).toEqual([`ren-device-${next.version}`])

  await rm(join(home, ".ren", "bin", `ren-device-${next.version}`))
  await crash()
  const gone = await laptop.sees("gone or changed", back)
  const whole = await laptop.sees("● Connected", gone)
  expect(await programs(home)).toEqual([`ren-device-${next.version}`])

  laptop.type("\u001a")
  await laptop.sees("Ctrl+Z cannot pause this", whole)

  const forever = join(chats, "forever")
  const alive = () => Bun.spawnSync(["pgrep", "-f", forever]).exitCode === 0
  await Bun.write(forever, "")
  await start(`exec tail -f ${forever}`)
  await crash()
  const crashed = await laptop.sees("Starting it again", whole)
  expect(alive()).toBe(false)
  await laptop.sees("● Connected", crashed)

  await start(`exec tail -f ${forever}`)
  await TestLaptop.until(alive, "the command")
  laptop.type("\u0003")
  await laptop.child.exited
  expect(alive()).toBe(false)
  expect(TestLaptop.programsOf(home)).toEqual([])
  expect(laptop.screen()).not.toContain(deviceToken)

  const later = connect(home)
  await later.sees("● Connected")
  expect(later.screen()).not.toContain("check this code")
  await start(`exec tail -f ${forever}`)
  await TestLaptop.until(alive, "the command")
  later.child.kill("SIGKILL")
  await TestLaptop.until(
    async () => !alive() && TestLaptop.programsOf(home).length === 0,
    "the end of the program and its command",
  )
}, 400_000)

test("a version that connects and then crashes, and a file that is no program, give way to the version before", async () => {
  const good = await release(3, version("three"))
  const { home, laptop, connected, device, crash, proven } = await pair("grace@program.dev")
  await proven(good.version)

  await release(4, `setTimeout(() => process.exit(9), 2000)\n${version("four")}`)
  await crash()
  const tried = await laptop.sees("Ren updates the program", connected)
  const online = await laptop.sees("● Connected", tried)
  const refused = await laptop.sees("The new version does not work", online)
  const back = await laptop.sees("● Connected", refused)
  expect((await device()).executorVersion).toBe(good.version)

  await release(5, "// five", "this is no program")
  await crash()
  const unreadable = await laptop.sees("The new version does not work: This computer cannot run it", back)
  await laptop.sees("● Connected", unreadable)
  expect(await programs(home)).toContain(`ren-device-${good.version}`)

  const repaired = await release(6, version("six"))
  await crash()
  await TestLaptop.until(
    async () => (await device()).executorVersion === repaired.version || undefined,
    "the repaired version",
  )
}, 400_000)
