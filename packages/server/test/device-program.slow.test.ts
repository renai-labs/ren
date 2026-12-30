import { BunHttpServer, BunServices, BunSocket } from "@effect/platform-bun"
import { PublishDevicePrograms, TestBundles } from "@ren/core/testing"
import { Testing } from "@ren/db/testing"
import { DeviceProgramBuild, Relay } from "@ren/executor/testing"
import { HandClient } from "@ren/hand-api/hand-client"
import { HandToken } from "@ren/hand-api/hand-token"
import { RelayServer } from "@ren/relay/server"
import { Brain } from "@ren/schema/brain"
import { Bundle } from "@ren/schema/bundle"
import { Machine } from "@ren/schema/machine"
import { Signature } from "@ren/schema/signature"
import { afterAll, afterEach, expect, test } from "bun:test"
import { ConfigProvider, Effect, Exit, Layer, Schema, Scope, Stream } from "effect"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { DeviceRelayRoutes } from "../src/device-relay-routes.js"
import { Routes } from "../src/routes.js"
import { authRequest, environment, origin, services, sessionCookie } from "./lib/app.js"

const root = join(import.meta.dir, "../../..")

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

const computer = {
  os: process.platform === "darwin" ? "macos" : "linux",
  arch: process.arch === "arm64" ? "arm64" : "x64",
} as const

const program = join(root, "packages/executor/src/device/main.ts")

// oxlint-disable-next-line ren/no-comments -- What the deploy does, with a real program for this computer and a text in place of the three others.
const release = async (run: number, source: string, content?: string) => {
  const out = await mkdtemp(join(tmpdir(), "ren-device-programs-"))
  const entry = join(out, "entry.ts")
  await Bun.write(entry, source)
  const real = await DeviceProgramBuild.build(out, computer, { source: entry })
  if (content) {
    await Bun.write(join(out, Bundle.deviceKeyOf(real)), content)
    Object.assign(real, {
      sha256: new Bun.CryptoHasher("sha256").update(content).digest("hex"),
      sizeBytes: content.length,
    })
  }
  const others = (["macos", "linux"] as const)
    .flatMap((os) => (["arm64", "x64"] as const).map((arch) => ({ os, arch })))
    .filter((each) => each.os !== computer.os || each.arch !== computer.arch)
  const programs = await Promise.all(
    others.map(async (each) => {
      const other = Object.assign(each, {
        version: real.version,
        sha256: new Bun.CryptoHasher("sha256").update("other").digest("hex"),
        sizeBytes: 5,
      })
      const file = join(out, Bundle.deviceKeyOf(other))
      await mkdir(dirname(file), { recursive: true })
      await Bun.write(file, "other")
      return other
    }),
  )
  for (const each of [real, ...programs])
    await Bun.write(join(out, `device-${each.os}-${each.arch}.json`), JSON.stringify(each))
  await Effect.runPromise(
    PublishDevicePrograms.publish(out).pipe(
      Effect.scoped,
      Effect.provide(
        ConfigProvider.layer(ConfigProvider.fromUnknown({ ...bucket.config, GITHUB_RUN_NUMBER: String(run) })),
      ),
    ),
  )
  await until(async () => {
    const named = await (await fetch(`${url}/device-program?os=${computer.os}&arch=${computer.arch}`)).json()
    return named.version === real.version || undefined
  }, `Ren to name version ${real.version}`)
  return real
}

const version = (name: string) =>
  `globalThis.release = ${JSON.stringify(name)}\nawait import(${JSON.stringify(program)})`

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  })

const until = async <A>(read: () => Promise<A | undefined> | A | undefined, what: string): Promise<A> => {
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    const found = await read()
    if (found) return found
    // ast-grep-ignore: no-test-sleep -- polls a real program in another process
    await Bun.sleep(100)
  }
  throw new Error(`Waited two minutes for: ${what}`)
}

const signUp = async (email: string) => {
  const cookie = sessionCookie(
    await fetch(
      authRequest("/sign-up/email", { email, password: "correct horse battery staple", name: "Ada" }, "", url),
    ),
  )
  const me = await (await fetch(`${url}/me`, { headers: { cookie } })).json()
  return { cookie, organizationId: String(me.organization.id) }
}

const connect = (home: string) => {
  const terminal = { screen: "" }
  const child = Bun.spawn(
    [process.execPath, join(root, "packages/cli/src/index.ts"), "device", "connect", "--no-browser"],
    {
      env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, ".config"), REN_URL: url, OF_THE_TERMINAL: "yes" },
      terminal: {
        cols: 200,
        rows: 50,
        data: (_terminal, data) => {
          terminal.screen += Buffer.from(data).toString()
        },
      },
    },
  )
  return {
    child,
    sees: (text: string, after = 0) =>
      until(() => terminal.screen.indexOf(text, after) + 1 || undefined, `${text}\n---\n${terminal.screen}`),
    screen: () => terminal.screen,
    type: (keys: string) => child.terminal?.write(keys),
  }
}

const programs = async (home: string) =>
  (await readdir(join(home, ".ren", "bin"))).filter((name) => name.startsWith("ren-device-"))

const processOf = async (home: string) => {
  const found = Bun.spawnSync(["pgrep", "-f", join(home, ".ren", "bin", "ren-device-")])
  return new TextDecoder().decode(found.stdout).trim().split("\n").filter(Boolean).map(Number)
}

const stops: Array<() => void> = []

afterEach(() => {
  for (const stop of stops.splice(0)) stop()
})

const pair = async (email: string) => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "ren-laptop-")))
  const person = await signUp(email)
  const laptop = connect(home)
  stops.push(() => laptop.child.kill("SIGKILL"))
  await laptop.sees("The code works for 10 minutes")
  const code = /[A-HJ-NP-Z]{4}-[2-9]{4}/u.exec(laptop.screen())?.[0]
  const waiting = await (await post("/device-pairings/find", { code }, { cookie: person.cookie, origin })).json()
  const approved = await post(
    `/device-pairings/${waiting.id}/approve`,
    { isOwnComputer: true, organizationId: person.organizationId, keepsCheckpoints: true, letsAgentsMove: true },
    { cookie: person.cookie, origin },
  )
  expect(approved.status).toBe(200)
  await laptop.sees("Is this right?")
  laptop.type("y\r")
  const connected = await laptop.sees("● Connected")
  const device = async () =>
    (await (await fetch(`${url}/devices`, { headers: { cookie: person.cookie } })).json()).items.at(0)
  const crash = async () => process.kill((await processOf(home)).at(0) ?? 0, "SIGKILL")
  const proven = (version: string) =>
    until(async () => {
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
  await laptop.sees("This device can go to sleep while Ren works")
  const { deviceToken } = await Bun.file(join(home, ".ren", "device.json")).json()
  expect(await device()).toMatchObject({ isOnline: true, executorVersion: first.version })

  const deviceId = String((await device()).id)
  // oxlint-disable-next-line ren/no-comments -- Only the program gets the id of its machine from Ren, so this asks in its name.
  const answer = await post(
    "/device/connect",
    { executorVersion: first.version, ...computer, root: "/", abilities: [], browsers: [] },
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
  await until(async () => (await programs(home)).length === 2, "the download of the update")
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
  await start(`touch ${forever}; exec tail -f ${forever}`)
  await until(alive, "the command")
  laptop.type("\u0003")
  await laptop.child.exited
  expect(alive()).toBe(false)
  expect(await processOf(home)).toEqual([])
  expect(laptop.screen()).not.toContain(deviceToken)

  const later = connect(home)
  await later.sees("● Connected")
  expect(later.screen()).not.toContain("check this code")
  await start(`exec tail -f ${forever}`)
  await until(alive, "the command")
  later.child.kill("SIGKILL")
  await until(async () => !alive() && (await processOf(home)).length === 0, "the end of the program and its command")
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
  await until(async () => (await device()).executorVersion === repaired.version || undefined, "the repaired version")
}, 400_000)
