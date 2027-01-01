export * as DeviceProgramBuild from "./device-program.js"

import { Bundle } from "@ren/schema/bundle"
import { Device } from "@ren/schema/device"
import { Schema } from "effect"
import { mkdir } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"

const entry = join(import.meta.dir, "../src/device/main.ts")

const compact = { minify: true, target: "bun" } as const

const built = (result: Bun.BuildOutput) => {
  if (!result.success) throw new AggregateError(result.logs, "The device program did not build")
  return result.outputs[0]
}

// oxlint-disable-next-line ren/no-comments -- The hash of the code, of Bun and of the kind of computer. So a deploy that changes neither gives no computer a new download.
export const versionOf = async (source: string, target: string) => {
  const code = built(await Bun.build({ ...compact, entrypoints: [source] }))
  return new Bun.CryptoHasher("sha256")
    .update(`${Bun.version} ${target}`)
    .update("\0")
    .update((await code?.arrayBuffer()) ?? "")
    .digest("hex")
    .slice(0, 16)
}

const targetOf = (os: Device.Os, arch: Device.Arch) => {
  const name = `bun-${os === "macos" ? "darwin" : "linux"}-${arch}` as const
  // oxlint-disable-next-line ren/no-comments -- Without AVX2, for older computers.
  return arch === "x64" ? (`${name}-baseline` as const) : name
}

export const build = async (
  out: string,
  computer: { readonly os: Device.Os; readonly arch: Device.Arch },
  options: { readonly source?: string } = {},
): Promise<Bundle.DeviceProgram> => {
  const source = options.source ?? entry
  const target = targetOf(computer.os, computer.arch)
  const version = await versionOf(source, target)
  const file = resolve(out, Bundle.deviceKeyOf({ ...computer, version }))
  await mkdir(dirname(file), { recursive: true })
  built(
    await Bun.build({
      ...compact,
      entrypoints: [source],
      define: { REN_DEVICE_PROGRAM_VERSION: JSON.stringify(version) },
      compile: {
        target,
        outfile: file,
        // oxlint-disable-next-line ren/no-comments -- The program starts in the folder of a terminal. A .env or bunfig.toml of a project there must not change it.
        autoloadDotenv: false,
        autoloadBunfig: false,
        autoloadTsconfig: false,
        autoloadPackageJson: false,
      },
    }),
  )
  const bytes = await Bun.file(file).bytes()
  return {
    ...computer,
    version,
    sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
    sizeBytes: bytes.length,
  }
}

if (import.meta.main) {
  const [out, os, arch] = process.argv.slice(2)
  if (!out || !os || !arch) {
    process.stderr.write("usage: bun script/device-program.ts <folder> <macos|linux> <arm64|x64>\n")
    process.exit(1)
  }
  const program = await build(out, {
    os: Schema.decodeUnknownSync(Device.Os)(os),
    arch: Schema.decodeUnknownSync(Device.Arch)(arch),
  })
  await Bun.write(join(out, `device-${os}-${arch}.json`), `${JSON.stringify(program, null, 2)}\n`)
  process.stdout.write(`${program.os}-${program.arch} ${program.version} ${program.sizeBytes} bytes\n`)
}
