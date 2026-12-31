export * as PreviewPlatforms from "./preview-platforms.js"

import type { PreviewApi } from "@ren/hand-api/preview-api"
import type { PreviewPlatform } from "@ren/schema/preview-platform"
import { Clock, Duration, Effect, Fiber, FiberMap, Option, Schema } from "effect"
import { join } from "node:path"
import { Computer } from "./computer.js"

export const checkWithin = Duration.seconds(25)

export const staleAfter = Duration.minutes(10)

const gigabyte = 1_000_000_000

const leastMemoryBytes = 4 * gigabyte

const leastFreeMemoryGigabytes = 2

const leastFreeDiskGigabytes = 2

const setupDiskGigabytes = { android: 8, ios: 10 } as const

const androidParts = new Set([
  "platform-tools",
  "cmdline-tools",
  "emulator",
  "platforms",
  "build-tools",
  "system-images",
])

type Mobile = Exclude<PreviewPlatform.Name, "web">

const mobile: ReadonlyArray<Mobile> = ["ios", "android"]

type Missing = PreviewPlatform.Missing

class Unsupported extends Schema.TaggedError<Unsupported>()("PreviewPlatforms.Unsupported", {
  message: Schema.String,
}) {}

class Unverified extends Schema.TaggedError<Unverified>()("PreviewPlatforms.Unverified", {
  message: Schema.String,
}) {}

const Runtimes = Schema.fromJsonString(
  Schema.Struct({
    runtimes: Schema.Array(Schema.Struct({ identifier: Schema.String, isAvailable: Schema.Boolean })),
  }),
)

const xcode: Missing = {
  name: "Xcode",
  howTo: "A person gets Xcode from the App Store at the Mac, opens it once and accepts its license.",
}

const simulatorRuntime: Missing = {
  name: "iOS simulator runtime",
  howTo: "Run `xcodebuild -downloadPlatform iOS` after Xcode is there.",
}

const emulator: Missing = {
  name: "Android Emulator",
  howTo: "Install the package `emulator` with sdkmanager. A person must accept the Android SDK license.",
}

const systemImage = (abi: string): Missing => ({
  name: "Android system image",
  howTo: `Install a package \`system-images;android-<level>;google_apis;${abi}\` with sdkmanager. A person must accept the Android SDK license.`,
})

const room = (gigabytes: number, kind: "disk space" | "memory"): Missing => ({
  name: `${gigabytes} GB of free ${kind}`,
  howTo: kind === "memory" ? "Close programs that nobody uses now." : "Delete files that nobody needs.",
})

const sentence = (missing: ReadonlyArray<Missing>) =>
  `${new Intl.ListFormat("en").format(missing.map((each) => each.name))} ${missing.length === 1 ? "is" : "are"} missing.`

export const make = Effect.fnUntraced(function* (options: {
  readonly home: string
  readonly variables: () => Readonly<Record<string, string>>
}) {
  const computer = yield* Computer.Service
  const isMac = computer.os === "darwin"
  const isLinux = computer.os === "linux"
  const run = (...command: ReadonlyArray<string>) => computer.run(command, options.variables())

  const freeMemoryBytes = Effect.gen(function* () {
    if (isLinux) {
      const kibibytes = /^MemAvailable:\s+(\d+) kB$/mu.exec(yield* computer.read("/proc/meminfo"))?.at(1)
      return kibibytes ? Number(kibibytes) * 1024 : undefined
    }
    const pages = (yield* run("/usr/bin/vm_stat")).stdout
    const pageBytes = /page size of (\d+) bytes/u.exec(pages)?.at(1)
    const counts = [...pages.matchAll(/^Pages (?:free|inactive|speculative):\s+(\d+)\.$/gmu)].map((found) =>
      Number(found.at(1)),
    )
    return pageBytes && counts.length > 0
      ? counts.reduce((sum, count) => sum + count, 0) * Number(pageBytes)
      : undefined
  })

  const roomFor = Effect.fnUntraced(function* (folder: string, diskGigabytes: number) {
    const disk = (yield* computer.freeDiskBytes(folder)) ?? Number.POSITIVE_INFINITY
    const memory = (yield* freeMemoryBytes) ?? Number.POSITIVE_INFINITY
    return [
      ...(disk < diskGigabytes * gigabyte ? [room(diskGigabytes, "disk space")] : []),
      ...(memory < leastFreeMemoryGigabytes * gigabyte ? [room(leastFreeMemoryGigabytes, "memory")] : []),
    ]
  })

  const accelerationOnMac = Effect.gen(function* () {
    const answer = (yield* run("/usr/sbin/sysctl", "-n", "kern.hv_support")).stdout.trim()
    if (answer === "0")
      return yield* new Unsupported({
        message: "This Mac has no hardware acceleration, which the Android Emulator needs.",
      })
    if (answer !== "1")
      return yield* new Unverified({ message: "This Mac did not say if it has hardware acceleration." })
    return []
  })

  const accelerationOnLinux = Effect.gen(function* () {
    if (yield* computer.canWrite("/dev/kvm")) return []
    if (yield* computer.exists("/dev/kvm"))
      return [
        {
          name: "Access to hardware acceleration",
          howTo:
            "Let this user open /dev/kvm. On most systems: `sudo usermod -aG kvm $USER`, then sign in again and start Ren again.",
        },
      ]
    if (/^flags\s*:.*\b(?:vmx|svm)\b/mu.test(yield* computer.read("/proc/cpuinfo")))
      return [
        {
          name: "Hardware acceleration",
          howTo:
            "The processor has it, but /dev/kvm is not there. Turn on virtualization in the firmware, load the kernel module kvm, and give a container the device /dev/kvm.",
        },
      ]
    return yield* new Unsupported({
      message: "This computer has no hardware acceleration, which the Android Emulator needs.",
    })
  })

  // oxlint-disable-next-line ren/no-comments -- What the computer itself allows, apart from its tools. No install changes an Unsupported from here.
  const androidHost = Effect.gen(function* () {
    if (!isMac && !isLinux)
      return yield* new Unsupported({ message: "Ren shows Android apps only from macOS and Linux." })
    if (isLinux && computer.arch !== "x64")
      return yield* new Unsupported({ message: "The Android Emulator has no version for Linux on this processor." })
    if (computer.memoryBytes < leastMemoryBytes)
      return yield* new Unsupported({ message: "This computer has too little memory for the Android Emulator." })
    return yield* isMac ? accelerationOnMac : accelerationOnLinux
  })

  const androidFolder = Effect.gen(function* () {
    const variables = options.variables()
    const usual = isMac
      ? [
          join(options.home, "Library/Android/sdk"),
          "/opt/homebrew/share/android-commandlinetools",
          "/usr/local/share/android-commandlinetools",
        ]
      : [join(options.home, "Android/Sdk"), "/opt/android-sdk", "/usr/lib/android-sdk"]
    return yield* Effect.findFirst(
      [variables.ANDROID_HOME, variables.ANDROID_SDK_ROOT, ...usual].flatMap((folder) => folder ?? []),
      (folder) => Effect.map(computer.names(folder), (names) => names.some((name) => androidParts.has(name))),
    )
  })

  const hasSystemImage = Effect.fnUntraced(function* (sdk: string, abis: ReadonlyArray<string>) {
    const inside = (folders: ReadonlyArray<string>) =>
      Effect.map(
        Effect.forEach(folders, (folder) =>
          Effect.map(computer.names(folder), (names) => names.map((name) => join(folder, name))),
        ),
        (found) => found.flat(),
      )
    const images = yield* inside(yield* inside(yield* inside([join(sdk, "system-images")])))
    return images.some((image) => abis.some((abi) => image.endsWith(`/${abi}`)))
  })

  const hasVirtualDevice = Effect.fnUntraced(function* (program: string) {
    const listed = yield* run(program, "-list-avds")
    if (listed.exitCode !== 0)
      return yield* new Unverified({ message: "The Android Emulator is installed, but it does not start." })
    return listed.stdout.split("\n").some((line) => /^[\w.-]+$/u.test(line.trim()))
  })

  const androidTools = Effect.fnUntraced(function* (sdk: Option.Option<string>) {
    const abis = computer.arch === "arm64" ? ["arm64-v8a"] : ["x86_64", "x86"]
    const image = systemImage(computer.arch === "arm64" ? "arm64-v8a" : "x86_64")
    if (Option.isNone(sdk))
      return [
        {
          name: "Android SDK",
          howTo: "Install the command line tools of the Android SDK, or Android Studio, and set ANDROID_HOME.",
        },
        emulator,
        image,
      ]
    const program = join(sdk.value, "emulator/emulator")
    const missing: ReadonlyArray<Missing> = [
      ...((yield* computer.exists(join(sdk.value, "platform-tools/adb")))
        ? []
        : [{ name: "Android Platform Tools", howTo: "Install the package `platform-tools` with sdkmanager." }]),
      ...((yield* computer.exists(program)) ? [] : [emulator]),
      ...((yield* hasSystemImage(sdk.value, abis)) ? [] : [image]),
    ]
    if (missing.length > 0 || (yield* hasVirtualDevice(program))) return missing
    return [
      {
        name: "Android virtual device",
        howTo: "Make one from an installed system image with `avdmanager create avd`.",
      },
    ]
  })

  const android = Effect.gen(function* () {
    const host = yield* androidHost
    const sdk = yield* androidFolder
    const missing = [...host, ...(yield* androidTools(sdk))]
    const disk = missing.length > 0 ? setupDiskGigabytes.android : leastFreeDiskGigabytes
    return [
      ...missing,
      ...(yield* roomFor(
        Option.getOrElse(sdk, () => options.home),
        disk,
      )),
    ]
  })

  // oxlint-disable-next-line ren/no-comments -- On a Mac without developer tools, `xcrun` opens a window that offers to install them. So Ren looks at the files first, and runs `xcrun` only when the selected folder has `simctl`.
  const iosTools = Effect.gen(function* () {
    const hasSimulator = (folder: string) => computer.exists(join(folder, "usr/bin/simctl"))
    const apps = (yield* computer.names("/Applications")).filter((name) => /^Xcode.*\.app$/u.test(name))
    const hasOtherTools =
      (yield* computer.exists("/var/db/xcode_select_link")) ||
      (yield* computer.exists("/Library/Developer/CommandLineTools"))
    if (apps.length === 0 && !hasOtherTools) return [xcode, simulatorRuntime]
    const selected = yield* run("/usr/bin/xcode-select", "-p")
    if (selected.exitCode !== 0 || !(yield* hasSimulator(selected.stdout.trim()))) {
      const installed = yield* Effect.findFirst(
        apps.map((name) => `/Applications/${name}`),
        (app) => hasSimulator(join(app, "Contents/Developer")),
      )
      if (Option.isNone(installed)) return [xcode, simulatorRuntime]
      return [
        {
          name: "Xcode selection",
          howTo: `Xcode is installed, but this Mac uses other developer tools. A person runs \`sudo xcode-select --switch ${installed.value}\` at the Mac.`,
        },
      ]
    }
    const listed = yield* run("/usr/bin/xcrun", "simctl", "list", "-j", "runtimes")
    if (listed.exitCode !== 0 && /license|first.?launch/iu.test(listed.stderr))
      return [{ name: "First start of Xcode", howTo: "A person opens Xcode once at the Mac and accepts its license." }]
    if (listed.exitCode !== 0) return yield* new Unverified({ message: "The iOS Simulator did not answer." })
    const found = yield* Schema.decodeEffect(Runtimes)(listed.stdout).pipe(
      Effect.mapError(() => new Unverified({ message: "Ren could not read the answer of the iOS Simulator." })),
    )
    const isReady = found.runtimes.some(
      (runtime) => runtime.isAvailable && runtime.identifier.includes(".SimRuntime.iOS-"),
    )
    return isReady ? [] : [simulatorRuntime]
  })

  const ios = Effect.gen(function* () {
    if (!isMac) return yield* new Unsupported({ message: "The iOS Simulator runs only on a Mac." })
    const missing = yield* iosTools
    return [...missing, ...(yield* roomFor("/", missing.length > 0 ? setupDiskGigabytes.ios : leastFreeDiskGigabytes))]
  })

  const probes: Readonly<Record<Mobile, Effect.Effect<ReadonlyArray<Missing>, Unsupported | Unverified>>> = {
    ios,
    android,
  }

  const settled = new Map<Mobile, { readonly readiness: PreviewPlatform.Readiness; readonly atMs: number }>()
  const checks = yield* FiberMap.make<Mobile, void, never>()

  const check = Effect.fnUntraced(function* (platform: Mobile) {
    const because = (state: PreviewPlatform.State, detail: string): PreviewPlatform.Readiness => ({
      platform,
      state,
      detail,
      missing: [],
    })
    const readiness = yield* probes[platform].pipe(
      Effect.map((missing): PreviewPlatform.Readiness =>
        missing.length > 0
          ? { platform, state: "setupRequired", detail: sentence(missing), missing }
          : { platform, state: "ready", detail: null, missing },
      ),
      Effect.timeoutOrElse({
        duration: checkWithin,
        orElse: () => Effect.succeed(because("unableToVerify", "The check timed out.")),
      }),
      Effect.catchTags({
        "PreviewPlatforms.Unsupported": (error) => Effect.succeed(because("unsupported", error.message)),
        "PreviewPlatforms.Unverified": (error) => Effect.succeed(because("unableToVerify", error.message)),
      }),
      Effect.withErrorReporting,
      Effect.catchDefect(() => Effect.succeed(because("unableToVerify", "The check failed."))),
    )
    settled.set(platform, { readiness, atMs: yield* Clock.currentTimeMillis })
  })

  const start = Effect.fnUntraced(function* (input: { readonly isAgain: boolean }) {
    const now = yield* Clock.currentTimeMillis
    const isFresh = (platform: Mobile) => {
      const last = settled.get(platform)
      return last ? now - last.atMs < Duration.toMillis(staleAfter) : false
    }
    yield* Effect.forEach(
      mobile.filter((platform) => !isFresh(platform)),
      // ast-grep-ignore: require-fork-error-handling -- check reports every failure and settles it as an answer
      (platform) => FiberMap.run(checks, platform, check(platform), { onlyIfMissing: !input.isAgain }),
      { discard: true },
    )
  })

  const verified = Effect.fnUntraced(function* (platform: Mobile): Effect.fn.Return<PreviewPlatform.Readiness> {
    // ast-grep-ignore: require-fork-error-handling -- check reports every failure and settles it as an answer
    const checking = yield* FiberMap.run(checks, platform, check(platform), { onlyIfMissing: true })
    yield* Fiber.await(checking)
    return settled.get(platform)?.readiness ?? (yield* verified(platform))
  })

  const web: PreviewPlatform.Readiness =
    isMac || isLinux
      ? { platform: "web", state: "ready", detail: null, missing: [] }
      : {
          platform: "web",
          state: "unsupported",
          detail: "Ren shows web apps only from macOS and Linux.",
          missing: [],
        }

  return {
    run,
    adb: Effect.map(androidFolder, (sdk) =>
      Option.match(sdk, { onNone: () => "adb", onSome: (folder) => join(folder, "platform-tools/adb") }),
    ),
    // oxlint-disable-next-line ren/no-comments -- For a launch. Only the launch waits, only for its own platform, and it never trusts an old answer that says no.
    verify: Effect.fn("PreviewPlatforms.verify")(function* (platform: Mobile) {
      const last = settled.get(platform)
      const isFresh = last && (yield* Clock.currentTimeMillis) - last.atMs < Duration.toMillis(staleAfter)
      if (isFresh && last.readiness.state === "ready") return last.readiness
      settled.delete(platform)
      return yield* verified(platform)
    }),
    // oxlint-disable-next-line ren/no-comments -- A brain connects. The checks go on by themselves, and one that could not end before gets another try.
    connected: Effect.suspend(() => {
      for (const [platform, last] of settled) if (last.readiness.state === "unableToVerify") settled.delete(platform)
      return start({ isAgain: false })
    }),
    report: Effect.fn("PreviewPlatforms.report")(function* (input: PreviewApi.PlatformsInput) {
      if (input.checkAgain) settled.clear()
      yield* start({ isAgain: input.checkAgain })
      if (input.waitMs > 0) yield* FiberMap.awaitEmpty(checks).pipe(Effect.timeoutOption(input.waitMs))
      return [
        web,
        ...mobile.map(
          (platform): PreviewPlatform.Readiness =>
            settled.get(platform)?.readiness ?? { platform, state: "checking", detail: null, missing: [] },
        ),
      ]
    }),
  }
})

export type Interface = Effect.Success<ReturnType<typeof make>>
