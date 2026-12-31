export * as MachineBundle from "./machine-bundle.js"

import { Bundle } from "@ren/schema/bundle"
import { Schema, Struct } from "effect"
import path from "node:path"

const Infos = Schema.Array(Bundle.Info)

// oxlint-disable-next-line ren/no-comments -- A release from before the starter was a download lists its three archives as `bundles`. A newer one lists all of them as `parts`.
const Manifest = Schema.fromJsonString(
  Schema.Struct({ parts: Schema.optionalKey(Infos), bundles: Schema.optionalKey(Infos) }),
)

const partsIn = async (folder: string) => {
  const manifest = Schema.decodeUnknownSync(Manifest)(await Bun.file(path.join(folder, Bundle.manifestKey)).text())
  const parts = manifest.parts ?? manifest.bundles
  if (!parts) throw new Error(`${folder} names no part of a machine`)
  return parts
}

// oxlint-disable-next-line ren/no-comments -- The bucket of the bundles that script/test-versions.ts built. A start program takes its downloads over HTTP only.
export const serve = (folder: string) => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => new Response(Bun.file(path.join(folder, new URL(request.url).pathname))),
  })
  return { url: server.url.origin, stop: () => server.stop(true) }
}

// oxlint-disable-next-line ren/no-comments -- One release at the address that serves its folder, and next to it the npm packages for this computer.
export const read = async (folder: string, address: string) => {
  const parts = await partsIn(folder)
  const downloads = parts.map((part) =>
    Struct.assign(part, { url: `${address}/${Bundle.keyOf(part)}`, tree: Bundle.treeOf(parts, part.kind) }),
  )
  return { packages: path.join(folder, "packages-here"), downloads }
}

type Built = Awaited<ReturnType<typeof read>>

interface Version {
  readonly source: string
  readonly bundles: string
}

// oxlint-disable-next-line ren/no-comments -- The start program of a version, as its machines get it: from the starter's archive, or before that was a download from the image, which built it from start.ts. Gives the kinds of parts that it knows.
const startProgram = async (folder: string, version: Version): Promise<ReadonlyArray<Bundle.Kind>> => {
  const starter = (await partsIn(version.bundles)).find((part) => part.kind === "starter")
  if (starter) {
    await Bun.$`tar -xzf ${path.join(version.bundles, Bundle.keyOf(starter))} -C ${folder}`.quiet()
    return Bundle.kinds
  }
  const [file] = await Array.fromAsync(new Bun.Glob("packages/*/machine/start.ts").scan({ cwd: version.source }))
  if (!file) throw new Error("The machine has no start program")
  const built = await Bun.build({ entrypoints: [path.join(version.source, file)], target: "bun" })
  const output = built.outputs.at(0)
  if (!built.success || !output) throw new AggregateError(built.logs, "start.ts did not build")
  await Bun.write(path.join(folder, "start.js"), output)
  return Bundle.legacy
}

// oxlint-disable-next-line ren/no-comments -- Two programs for the local provider: the first runs the start program of a machine with a bundle, and that one starts the brain and the hand. When the bundle has a starter, the start program ends after it installed the parts, and the first runs that starter, as start.sh does. The second does nothing. The start program gets only the parts that it knows, as Ren sends them to a machine that has no starter yet.
export const entries = async (folder: string, version: Version, built: Built) => {
  const known = await startProgram(folder, version)
  const downloads = built.downloads.filter((part) => known.includes(part.kind))
  const start = path.join(folder, "start.js")
  const brain = path.join(folder, "machine.ts")
  const hand = path.join(folder, "no-hand.ts")
  const dependencies = Bundle.treeOf(built.downloads, "dependencies")
  await Bun.write(
    brain,
    `const home = process.env.REN_HOME
const record = Bun.file(home + "/.ren/sandbox.json")
const deadline = Date.now() + 10000
while (!(await record.exists())) {
  if (Date.now() >= deadline) throw new Error("The provider did not publish the machine's ports")
  await Bun.sleep(50)
}
const { handPort } = await record.json()
const packages = home + "/.ren/code/dependencies/${dependencies}"
if (!(await Bun.file(packages + "/.ready").exists())) {
  const fs = await import("node:fs/promises")
  await fs.cp(${JSON.stringify(built.packages)}, packages, {recursive:true, verbatimSymlinks:true, mode:fs.constants.COPYFILE_FICLONE})
  await Bun.write(packages + "/.ready", "")
}
while (true) {
  const starter = Bun.file(home + "/.ren/starter.version")
  const current = (await starter.exists()) ? (await starter.text()).trim() : ""
  const machine = Bun.spawn(["bun", current ? home + "/.ren/code/starter/" + current + "/start.js" : ${JSON.stringify(start)}], {
    env: {
      ...process.env,
      HOME: home,
      BRAIN_PORT: process.env.PORT,
      EXECUTOR_PORT: String(handPort),
      REN_BUNDLES: current ? "[]" : ${JSON.stringify(Schema.encodeSync(Bundle.Downloads)(downloads))},
    },
    stdout: "inherit",
    stderr: "inherit",
  })
  const code = await machine.exited
  if (code !== 0 || !(await starter.exists())) process.exit(code)
}
`,
  )
  await Bun.write(hand, "setInterval(() => {}, 60_000)\n")
  const starter = downloads.find((part) => part.kind === "starter")
  return { programs: { brain, hand }, runs: starter ? `/code/starter/${starter.tree}/start.js` : start }
}
