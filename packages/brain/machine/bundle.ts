export * as BundleBuild from "./bundle.js"

import { Bundle } from "@ren/schema/bundle"
import { Effect, Schema } from "effect"
import { createHash } from "node:crypto"
import { lstat, mkdir, mkdtemp, readlink, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, relative, resolve } from "node:path"
import { Entrypoints } from "./entrypoints.js"

export const root = join(import.meta.dir, "../../..")

const brainSource = "packages/brain/src/process/main.ts"

// oxlint-disable-next-line ren/no-comments -- Follows imports at any depth. A file that no entry point imports never reaches the image, so its change never rebuilds the template.
export const sources = async (
  repository: string,
  files: ReadonlyArray<string> = [brainSource, Entrypoints.executor],
) => {
  const build = await Bun.build({
    entrypoints: files.map((file) => join(repository, file)),
    target: "bun",
    metafile: true,
    plugins: [
      {
        name: "npm",
        setup: (builder) => {
          builder.onResolve({ filter: /^(?!@ren\/)[^./]/ }, (args) => ({ path: args.path, external: true }))
        },
      },
    ],
  })
  return Object.keys(build.metafile?.inputs ?? {})
    .map((file) => relative(repository, resolve(file)))
    .filter((file) => /^packages\/[^/]+\/src\//.test(file))
    .toSorted()
}

export const hash = (entries: ReadonlyArray<{ readonly path: string; readonly content: Uint8Array }>) =>
  entries
    .toSorted((left, right) => (left.path < right.path ? -1 : 1))
    .reduce(
      (digest, entry) => digest.update(entry.path).update("\0").update(entry.content).update("\0"),
      createHash("sha256"),
    )
    .digest("hex")
    .slice(0, 16)

const strings = Schema.Record(Schema.String, Schema.String)

const Root = Schema.Struct({
  name: Schema.String,
  private: Schema.Boolean,
  type: Schema.String,
  workspaces: Schema.Struct({ catalog: strings }),
  overrides: Schema.optionalKey(strings),
  patchedDependencies: Schema.optionalKey(strings),
})

const Package = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  type: Schema.String,
  exports: Schema.optionalKey(strings),
  dependencies: Schema.optionalKey(strings),
})

const Lockfile = Schema.Struct({
  packages: Schema.Record(Schema.String, Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Json])),
})

const manifestIn = async <A>(folder: string, schema: Schema.Codec<A, unknown>) =>
  Schema.decodeUnknownSync(schema)(await Bun.file(join(folder, "package.json")).json())

const lockedIn = async (folder: string) =>
  Object.values(
    Schema.decodeUnknownSync(Lockfile)(Bun.JSONC.parse(await Bun.file(join(folder, "bun.lock")).text())).packages,
  ).map((entry) => entry[0])

// oxlint-disable-next-line ren/no-comments -- A workspace of its own with only the packages of `files`, the code that a machine runs. In Ren's whole workspace, Bun also installs an optional peer that any other package brings: the mobile app's expo-sqlite is one of drizzle-orm's, and with it came Expo and React Native. A lockfile of the whole workspace is not frozen for a part of it, so the versions are compared instead.
export const installDependencies = async (
  repository: string,
  files: ReadonlyArray<string>,
  out: string,
  cpu: "x64" | "arm64",
) => {
  const packages = [...new Set(files.map((file) => file.split("/").slice(0, 2).join("/")))].toSorted()
  const root = await manifestIn(repository, Root)
  const writeManifest = (folder: string, manifest: object) =>
    Bun.write(join(out, folder, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`)
  await writeManifest("", { ...root, workspaces: { packages, catalog: root.workspaces.catalog } })
  await Promise.all([
    ...packages.map(async (folder) => writeManifest(folder, await manifestIn(join(repository, folder), Package))),
    ...["bun.lock", "bunfig.toml", ...Object.values(root.patchedDependencies ?? {})].map((file) =>
      Bun.write(join(out, file), Bun.file(join(repository, file))),
    ),
  ])
  await Bun.$`bun install --omit dev --ignore-scripts --os linux --cpu ${cpu} --libc glibc`.cwd(out).quiet()
  const known = new Set(await lockedIn(repository))
  const unknown = (await lockedIn(out)).filter((version) => !known.has(version))
  if (unknown.length > 0) throw new Error(`Not the versions of the repository's bun.lock: ${unknown.join(", ")}`)
  // oxlint-disable-next-line ren/no-comments -- Bun links a different set of peers' bins on each install, which changes the installed versions. A machine runs no package scripts, so it needs none.
  await Bun.$`find . -type d -path "*/node_modules/.bin" -prune -exec rm -rf {} +`.cwd(out).quiet()
  await Promise.all(["bun.lock", "bunfig.toml"].map((file) => rm(join(out, file))))
  await writeManifest("", { name: root.name, private: root.private, type: root.type })
}

const archive = async (tree: string, out: string, kind: Bundle.Kind, version: string) => {
  const file = join(out, Bundle.keyOf({ kind, version }))
  await mkdir(dirname(file), { recursive: true })
  await Bun.$`tar -czf ${file} -C ${tree} .`.quiet()
  const sha256 = createHash("sha256")
    .update(await Bun.file(file).bytes())
    .digest("hex")
  return { kind, version, sha256 }
}

// oxlint-disable-next-line ren/no-comments -- The version of a tree is the hash of every path in it with the hash of its bytes, or a link's target. A few files at a time: the tree has about 40,000 files. A glob, because Bun's recursive readdir also lists what is behind each link to a folder.
export const versionOf = async (tree: string) => {
  const paths = await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: tree, dot: true, onlyFiles: false }))
  const read = async (path: string) => {
    const file = join(tree, path)
    const found = await lstat(file)
    if (found.isDirectory()) return []
    const content = found.isSymbolicLink()
      ? await readlink(file)
      : new Bun.CryptoHasher("sha256").update(await Bun.file(file).bytes()).digest("hex")
    return [{ path, content: new TextEncoder().encode(content) }]
  }
  return hash(
    (
      await Effect.runPromise(Effect.forEach(paths, (path) => Effect.promise(() => read(path)), { concurrency: 16 }))
    ).flat(),
  )
}

// oxlint-disable-next-line ren/no-comments -- Builds the three bundles into out as the deploy stores them under the bucket's bundles/ folder, with current.json. The dependencies are the install for the machines' platform, so their version changes only when what the machines run changes, not with each lockfile change (bun.lock changed 92 times in 30 days). A machine copies the dependencies' tree and unpacks a source bundle into the copy.
// oxlint-disable-next-line ren/no-comments -- E2B machines are x64; a self-hosted image uses its host's CPU.
export const build = async (repository: string, out: string, options: { readonly cpu?: "x64" | "arm64" } = {}) => {
  await mkdir(out, { recursive: true })
  const work = await mkdtemp(join(tmpdir(), "ren-bundles-"))
  const files = {
    brain: await sources(repository, [brainSource]),
    executor: await sources(repository, [Entrypoints.executor]),
  }
  const dependencies = join(work, "dependencies")
  await installDependencies(repository, [...files.brain, ...files.executor], dependencies, options.cpu ?? "x64")
  const sourcesOf = async (kind: "brain" | "executor") => {
    const tree = join(work, kind)
    const entries = await Promise.all(
      files[kind].map(async (path) => ({ path, content: await Bun.file(join(repository, path)).bytes() })),
    )
    if (kind === "brain")
      entries.push({
        path: Entrypoints.brain,
        content: new TextEncoder().encode(`import "${relative(dirname(Entrypoints.brain), brainSource)}"\n`),
      })
    await Promise.all(entries.map((entry) => Bun.write(join(tree, entry.path), entry.content)))
    return archive(tree, out, kind, hash(entries))
  }
  const bundles = [
    await archive(dependencies, out, "dependencies", await versionOf(dependencies)),
    await sourcesOf("brain"),
    await sourcesOf("executor"),
  ]
  await rm(work, { recursive: true, force: true })
  const manifest = Schema.encodeSync(Bundle.Manifest)({ bundles })
  await Bun.write(join(out, Bundle.manifestKey), JSON.stringify(manifest, null, 2))
  return manifest
}

if (import.meta.main) {
  const out = process.argv[2]
  if (!out) {
    process.stderr.write("usage: bun machine/bundle.ts <output directory>\n")
    process.exit(1)
  }
  process.stdout.write(`${JSON.stringify(await build(root, out), null, 2)}\n`)
}
