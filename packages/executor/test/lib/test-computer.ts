export * as TestComputer from "./test-computer.js"

import { Effect, Record } from "effect"
import { Computer } from "../../src/computer.js"

export const home = "/people/ada"

const gigabyte = 1_000_000_000

const simctl = "/usr/bin/xcrun simctl list -j runtimes"

const xcode = "/Applications/Xcode.app/Contents/Developer"

export const memory = (freeGigabytes: number) =>
  `MemTotal: 32000000 kB\nMemAvailable:   ${Math.floor((freeGigabytes * gigabyte) / 1024)} kB\n`

const pages = (freeGigabytes: number) =>
  [
    "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
    "Pages free:                                1000.",
    "Pages active:                            900000.",
    `Pages inactive:                          ${Math.ceil((freeGigabytes * gigabyte) / 16_384)}.`,
    "Pages speculative:                         1000.",
  ].join("\n")

export const runtimes = (...found: ReadonlyArray<{ readonly name: string; readonly isAvailable?: boolean }>) =>
  JSON.stringify({
    runtimes: found.map((runtime) => ({
      identifier: `com.apple.CoreSimulator.SimRuntime.${runtime.name}`,
      isAvailable: runtime.isAvailable ?? true,
      name: runtime.name,
    })),
  })

const sdk = (folder: string, abi: string) => ({
  [`${folder}/platform-tools/adb`]: "",
  [`${folder}/emulator/emulator`]: "",
  [`${folder}/system-images/android-36/google_apis/${abi}/system.img`]: "",
})

export const linuxSdk = `${home}/Android/Sdk`

export const macSdk = "/opt/homebrew/share/android-commandlinetools"

interface Setup {
  readonly os: string
  readonly arch: string
  readonly memoryBytes: number
  readonly files: Readonly<Record<string, string>>
  readonly readOnly: ReadonlyArray<string>
  readonly commands: Readonly<Record<string, string | Partial<Computer.Output>>>
  readonly freeDiskBytes: number | undefined
}

export const hangs = "hangs"

// oxlint-disable-next-line ren/no-comments -- Everything that Android and iOS need is there. A test takes one piece away.
export const linux: Setup = {
  os: "linux",
  arch: "x64",
  memoryBytes: 32 * gigabyte,
  files: {
    ...sdk(linuxSdk, "x86_64"),
    "/dev/kvm": "",
    "/proc/cpuinfo": "processor : 0\nflags\t\t: fpu vmx sse\n",
    "/proc/meminfo": memory(16),
  },
  readOnly: [],
  commands: { [`${linuxSdk}/emulator/emulator -list-avds`]: "INFO    | Storing crashdata\nPixel_9\n" },
  freeDiskBytes: 200 * gigabyte,
}

export const mac: Setup = {
  os: "darwin",
  arch: "arm64",
  memoryBytes: 32 * gigabyte,
  files: { ...sdk(macSdk, "arm64-v8a"), [`${xcode}/usr/bin/simctl`]: "" },
  readOnly: [],
  commands: {
    "/usr/sbin/sysctl -n kern.hv_support": "1\n",
    "/usr/bin/vm_stat": pages(16),
    "/usr/bin/xcode-select -p": `${xcode}\n`,
    [simctl]: runtimes({ name: "watchOS-27-0" }, { name: "iOS-27-0" }),
    [`${macSdk}/emulator/emulator -list-avds`]: "Pixel_9\n",
  },
  freeDiskBytes: 200 * gigabyte,
}

export const commandOf = { ios: simctl, android: `${macSdk}/emulator/emulator -list-avds` } as const

export const without = (setup: Setup, part: string): Setup => ({
  ...setup,
  files: Record.filter(setup.files, (_, path) => !path.includes(part)),
})

export const having = (setup: Setup, more: Partial<Pick<Setup, "files" | "commands">>): Setup => ({
  ...setup,
  files: { ...setup.files, ...more.files },
  commands: { ...setup.commands, ...more.commands },
})

export const make = (setup: Setup) => {
  const ran: Array<string> = []
  const current = { setup }
  const paths = () => Object.keys(current.setup.files)
  const exists = (path: string) => paths().some((file) => file === path || file.startsWith(`${path}/`))
  const computer: Computer.Interface = {
    os: setup.os,
    arch: setup.arch,
    memoryBytes: setup.memoryBytes,
    run: (command) =>
      Effect.suspend(() => {
        const line = command.join(" ")
        ran.push(line)
        const answer = current.setup.commands[line]
        if (answer === hangs) return Effect.never
        if (typeof answer === "string") return Effect.succeed({ exitCode: 0, stdout: answer, stderr: "" })
        return Effect.succeed({ exitCode: 127, stdout: "", stderr: "", ...answer })
      }),
    read: (path) => Effect.sync(() => current.setup.files[path] ?? ""),
    names: (folder) =>
      Effect.sync(() => [
        ...new Set(
          paths().flatMap((file) =>
            file.startsWith(`${folder}/`) ? [file.slice(folder.length + 1).split("/")[0] ?? ""] : [],
          ),
        ),
      ]),
    exists: (path) => Effect.sync(() => exists(path)),
    canWrite: (path) => Effect.sync(() => exists(path) && !current.setup.readOnly.includes(path)),
    freeDiskBytes: () => Effect.sync(() => current.setup.freeDiskBytes),
  }
  return {
    computer,
    ran,
    become: (next: Setup) => {
      current.setup = next
    },
  }
}
