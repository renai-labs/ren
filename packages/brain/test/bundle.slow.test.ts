import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { Bundle } from "@ren/schema/bundle"
import { Schema } from "effect"
import { BundleBuild } from "../machine/bundle.js"

const out = await mkdtemp(join(tmpdir(), "ren-bundle-test-"))
const listed = new Map<Bundle.Kind, ReadonlyArray<string>>()
const versions = new Map<Bundle.Kind, string>()

const filesOf = (kind: Bundle.Kind) => listed.get(kind) ?? []

beforeAll(async () => {
  // oxlint-disable-next-line ren/no-comments -- The caller's build settings must not reach the tools that produce the downloads. There is no vendor directory in this module.
  const result = await Bun.$`bun machine/bundle.ts ${out}`.env({ ...Bun.env, GOFLAGS: "-mod=vendor" }).text()
  const manifest = Schema.decodeUnknownSync(Schema.fromJsonString(Bundle.Manifest))(result)
  for (const part of manifest.parts) {
    versions.set(part.kind, part.version)
    // oxlint-disable-next-line no-await-in-loop -- one big archive at a time
    listed.set(part.kind, (await Bun.$`tar -tzf ${join(out, Bundle.keyOf(part))}`.text()).trim().split("\n"))
  }
}, 300_000)

// oxlint-disable-next-line ren/no-comments -- Go makes what it downloads read-only, and the runner could not delete this test's home with it.
afterAll(async () => {
  await rm(out, { recursive: true, force: true })
  if (process.env.REN_TEST_HOME_ROOT) await Bun.$`chmod -R u+w ${join(process.env.HOME ?? "", "go")}`.nothrow().quiet()
}, 60_000)

test("the dependencies bundle has the packages that the brain and the executor use, and none that only another part of Ren brings, such as the mobile app", () => {
  const has = (name: string) => filesOf("dependencies").some((path) => path.includes(`/node_modules/${name}/`))
  expect(["@opencode/core", "drizzle-orm", "effect"].filter((name) => !has(name))).toEqual([])
  expect(["expo", "expo-sqlite", "react-native", "react"].filter(has)).toEqual([])
})

test("a new version of a package that only the mobile app uses gives the same dependencies bundle", async () => {
  const repository = join(out, "repository")
  const upgraded = async (file: string) => {
    const before = await Bun.file(join(BundleBuild.root, file)).text()
    const after = before
      .replaceAll(/("expo-sqlite": )"[^"]+"/gu, '$1"58.0.1"')
      .replaceAll(/"expo-sqlite@[^"]+"/gu, '"expo-sqlite@58.0.1"')
    expect(after).not.toBe(before)
    await Bun.write(join(repository, file), after)
  }
  await Promise.all([
    upgraded("package.json"),
    upgraded("bun.lock"),
    ...["bunfig.toml", "patches"].map((path) => Bun.$`cp -R ${join(BundleBuild.root, path)} ${repository}`.quiet()),
    ...(await Array.fromAsync(new Bun.Glob("packages/*/package.json").scan({ cwd: BundleBuild.root }))).map((path) =>
      Bun.write(join(repository, path), Bun.file(join(BundleBuild.root, path))),
    ),
  ])
  const installed = await BundleBuild.installDependencies(
    repository,
    await BundleBuild.sources(BundleBuild.root),
    join(out, "installed"),
    "x64",
  )
  expect(await BundleBuild.versionOf(installed.dependencies)).toBe(versions.get("dependencies") ?? "")
}, 120_000)

test("the dependencies bundle has no bin links, because bun links a different set of them on each install", () => {
  expect(filesOf("dependencies").filter((path) => path.includes("/.bin/"))).toEqual([])
})

test("claude is a part of its own, for the glibc of the machines, and the dependencies have no link to it", () => {
  expect(filesOf("claude")).toContain("./claude")
  expect(filesOf("dependencies").filter((path) => path.includes("claude-agent-sdk-linux"))).toEqual([])
})

test("the starter has start.js and the forwarder", () => {
  expect(filesOf("starter").toSorted()).toEqual(["./", "./iron-proxy", "./start.js"])
})

test("the brain bundle has the file that every start.js runs, and it starts the brain's program", async () => {
  const unpacked = join(out, "unpacked")
  await mkdir(unpacked)
  await Bun.$`tar -xzf ${join(out, Bundle.keyOf({ kind: "brain", version: versions.get("brain") ?? "" }))} -C ${unpacked}`.quiet()
  const entry = join(unpacked, "packages/cell/src/bun.ts")
  const imported = /^import "(.+)"$/mu.exec(await Bun.file(entry).text())?.at(1)
  if (!imported) throw new Error("the entry imports nothing")
  expect(await Bun.file(join(dirname(entry), imported)).text()).toContain("Bun.serve(")
})
