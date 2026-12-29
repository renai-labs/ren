import { mkdir, mkdtemp, rename, rm } from "fs/promises"
import { homedir } from "os"
import path from "path"
import { parseArgs } from "util"
import { BundleBuild } from "../packages/brain/machine/bundle.js"
import { Entrypoints } from "../packages/brain/machine/entrypoints.js"

const usage = `Usage: bun run test:versions [--commit=origin/main]

Runs one turn with a command for each mix of old and new code: the server, the brain, the hand and the start program of
a machine. The old code is the commit of the last deploy. A push to main starts a deploy, so the default is origin/main
as this clone last fetched it. Give another commit when the last deploy failed or when this clone is behind.

It fails when the four programs are the same in both, because then it would compare nothing.`

const args = parseArgs({
  args: process.argv.slice(2),
  options: { commit: { type: "string", default: "origin/main" }, help: { type: "boolean", default: false } },
})
if (args.values.help) {
  console.log(usage)
  process.exit(0)
}

const root = path.resolve(import.meta.dir, "..")
const found = await Bun.$`git rev-parse --verify --quiet --end-of-options ${`${args.values.commit}^{commit}`}`
  .cwd(root)
  .nothrow()
  .quiet()
const commit = found.stdout.toString().trim()
if (!commit) {
  console.error(`This clone has no commit ${args.values.commit}\n\n${usage}`)
  process.exit(1)
}
console.log(`Old code: ${(await Bun.$`git log -1 --format=${"%h %cs %s"} ${commit}`.cwd(root).text()).trim()}`)
const migrations = await Bun.$`git ls-tree --name-only ${commit} packages/db/migration/`.cwd(root).text()
if (!/_machine_reads$/mu.test(migrations)) {
  console.error(
    "This server predates machine_reads. Use --commit=<revision> with a server that reads the machine table before testing the schema that dropped the old tables.",
  )
  process.exit(1)
}

const machineOf = async (folder: string) => {
  const [file] = await Array.fromAsync(new Bun.Glob("packages/*/machine/entrypoints.ts").scan({ cwd: folder }))
  if (!file) throw new Error(`${folder} names no program of a brain's machine`)
  return path.dirname(file)
}

// oxlint-disable-next-line ren/no-comments -- Not the temporary directory: macOS deletes the files there that nobody read for three days, and Bun gives a package the read times of its own cache.
const cache = path.join(homedir(), ".cache", "ren", "versions")

// oxlint-disable-next-line ren/no-comments -- Makes a folder whole or not at all. Another worktree can finish the same folder first and use it already: then its folder stays, and this one goes.
const once = async (folder: string, make: (part: string) => Promise<unknown>) => {
  if (await Bun.file(path.join(folder, "package.json")).exists()) return folder
  await mkdir(cache, { recursive: true })
  const part = await mkdtemp(`${folder}.`)
  try {
    await make(part)
    await rename(part, folder).catch(async (error: unknown) => {
      if (!(await Bun.file(path.join(folder, "package.json")).exists())) throw error
    })
  } finally {
    await rm(part, { recursive: true, force: true })
  }
  return folder
}

const platform = `${process.platform}-${process.arch}-${Bun.version}`
const old = await once(path.join(cache, `${commit}-${platform}`), async (part) => {
  await Bun.$`git archive ${commit} | tar -x -C ${part}`.cwd(root)
  const packages = [path.dirname(await machineOf(part)), "packages/executor", "packages/server"]
  await Bun.$`bun install --frozen-lockfile --ignore-scripts ${packages.map((each) => `--filter=./${each}`)}`.cwd(part)
})

const transpiler = new Bun.Transpiler({ loader: "ts" })

// oxlint-disable-next-line ren/no-comments -- What a program is made of: each source file that it imports, and the version of each npm package that they import.
const contents = async (folder: string, entry: string) => {
  const lock = await Bun.file(path.join(folder, "bun.lock")).text()
  const found = await BundleBuild.sources(folder, [entry])
  // oxlint-disable-next-line ren/no-comments -- The build names only files in a src folder. The start program is not in one.
  const files = /^packages\/[^/]+\/src\//u.test(entry) || found.length === 0 ? found : [entry, ...found]
  if (!files.includes(entry)) throw new Error(`The build missed ${entry}`)
  const texts = await Promise.all(files.map((file) => Bun.file(path.join(folder, file)).text()))
  const packages = files
    .flatMap((file, index) => (/\.tsx?$/u.test(file) ? transpiler.scanImports(texts[index] ?? "") : []))
    .flatMap((each) => /^(?!@ren\/|node:|bun(?::|$))(?:@[^/]+\/)?[^./][^/]*/u.exec(each.path)?.at(0) ?? [])
  const versions = [...new Set(packages)]
    .toSorted()
    .map((name) => lock.split(`"${name}": ["`)[1]?.split('"')[0] ?? name)
  return Bun.hash(JSON.stringify([files, texts, versions])).toString()
}

// oxlint-disable-next-line ren/no-comments -- The brain's source moved from packages/cell. A commit before the move still has it there.
const brainOf = async (folder: string) => {
  const moved = "packages/brain/src/process/main.ts"
  return (await Bun.file(path.join(folder, moved)).exists()) ? moved : "packages/cell/src/bun.ts"
}
const startOf = async (folder: string) => path.join(await machineOf(folder), "start.ts")
const programs = [
  { name: "server", now: "packages/server/src/main.ts", before: "packages/server/src/main.ts" },
  { name: "brain", now: await brainOf(root), before: await brainOf(old) },
  { name: "hand", now: Entrypoints.executor, before: Entrypoints.executor },
  { name: "start program", now: await startOf(root), before: await startOf(old) },
]
const compared = await Promise.all(
  programs.map(async (each) => ({
    name: each.name,
    now: await contents(root, each.now),
    before: await contents(old, each.before),
  })),
)
const changed = compared.filter((each) => each.now !== each.before).map((each) => each.name)
if (changed.length === 0) {
  console.error(
    "The server, the brain, the hand and the start program are the same in both. There is nothing to compare",
  )
  process.exit(1)
}
console.log(`Changed since then: ${changed.join(", ")}`)

// oxlint-disable-next-line ren/no-comments -- The bundles of one version, built by its own script. That script installs the npm packages for Linux: their archive goes, and the packages for this computer are installed next to the others.
const bundlesOf = async (folder: string, hashes: ReadonlyArray<string>) => {
  const machine = await machineOf(folder)
  const files = (
    await Promise.all(
      [
        "package.json",
        "bun.lock",
        "bunfig.toml",
        "patches/**/*",
        "packages/*/package.json",
        "repos/*/package.json",
      ].map((pattern) => Array.fromAsync(new Bun.Glob(pattern).scan({ cwd: folder }))),
    )
  )
    .flat()
    .toSorted()
  // oxlint-disable-next-line ren/no-comments -- The forwarder is in the starter's archive.
  const forwarder = await Array.fromAsync(
    new Bun.Glob("repos/iron-proxy/**/{go.mod,go.sum,*.go}").scan({ cwd: folder }),
  )
  const inputs = [
    ...files,
    ...forwarder.toSorted(),
    ...["bundle.ts", "entrypoints.ts", "start.ts"].map((file) => path.join(machine, file)),
  ]
  const digest = new Bun.CryptoHasher("sha256").update(JSON.stringify([platform, hashes]))
  await Array.fromAsync(inputs, async (file) => {
    digest
      .update(file)
      .update("\0")
      .update(await Bun.file(path.join(folder, file)).bytes())
      .update("\0")
  })
  const key = digest.digest("hex")
  return once(path.join(cache, `bundles-${key}`), async (part) => {
    await Bun.$`bun ${path.join(folder, machine, "bundle.ts")} ${part}`.cwd(folder).quiet()
    await rm(path.join(part, "dependencies"), { recursive: true, force: true })
    const here = path.join(part, "packages-here")
    await Promise.all(files.map((file) => Bun.write(path.join(here, file), Bun.file(path.join(folder, file)))))
    const filters = [path.dirname(machine), "packages/executor"].map((each) => `--filter=./${each}`)
    await Bun.$`bun install --frozen-lockfile --production --ignore-scripts ${filters}`.cwd(here)
    await Bun.write(path.join(part, "package.json"), "{}")
  })
}
const inMachine = compared.filter((each) => each.name !== "server")
const oldBundles = await bundlesOf(
  old,
  inMachine.map((each) => each.before),
)
const newBundles = await bundlesOf(
  root,
  inMachine.map((each) => each.now),
)

const run = Bun.spawn(["bun", "test", "--timeout", "120000", "chaos/cases/versions.test.ts"], {
  cwd: path.join(root, "packages/e2e"),
  env: {
    ...process.env,
    GIT_ALLOW_PROTOCOL: "file",
    CHAOS_MODE: "local",
    CHAOS_OLD_VERSION: old,
    CHAOS_CHANGED_PROGRAMS: changed.join(","),
    CHAOS_OLD_BUNDLES: oldBundles,
    CHAOS_NEW_BUNDLES: newBundles,
  },
  stdin: "inherit",
  stdout: "inherit",
  stderr: "inherit",
})
process.once("SIGINT", () => run.kill("SIGINT"))
process.once("SIGTERM", () => run.kill("SIGTERM"))
process.exitCode = await run.exited
