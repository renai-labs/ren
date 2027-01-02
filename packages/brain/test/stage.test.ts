import { afterAll, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { Stage } from "../e2b/stage.js"
import { BundleBuild } from "../machine/bundle.js"

const work = await mkdtemp(join(tmpdir(), "ren-stage-"))

afterAll(() => rm(work, { recursive: true, force: true }))

const setup = { tools: "full", size: { cpuCount: 2, memoryMB: 2048 } } as const

test("only the candidate that passed smoke may replace a broken tag, and only while both still name the same builds", () => {
  const current = { tag: "a000000000000000", buildId: "broken" }
  const candidate = { tag: `ren-candidate-${crypto.randomUUID()}`, buildId: "replacement" }
  const checked = { version: current.tag, previous: current.buildId, candidate, passed: true }
  const tags = [current, candidate]
  expect(Stage.canPromote(tags, checked)).toBe(true)
  expect(Stage.canPromote(tags, { ...checked, passed: false })).toBe(false)
  expect(Stage.canPromote([current], checked)).toBe(false)
  expect(Stage.canPromote([current, { ...candidate, buildId: "other" }], checked)).toBe(false)
  expect(Stage.canPromote([{ ...current, buildId: "other" }, candidate], checked)).toBe(false)
  expect(Stage.canPromote([candidate], { ...checked, previous: undefined })).toBe(true)
})

test("cleanup after an interruption only selects old staging tags and bounds one pass", () => {
  const now = Date.UTC(2026, 1, 3)
  const old = Array.from({ length: 12 }, () => ({
    tag: `ren-candidate-${crypto.randomUUID()}`,
    createdAt: new Date(0),
  }))
  const tags = [
    { tag: "ren-candidate-manual", createdAt: new Date(0) },
    { tag: "a000000000000000", createdAt: new Date(0) },
    { tag: `ren-candidate-${crypto.randomUUID()}`, createdAt: new Date(now) },
    ...old,
  ]
  expect(Stage.abandoned(tags, now)).toEqual(old.slice(0, 10).map((tag) => tag.tag))
})

test("a template is reused only while it holds a working copy of each big part at its current version", async () => {
  const code = join(work, "code")
  const version = "a000000000000000"
  const starter = join(code, "starter", version)
  const claude = join(code, "claude", version)
  const dependencies = join(code, "dependencies", version)
  await Bun.$`mkdir -p ${starter} ${claude} ${dependencies}/node_modules`.quiet()
  await Bun.$`touch ${starter}/.ready ${dependencies}/.ready ${claude}/.ready`.quiet()
  await Bun.$`cp /bin/sh ${claude}/claude`.quiet()
  const current = [
    { kind: "starter", version },
    { kind: "dependencies", version },
    { kind: "claude", version },
    { kind: "brain", version: "b000000000000000" },
  ] as const
  const check = (parts: Parameters<typeof Stage.seedChecks>[0] = current) =>
    Bun.$`sh -c ${Stage.seedChecks(parts)}`.cwd(code).quiet().nothrow()
  expect((await check()).exitCode).not.toBe(0)
  await Bun.write(join(starter, "start.js"), "console.log('ready')")
  await Bun.$`cp /bin/sh ${starter}/iron-proxy`.quiet()
  expect((await check()).exitCode).toBe(0)
  const outdated = await Promise.all(
    (["starter", "dependencies", "claude"] as const).map(
      async (kind) =>
        (await check(current.map((part) => (part.kind === kind ? { kind, version: "c000000000000000" } : part))))
          .exitCode,
    ),
  )
  expect(outdated).not.toContain(0)
  await rm(join(dependencies, ".ready"))
  expect((await check()).exitCode).not.toBe(0)
})

const versionWith = async (name: string, file: string, change: (text: string) => string) => {
  const repository = join(work, name)
  await Bun.$`mkdir -p ${join(repository, "packages/brain")} ${join(repository, "repos/iron-proxy/internal")}`.quiet()
  await Promise.all(
    ["package.json", "bun.lock", "packages/brain/machine", "packages/brain/e2b", "repos/iron-proxy/internal/ren"].map(
      (path) => Bun.$`cp -R ${join(BundleBuild.root, path)} ${dirname(join(repository, path))}`.quiet(),
    ),
  )
  const before = await Bun.file(join(repository, file)).text()
  const after = change(before)
  expect(after).not.toBe(before)
  await Bun.write(join(repository, file), after)
  return (await Stage.imageOf(repository, setup)).version
}

const commented = (text: string) => `${text}\n# changed\n`

test.each([
  ["an npm package", "package.json", (text: string) => text.replace(/("@opencode\/core": )"[^"]+"/u, '$1"99.0.0"')],
  ["the lockfile", "bun.lock", (text: string) => text.replaceAll("@opencode/core@", "@opencode/core@99.")],
  ["start.ts", "packages/brain/machine/start.ts", (text: string) => `${text}\n// changed\n`],
  ["the forwarder", "repos/iron-proxy/internal/ren/forward.go", (text: string) => `${text}\n// changed\n`],
] as const)("a change of %s keeps the template, because machines download it", async (name, file, change) => {
  expect(await versionWith(name.replaceAll(" ", "-"), file, change)).toBe(
    (await Stage.imageOf(BundleBuild.root, setup)).version,
  )
})

test.each([
  ["e2b.Dockerfile", "packages/brain/e2b/e2b.Dockerfile", commented],
  ["e2b.tools.Dockerfile", "packages/brain/e2b/e2b.tools.Dockerfile", commented],
  ["start.sh", "packages/brain/machine/start.sh", commented],
  ["Bun", "package.json", (text: string) => text.replace(/"bun@[^"]+"/u, '"bun@99.0.0"')],
] as const)("a change of %s gives a new template", async (name, file, change) => {
  expect(await versionWith(name, file, change)).not.toBe((await Stage.imageOf(BundleBuild.root, setup)).version)
})

test("another size gives a new template", async () => {
  const bigger = await Stage.imageOf(BundleBuild.root, { ...setup, size: { cpuCount: 4, memoryMB: 2048 } })
  expect(bigger.version).not.toBe((await Stage.imageOf(BundleBuild.root, setup)).version)
})

test("each COPY in the E2B Dockerfiles names one source: the E2B SDK copies only the first", async () => {
  const lines = await Promise.all(
    ["e2b.Dockerfile", "e2b.tools.Dockerfile"].map(async (file) =>
      (await Bun.file(`${import.meta.dir}/../e2b/${file}`).text())
        .split("\n")
        .filter((line) => /^(COPY|ADD) /.test(line)),
    ),
  )
  expect(
    lines.flat().filter(
      (line) =>
        line
          .replaceAll(/--\S+\s+/g, "")
          .trim()
          .split(/\s+/).length > 3,
    ),
  ).toEqual([])
})
