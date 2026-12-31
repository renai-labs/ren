import type { PreviewPlatform } from "@ren/schema/preview-platform"
import { Session } from "@ren/schema/session"
import { expect, test } from "bun:test"
import { Duration, Effect, Stream } from "effect"
import { TestClock } from "effect/testing"
import { join } from "node:path"
import { Computer } from "../src/computer.js"
import { PreviewPlatforms } from "../src/preview-platforms.js"
import { TestApp } from "./lib/app.js"
import { RunningApp } from "./lib/running-app.js"
import { TestServer } from "./lib/server.js"
import { TestComputer } from "./lib/test-computer.js"

type Setup = Parameters<typeof TestComputer.make>[0]

const { linux, mac, having, without } = TestComputer

const platformsOf = (setup: Setup, variables: Readonly<Record<string, string>> = {}) =>
  Effect.gen(function* () {
    const fake = TestComputer.make(setup)
    const platforms = yield* PreviewPlatforms.make({ home: TestComputer.home, variables: () => variables }).pipe(
      Effect.provideService(Computer.Service, fake.computer),
    )
    const ask = (input: { readonly checkAgain?: boolean; readonly waitMs?: number } = {}) =>
      Effect.map(
        platforms.report({ checkAgain: false, waitMs: 1000, ...input }),
        (found) => new Map(found.map((readiness) => [readiness.platform, readiness])),
      )
    return { ...fake, platforms, ask }
  })

const checked = (setup: Setup, platform: PreviewPlatform.Name, variables?: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const { ask, ran } = yield* platformsOf(setup, variables)
    const readiness = (yield* ask()).get(platform)
    return {
      ran,
      state: readiness?.state,
      detail: readiness?.detail,
      missing: readiness?.missing.map((each) => each.name),
    }
  }).pipe(Effect.scoped, Effect.runPromise)

const answers: ReadonlyArray<
  readonly [
    name: string,
    platform: PreviewPlatform.Name,
    setup: Setup,
    state: PreviewPlatform.State,
    detail: string | null,
  ]
> = [
  ["Linux with everything", "android", linux, "ready", null],
  ["a Mac with everything", "android", mac, "ready", null],
  ["a Mac with everything", "ios", mac, "ready", null],
  ["Linux", "web", linux, "ready", null],
  ["Windows", "web", { ...linux, os: "win32" }, "unsupported", "Ren shows web apps only from macOS and Linux."],
  ["Linux", "ios", linux, "unsupported", "The iOS Simulator runs only on a Mac."],
  [
    "Linux on ARM",
    "android",
    { ...linux, arch: "arm64" },
    "unsupported",
    "The Android Emulator has no version for Linux on this processor.",
  ],
  [
    "little memory",
    "android",
    { ...linux, memoryBytes: 2_000_000_000 },
    "unsupported",
    "This computer has too little memory for the Android Emulator.",
  ],
  [
    "Linux without virtualization",
    "android",
    having(without(linux, "/dev/kvm"), { files: { "/proc/cpuinfo": "flags\t\t: fpu sse\n" } }),
    "unsupported",
    "This computer has no hardware acceleration, which the Android Emulator needs.",
  ],
  [
    "a Mac without virtualization",
    "android",
    having(mac, { commands: { "/usr/sbin/sysctl -n kern.hv_support": "0\n" } }),
    "unsupported",
    "This Mac has no hardware acceleration, which the Android Emulator needs.",
  ],
  [
    "virtualization that is off",
    "android",
    without(linux, "/dev/kvm"),
    "setupRequired",
    "Hardware acceleration is missing.",
  ],
  [
    "a user who cannot open /dev/kvm",
    "android",
    { ...linux, readOnly: ["/dev/kvm"] },
    "setupRequired",
    "Access to hardware acceleration is missing.",
  ],
  [
    "no Android tools",
    "android",
    without(mac, TestComputer.macSdk),
    "setupRequired",
    "Android SDK, Android Emulator, and Android system image are missing.",
  ],
  ["no adb", "android", without(linux, "adb"), "setupRequired", "Android Platform Tools is missing."],
  ["no emulator", "android", without(mac, "emulator"), "setupRequired", "Android Emulator is missing."],
  ["no system image", "android", without(mac, "system-images"), "setupRequired", "Android system image is missing."],
  [
    "a system image for another processor",
    "android",
    having(without(mac, "system-images"), {
      files: { [`${TestComputer.macSdk}/system-images/android-36/google_apis/x86_64/system.img`]: "" },
    }),
    "setupRequired",
    "Android system image is missing.",
  ],
  [
    "no virtual device",
    "android",
    having(mac, { commands: { [TestComputer.commandOf.android]: "INFO    | Storing crashdata\n" } }),
    "setupRequired",
    "Android virtual device is missing.",
  ],
  [
    "an emulator that does not start",
    "android",
    having(mac, { commands: { [TestComputer.commandOf.android]: { exitCode: 1 } } }),
    "unableToVerify",
    "The Android Emulator is installed, but it does not start.",
  ],
  [
    "a full disk",
    "android",
    { ...without(linux, "emulator"), freeDiskBytes: 1_000_000_000 },
    "setupRequired",
    "Android Emulator and 8 GB of free disk space are missing.",
  ],
  [
    "programs that use the memory",
    "android",
    having(linux, { files: { "/proc/meminfo": TestComputer.memory(1) } }),
    "setupRequired",
    "2 GB of free memory is missing.",
  ],
  [
    "a disk that does not answer",
    "android",
    { ...linux, freeDiskBytes: undefined },
    "unableToVerify",
    "Ren could not read how much disk space is free.",
  ],
  [
    "a disk that does not answer",
    "ios",
    { ...mac, freeDiskBytes: undefined },
    "unableToVerify",
    "Ren could not read how much disk space is free.",
  ],
  [
    "memory that Linux describes in another way",
    "android",
    having(linux, { files: { "/proc/meminfo": "MemAvailable: plenty\n" } }),
    "unableToVerify",
    "Ren could not read how much memory is free.",
  ],
  [
    "memory that macOS describes in another way",
    "ios",
    having(mac, { commands: { "/usr/bin/vm_stat": "Pages free: many.\n" } }),
    "unableToVerify",
    "Ren could not read how much memory is free.",
  ],
  [
    "only the command line tools of Apple",
    "ios",
    having(without(mac, "Xcode.app"), {
      files: { "/Library/Developer/CommandLineTools/usr/bin/git": "" },
      commands: { "/usr/bin/xcode-select -p": "/Library/Developer/CommandLineTools\n" },
    }),
    "setupRequired",
    "Xcode and iOS simulator runtime are missing.",
  ],
  [
    "Xcode that is not selected",
    "ios",
    having(mac, { commands: { "/usr/bin/xcode-select -p": "/Library/Developer/CommandLineTools\n" } }),
    "setupRequired",
    "Xcode selection is missing.",
  ],
  [
    "a license that nobody accepted",
    "ios",
    having(mac, {
      commands: {
        [TestComputer.commandOf.ios]: { exitCode: 69, stderr: "You have not agreed to the Xcode license agreements." },
      },
    }),
    "setupRequired",
    "First start of Xcode is missing.",
  ],
  [
    "no iOS runtime that works",
    "ios",
    having(mac, {
      commands: {
        [TestComputer.commandOf.ios]: TestComputer.runtimes(
          { name: "tvOS-27-0" },
          { name: "iOS-18-0", isAvailable: false },
        ),
      },
    }),
    "setupRequired",
    "iOS simulator runtime is missing.",
  ],
  [
    "a simulator with an unknown answer",
    "ios",
    having(mac, { commands: { [TestComputer.commandOf.ios]: "{}" } }),
    "unableToVerify",
    "Ren could not read the answer of the iOS Simulator.",
  ],
]

for (const [name, platform, setup, state, detail] of answers)
  test(`${platform} on a computer with ${name} is ${state}`, async () => {
    expect(await checked(setup, platform)).toMatchObject({ state, detail })
  })

test("a Mac without developer tools gets no command that opens the install window", async () => {
  const found = await checked(without(mac, "Xcode.app"), "ios")
  expect(found).toMatchObject({ state: "setupRequired", missing: ["Xcode", "iOS simulator runtime"] })
  expect(found.ran.filter((command) => command.includes("xc"))).toEqual([])
})

test("the Android SDK is also found where ANDROID_HOME says", async () => {
  const moved = having(without(linux, TestComputer.linuxSdk), {
    files: { "/tools/sdk/platform-tools/adb": "" },
  })
  expect(await checked(moved, "android", { ANDROID_HOME: "/tools/sdk" })).toMatchObject({
    missing: ["Android Emulator", "Android system image"],
  })
})

test("a check runs once for everybody, and again after a setup or when it is old", () =>
  Effect.gen(function* () {
    const { ask, become, ran } = yield* platformsOf(without(mac, "Xcode.app"))
    const count = () => ran.filter((command) => command.includes("hv_support")).length
    yield* Effect.all([ask(), ask()], { concurrency: "unbounded" })
    expect((yield* ask()).get("ios")?.state).toBe("setupRequired")
    expect(count()).toBe(1)
    become(mac)
    expect((yield* ask()).get("ios")?.state).toBe("setupRequired")
    expect((yield* ask({ checkAgain: true })).get("ios")?.state).toBe("ready")
    expect(count()).toBe(2)
    yield* TestClock.adjust(PreviewPlatforms.staleAfter)
    yield* ask()
    expect(count()).toBe(3)
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise))

for (const [platform, part] of [
  ["android", "system-images"],
  ["ios", "Xcode.app"],
] as const)
  test(`a launch of ${platform} looks again, also right after a check that found everything`, () =>
    Effect.gen(function* () {
      const { ask, become, platforms, ran } = yield* platformsOf(mac)
      expect((yield* ask()).get(platform)?.state).toBe("ready")
      expect((yield* platforms.verify(platform)).state).toBe("ready")
      const other = platform === "ios" ? "hv_support" : "simctl"
      expect(ran.filter((command) => command.includes(other))).toHaveLength(1)
      become(without(mac, part))
      expect((yield* platforms.verify(platform)).state).toBe("setupRequired")
      expect((yield* ask()).get(platform)?.state).toBe("setupRequired")
    }).pipe(Effect.scoped, Effect.runPromise))

test("a check after a setup does not wait for one that hangs", () =>
  Effect.gen(function* () {
    const { ask, become } = yield* platformsOf(
      having(mac, { commands: { [TestComputer.commandOf.ios]: TestComputer.hangs } }),
    )
    expect((yield* ask({ waitMs: 0 })).get("ios")?.state).toBe("checking")
    become(mac)
    expect((yield* ask({ checkAgain: true })).get("ios")?.state).toBe("ready")
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise))

const works = Effect.fnUntraced(function* () {
  const client = yield* TestServer.client()
  expect((yield* client["executor.hello"]()).abilities).toContain("preview.platforms")
  const path = join(TestServer.workspace, "notes.txt")
  yield* client["files.write"]({ path, bytes: new TextEncoder().encode("kept") })
  expect(new TextDecoder().decode((yield* client["files.read"]({ path })).bytes)).toBe("kept")
  const command = yield* client["process.spawn"]({
    command: "echo",
    arguments: ["done"],
    sessionID: Session.ID.create(),
  })
  const events = yield* client["process.output"]({ id: command.id }).pipe(Stream.runCollect)
  expect(events.flatMap((event) => (event.type === "stdout" ? [new TextDecoder().decode(event.bytes)] : []))).toEqual([
    "done\n",
  ])
  const app = yield* RunningApp.opened()
  expect(yield* TestApp.request(app.hand, { ...app.to, path: "/" })).toMatchObject({ status: 200, isWhole: true })
})

for (const platform of ["android", "ios"] as const) {
  const fake = TestComputer.make(having(mac, { commands: { [TestComputer.commandOf[platform]]: TestComputer.hangs } }))
  const layer = TestServer.on(fake.computer)
  const tries = () => fake.ran.filter((command) => command === TestComputer.commandOf[platform]).length

  test(`a hand works while its ${platform} check hangs, on connect, on reconnect and after the time limit`, () =>
    Effect.gen(function* () {
      const states = Effect.gen(function* () {
        const client = yield* TestServer.client()
        const found = yield* client["preview.platforms"]({ checkAgain: false, waitMs: 0 })
        return Object.fromEntries(found.map((each) => [each.platform, each.state]))
      })
      const held: Record<string, PreviewPlatform.State> = {
        web: "ready",
        ios: "ready",
        android: "ready",
        [platform]: "checking",
      }
      const ended: Record<string, PreviewPlatform.State> = { ...held, [platform]: "unableToVerify" }

      yield* works()
      expect(tries()).toBe(1)
      expect(yield* states).toEqual(held)
      yield* works()
      expect(tries()).toBe(1)
      yield* TestClock.adjust(PreviewPlatforms.checkWithin)
      expect(yield* states).toEqual(ended)

      yield* works()
      expect(tries()).toBe(2)
      expect(yield* states).toEqual(held)
      yield* TestClock.adjust(Duration.subtract(PreviewPlatforms.checkWithin, Duration.seconds(1)))
      expect(yield* states).toEqual(held)
      yield* TestClock.adjust(Duration.seconds(1))
      expect(yield* states).toEqual(ended)
      yield* works()
    }).pipe(Effect.scoped, Effect.provide(layer), Effect.provide(TestClock.layer()), Effect.runPromise))
}
