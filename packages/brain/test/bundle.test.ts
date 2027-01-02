import { expect, test } from "bun:test"
import { BundleBuild } from "../machine/bundle.js"

test("the staged sources are the workspace files the brain and its hand import, at any depth, and no others", async () => {
  const sources = await BundleBuild.sources(BundleBuild.root)
  expect([
    sources.includes("packages/hand-api/src/hand-token.ts"),
    sources.includes("packages/schema/src/signature.ts"),
    sources.includes("packages/schema/src/infra.ts"),
    sources.every((file) => /^packages\/[^/]+\/src\//.test(file)),
  ]).toEqual([true, true, false, true])
})

test("the starter has only the schemas of the bundles and of the template steps, so a new model or a change of the API does not build the image again", async () => {
  const sources = await BundleBuild.sources(BundleBuild.root, ["packages/brain/machine/start.ts"])
  expect(sources.filter((path) => path.startsWith("packages/schema/"))).toEqual([
    "packages/schema/src/bundle.ts",
    "packages/schema/src/packages.ts",
  ])
})

test("a changed staged file changes the hash, and the same files give the same hash", () => {
  const files = [
    { path: "packages/brain/src/a.ts", content: new TextEncoder().encode("one") },
    { path: "packages/brain/src/b.ts", content: new TextEncoder().encode("two") },
  ]
  const changed = [files[0], { path: "packages/brain/src/b.ts", content: new TextEncoder().encode("three") }].flatMap(
    (file) => (file ? [file] : []),
  )
  expect([
    BundleBuild.hash(files) === BundleBuild.hash(files.toReversed()),
    BundleBuild.hash(files) === BundleBuild.hash(changed),
  ]).toEqual([true, false])
})
