import { describe, expect } from "bun:test"
import { Bundle } from "@ren/schema/bundle"
import { ConfigProvider, Context, Effect, Layer, Option } from "effect"
import { Bundles } from "../src/bundles.js"
import { TestBundles } from "./lib/bundles.js"
import { testEffect } from "./lib/effect.js"

const it = testEffect(Layer.empty)

const bundlesWith = Effect.fnUntraced(function* (config: Readonly<Record<string, string>>) {
  const context = yield* Layer.build(
    Bundles.layer.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(config)))),
  )
  return Context.get(context, Bundles.Service)
})

describe("Bundles", () => {
  it.live("a rollback keeps both readers on verified legacy downloads until a later forward publication", () =>
    Effect.gen(function* () {
      const bucket = yield* TestBundles.bucket
      const reader = yield* bundlesWith(bucket.config)
      const bundles = Bundle.legacy.map((kind) => ({ kind, version: "1".repeat(16), sha256: "a".repeat(64) }))
      const parts = Bundle.kinds.map((kind) => ({ kind, version: "2".repeat(16), sha256: "b".repeat(64) }))
      const repaired = Bundle.kinds.map((kind) => ({ kind, version: "3".repeat(16), sha256: "c".repeat(64) }))
      const legacyServer = {
        revision: 5,
        sha256: new Bun.CryptoHasher("sha256").update(JSON.stringify(bundles)).digest("hex"),
      }
      const rollback = { parts, partsRun: 17, legacyRun: 18, legacyServer }
      const put = (document: object) => bucket.put(Bundle.manifestKey, JSON.stringify(document))
      yield* put({ ...rollback, bundles })
      expect(yield* reader.current).toEqual(Option.some(bundles))
      expect(yield* reader.legacy).toEqual(Option.some(bundles))
      yield* Effect.forEach(
        [
          rollback,
          { ...rollback, bundles, legacyServer: { ...legacyServer, sha256: "0".repeat(64) } },
          { parts, bundles, legacyRun: 18 },
          { partsRun: 19, bundles },
        ],
        (document) =>
          Effect.gen(function* () {
            yield* put(document)
            expect((yield* Effect.flip(reader.current))._tag).toBe("MachineProvider.Failed")
          }),
      )
      yield* put({ ...rollback, bundles, parts: repaired, partsRun: 19 })
      expect(yield* reader.current).toEqual(Option.some(repaired))
      expect(yield* reader.legacy).toEqual(Option.some(bundles))
    }),
  )

  it.live("a Ren with no bundle bucket has no current bundles, so its machines run the code they hold", () =>
    Effect.gen(function* () {
      const bundles = yield* bundlesWith({})
      expect(yield* bundles.current).toEqual(Option.none())
    }),
  )

  it.live("a configured bucket without current.json fails both release reads", () =>
    Effect.gen(function* () {
      const bucket = yield* TestBundles.bucket
      const bundles = yield* bundlesWith(bucket.config)
      for (const read of [bundles.current, bundles.legacy])
        expect(yield* Effect.flip(read)).toMatchObject({
          _tag: "MachineProvider.Failed",
          message: expect.stringContaining("current.json"),
        })
    }),
  )

  it.live("until a deploy writes `parts` for the first time, the current bundles are the old list", () =>
    Effect.gen(function* () {
      const bucket = yield* TestBundles.bucket
      const old = [
        { kind: "dependencies", version: "d000000000000001", sha256: "a".repeat(64) },
        { kind: "brain", version: "b000000000000001", sha256: "b".repeat(64) },
        { kind: "executor", version: "e000000000000001", sha256: "e".repeat(64) },
      ] as const
      yield* bucket.put(Bundle.manifestKey, JSON.stringify({ bundles: old }))
      const bundles = yield* bundlesWith(bucket.config)
      expect(yield* bundles.current).toEqual(Option.some(old))
    }),
  )

  it.live("a deployment that never had the old list gives the current parts to a machine on an older image too", () =>
    Effect.gen(function* () {
      const bucket = yield* TestBundles.bucket
      const parts = Bundle.kinds.map((kind) => ({ kind, version: "1".repeat(16), sha256: "1".repeat(64) }))
      yield* bucket.publish(parts)
      expect(yield* (yield* bundlesWith(bucket.config)).legacy).toEqual(Option.some(parts))
    }),
  )

  it.live("a malformed, partial or duplicate parts list never falls back to the frozen release", () =>
    Effect.gen(function* () {
      const bucket = yield* TestBundles.bucket
      const bundles = yield* bundlesWith(bucket.config)
      const all = Bundle.kinds.map((kind) => ({ kind, version: "1".repeat(16), sha256: "1".repeat(64) }))
      const old = all.filter((part) => part.kind !== "starter" && part.kind !== "claude")
      yield* Effect.forEach([null, [], old, all.slice(1), [...all, ...old], [...all, { kind: "bad" }]], (parts) =>
        Effect.gen(function* () {
          yield* bucket.put(Bundle.manifestKey, JSON.stringify({ bundles: old, parts }))
          expect(yield* Effect.flip(bundles.current)).toMatchObject({
            _tag: "MachineProvider.Failed",
            message: expect.stringContaining("current.json"),
          })
        }),
      )
    }),
  )

  it.live(
    "the current bundles are the ones the deploy published; each download link fetches its archive, with the folder it unpacks into",
    () =>
      Effect.gen(function* () {
        const bucket = yield* TestBundles.bucket
        const archives = {
          starter: "start",
          dependencies: "deps",
          claude: "claude",
          brain: "brain",
          executor: "executor",
        } as const
        const published = Bundle.kinds.map((kind, index) => ({
          kind,
          version: `${index}`.repeat(16),
          sha256: new Bun.CryptoHasher("sha256").update(archives[kind]).digest("hex"),
        }))
        yield* Effect.forEach(published, (bundle) => bucket.put(Bundle.keyOf(bundle), archives[bundle.kind]))
        yield* bucket.publish(published)
        const bundles = yield* bundlesWith(bucket.config)
        expect(yield* bundles.current).toEqual(Option.some(published))
        const downloads = yield* bundles.downloads(published)
        const fetched = yield* Effect.promise(() =>
          Promise.all(downloads.map((download) => fetch(download.url).then((response) => response.text()))),
        )
        expect({ fetched, trees: downloads.map((download) => download.tree) }).toEqual({
          fetched: ["start", "deps", "claude", "brain", "executor"],
          trees: [
            "0000000000000000",
            "1111111111111111",
            "2222222222222222",
            "3333333333333333-1111111111111111",
            "4444444444444444-1111111111111111",
          ],
        })
        expect([...new Set(downloads.map((download) => new URL(download.url).hostname))]).toEqual(
          Option.toArray(bundles.host),
        )
      }),
  )
})
