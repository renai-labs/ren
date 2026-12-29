import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { Bundle } from "@ren/schema/bundle"
import { BundleBuild } from "../machine/bundle.js"

const out = await mkdtemp(join(tmpdir(), "ren-bundle-test-"))
const state = { listed: new Array<string>(), brain: "", dependencies: "" }

beforeAll(async () => {
  const manifest = await BundleBuild.build(BundleBuild.root, out)
  const dependencies = manifest.bundles.find((bundle) => bundle.kind === "dependencies")
  if (!dependencies) throw new Error("no dependencies bundle")
  state.dependencies = dependencies.version
  state.listed = (await Bun.$`tar -tzf ${join(out, Bundle.keyOf(dependencies))}`.text()).split("\n")
  const brain = manifest.bundles.find((bundle) => bundle.kind === "brain")
  if (!brain) throw new Error("no brain bundle")
  state.brain = join(out, "unpacked")
  await mkdir(state.brain)
  await Bun.$`tar -xzf ${join(out, Bundle.keyOf(brain))} -C ${state.brain}`.quiet()
}, 300_000)

afterAll(() => rm(out, { recursive: true, force: true }), 60_000)

test("the dependencies bundle has the packages that the brain and the executor use, and none that only another part of Ren brings, such as the mobile app", () => {
  const has = (name: string) => state.listed.some((path) => path.includes(`/node_modules/${name}/`))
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
  const installed = join(out, "installed")
  await BundleBuild.installDependencies(repository, await BundleBuild.sources(BundleBuild.root), installed, "x64")
  expect(await BundleBuild.versionOf(installed)).toBe(state.dependencies)
}, 120_000)

test("the dependencies bundle has no bin links, because bun links a different set of them on each install", () => {
  expect(state.listed.filter((path) => path.includes("/.bin/"))).toEqual([])
})

test("the dependencies bundle has the glibc claude program and not the musl one, because the machines run glibc", () => {
  expect([
    state.listed.some((path) => path.endsWith("/@anthropic-ai/claude-agent-sdk-linux-x64/claude")),
    state.listed.some((path) => path.includes("claude-agent-sdk-linux-x64-musl")),
  ]).toEqual([true, false])
})

test("the brain bundle has the file that the start.js of every image runs, and it starts the brain's program", async () => {
  const entry = join(state.brain, "packages/cell/src/bun.ts")
  const imported = /^import "(.+)"$/mu.exec(await Bun.file(entry).text())?.at(1)
  if (!imported) throw new Error("the entry imports nothing")
  expect(await Bun.file(join(dirname(entry), imported)).text()).toContain("Bun.serve(")
})
