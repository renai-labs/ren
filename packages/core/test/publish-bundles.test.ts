import { expect, test } from "bun:test"
import { Bundle } from "@ren/schema/bundle"
import { ConfigProvider, Effect, FileSystem, Layer, Option, Path, Schema } from "effect"
import { BunServices } from "@effect/platform-bun"
import { join } from "node:path"
import { PublishBundles } from "../script/publish-bundles.js"
import { Bundles } from "../src/bundles.js"
import { PublishDevicePrograms } from "../script/publish-device-programs.js"
import { TestBundles } from "./lib/bundles.js"
import { testEffect } from "./lib/effect.js"

const it = testEffect(BunServices.layer)

const sha256Of = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex")

const part = <Kind extends Bundle.Kind>(kind: Kind, version: string, content: string) => ({
  kind,
  version: version.padEnd(16, "0"),
  sha256: sha256Of(content),
})

// oxlint-disable-next-line ren/no-comments -- A folder as machine/bundle.ts leaves it.
const built = Effect.fnUntraced(function* (changes: ReadonlyArray<readonly [Bundle.Info, string]>) {
  const changed = new Map(changes.map((entry) => [entry[0].kind, entry]))
  const parts = Bundle.kinds.map((kind) => changed.get(kind) ?? ([part(kind, "a0", kind), kind] as const))
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const out = yield* fs.makeTempDirectoryScoped()
  yield* Effect.forEach(parts, (each) =>
    Effect.promise(() => Bun.write(path.join(out, Bundle.keyOf(each[0])), each[1])),
  )
  yield* fs.writeFileString(
    path.join(out, Bundle.manifestKey),
    Schema.encodeSync(Schema.fromJsonString(Bundle.Manifest))({ parts: parts.map((each) => each[0]) }),
  )
  return out
})

const image = "a".repeat(40)
const successor = "b".repeat(40)

const publish = (
  out: string,
  config: Readonly<Record<string, string>>,
  run = 1,
  options: { readonly initial?: boolean; readonly sha?: string } = {},
) =>
  Effect.gen(function* () {
    if (options.initial) yield* PublishBundles.prepare("initial")
    return yield* PublishBundles.publish(out)
  }).pipe(
    Effect.scoped,
    Effect.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          ...config,
          GITHUB_RUN_NUMBER: String(run),
          GITHUB_SHA: options.sha ?? image,
          BUNDLE_INSTALL_FROM: "bootstrap",
        }),
      ),
    ),
  )

const currentIn = (bucket: { readonly text: (key: string) => Effect.Effect<string | undefined> }) =>
  Effect.map(bucket.text(Bundle.manifestKey), (text) =>
    Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))(text),
  )

// oxlint-disable-next-line ren/no-comments -- The form of current.json before `parts`, as a server of that time decodes it.
const OldManifest = Schema.fromJsonString(
  Schema.Struct({
    bundles: Schema.Array(
      Schema.Struct({
        kind: Schema.Literals(["dependencies", "brain", "executor"]),
        version: Schema.String,
        sha256: Schema.String,
      }),
    ),
  }),
)

const old = [
  part("dependencies", "d1", "old deps"),
  part("brain", "b1", "old brain"),
  part("executor", "e1", "executor"),
]

const inRun =
  (config: Readonly<Record<string, string>>, run: number) =>
  <A, E, R>(step: Effect.Effect<A, E, R>) =>
    step.pipe(
      Effect.scoped,
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ ...config, GITHUB_RUN_NUMBER: String(run) }))),
    )

const prepare = (config: Readonly<Record<string, string>>, mode: "forward" | "server" = "forward", run = 1) =>
  PublishBundles.prepare(mode, 7).pipe(inRun(config, run))

test("only an absent manifest at bootstrap can start without a machine release", () => {
  const read = (text: string | undefined, mode: "initial" | "forward" | "server") =>
    Effect.runSync(PublishBundles.release(text, mode, 1).pipe(Effect.result))._tag
  expect(read(undefined, "initial")).toBe("Success")
  expect(read(undefined, "forward")).toBe("Failure")
  expect(read(undefined, "server")).toBe("Failure")
  for (const mode of ["initial", "forward", "server"] as const) {
    expect(read("{}", mode)).toBe("Failure")
    expect(read(JSON.stringify({ devicePrograms: [] }), mode)).toBe("Failure")
  }
  expect(read(JSON.stringify({ bundles: old }), "server")).toBe("Failure")
  expect(read(JSON.stringify({ bundles: old }), "forward")).toBe("Success")
  expect(read(JSON.stringify({ parts: Bundle.kinds.map((kind) => part(kind, "a0", kind)) }), "server")).toBe("Success")
})

test("rollback uses the original revision and frozen bundles, then a newer release can go forward", () => {
  const before = { bundles: old, devicePrograms: ["another job"] }
  const read = (document: object, mode: "forward" | "server" | "legacy", run: number) =>
    Effect.runSync(PublishBundles.release(JSON.stringify(document), mode, run))
  const first = read(before, "forward", 1)
  expect(() => Effect.runSync(PublishBundles.freeze(first.stored, "forward"))).toThrow()
  const saved = Effect.runSync(PublishBundles.freeze(first.stored, "forward", 7))
  const pending = { ...before, ...saved }
  expect(Effect.runSync(PublishBundles.freeze(read(pending, "forward", 2).stored, "forward", 8))).toEqual({})
  const parts = Bundle.kinds.map((kind) => part(kind, "a0", kind))
  const upgraded = { ...pending, parts, partsRun: 2 }
  const rollback = read(upgraded, "legacy", 3)
  expect(rollback.stored.legacyServer?.revision).toBe(7)
  const rolled = { ...upgraded, legacyRun: 3 }
  expect(Schema.decodeUnknownSync(OldManifest)(JSON.stringify(rolled)).bundles).toEqual(old)
  expect(rolled.parts).toEqual(parts)
  expect(rolled.devicePrograms).toEqual(before.devicePrograms)
  expect(read(rolled, "legacy", 3).stored.legacyServer?.revision).toBe(7)
  expect(() => read(rolled, "forward", 2)).toThrow()
  expect(() => read(rolled, "forward", 3)).toThrow()
  expect(() => read(rolled, "server", 4)).toThrow()
  expect(read(rolled, "forward", 4).stored.parts).toEqual(parts)
  const resumed = { ...rolled, partsRun: 4 }
  expect(read(resumed, "server", 5).stored.parts).toEqual(parts)
  expect(() => read(resumed, "legacy", 3)).toThrow()
  expect(() => read(resumed, "legacy", 4)).toThrow()
  expect(() =>
    read({ ...resumed, bundles: [part("dependencies", "d2", "other"), ...old.slice(1)] }, "legacy", 5),
  ).toThrow()
  expect(() => read(before, "legacy", 5)).toThrow()
  expect(() => read({ parts }, "legacy", 5)).toThrow()
})

it.live("a newer main can finish an interrupted initial install only from the recorded images", () =>
  Effect.gen(function* () {
    const bucket = yield* TestBundles.bucket
    const install = (mode: "forward" | "initial", run: number, from: string, to: string) =>
      PublishBundles.prepare(mode).pipe(
        Effect.scoped,
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              ...bucket.config,
              GITHUB_RUN_NUMBER: String(run),
              GITHUB_SHA: to,
              BUNDLE_INSTALL_FROM: from,
            }),
          ),
        ),
      )
    const out = yield* built([])
    expect((yield* prepare(bucket.config).pipe(Effect.result))._tag).toBe("Failure")
    expect((yield* install("initial", 1, image, successor).pipe(Effect.result))._tag).toBe("Failure")
    yield* install("initial", 1, "bootstrap", image)
    yield* install("initial", 1, image, image)
    expect(yield* currentIn(bucket)).toEqual({ pendingInstall: { run: 1, from: "bootstrap", to: image } })
    expect((yield* install("forward", 2, "c".repeat(40), successor).pipe(Effect.result))._tag).toBe("Failure")
    expect((yield* install("initial", 1, image, successor).pipe(Effect.result))._tag).toBe("Failure")
    expect((yield* prepare(bucket.config, "server", 2).pipe(Effect.result))._tag).toBe("Failure")
    expect((yield* publish(out, bucket.config, 2, { sha: successor }).pipe(Effect.result))._tag).toBe("Failure")
    yield* install("forward", 2, image, successor)
    yield* install("initial", 2, successor, successor)
    expect((yield* publish(out, bucket.config, 1).pipe(Effect.result))._tag).toBe("Failure")
    expect((yield* publish(out, bucket.config, 2).pipe(Effect.result))._tag).toBe("Failure")
    const parts = yield* publish(out, bucket.config, 2, { sha: successor })
    expect(yield* currentIn(bucket)).toEqual({ parts, partsRun: 2 })
    yield* prepare(bucket.config, "server", 3)
    expect((yield* install("initial", 3, successor, image).pipe(Effect.result))._tag).toBe("Failure")
  }),
)

it.live("an incomplete or duplicate legacy list stops the rollout", () =>
  Effect.gen(function* () {
    const bucket = yield* TestBundles.bucket
    yield* bucket.put(Bundle.keyOf(part("executor", "e1", "executor")), "executor")
    yield* bucket.put(Bundle.keyOf(part("brain", "b1", "old brain")), "old brain")
    yield* bucket.put(Bundle.manifestKey, JSON.stringify({ bundles: old.slice(1) }))
    expect((yield* prepare(bucket.config).pipe(Effect.result))._tag).toBe("Failure")
    yield* bucket.put(Bundle.manifestKey, JSON.stringify({ bundles: [...old.slice(1), old[1]] }))
    expect((yield* prepare(bucket.config).pipe(Effect.result))._tag).toBe("Failure")
  }),
)

it.live("a missing or corrupt legacy archive that the new version does not use blocks publication and rollout", () =>
  Effect.gen(function* () {
    const bucket = yield* TestBundles.bucket
    yield* bucket.put(Bundle.keyOf(part("executor", "e1", "executor")), "executor")
    yield* bucket.put(Bundle.keyOf(part("brain", "b1", "old brain")), "old brain")
    yield* bucket.put(Bundle.manifestKey, JSON.stringify({ bundles: old }))
    const key = Bundle.keyOf(part("dependencies", "d1", "old deps"))
    const out = yield* built([])
    expect((yield* publish(out, bucket.config).pipe(Effect.flip)).message).toContain(key)
    expect((yield* prepare(bucket.config).pipe(Effect.flip)).message).toContain(key)
    yield* bucket.put(key, "corrupt")
    expect((yield* prepare(bucket.config).pipe(Effect.flip)).message).toContain(key)
    expect((yield* publish(out, bucket.config).pipe(Effect.flip)).message).toContain(key)
    expect(yield* currentIn(bucket)).toEqual({ bundles: old })
  }),
)

it.live("a rollback uses the verified previous server and leaves both releases intact for a forward deploy", () =>
  Effect.gen(function* () {
    const bucket = yield* TestBundles.bucket
    yield* bucket.put(Bundle.keyOf(part("dependencies", "d1", "old deps")), "old deps")
    yield* bucket.put(Bundle.keyOf(part("brain", "b1", "old brain")), "old brain")
    yield* bucket.put(Bundle.keyOf(part("executor", "e1", "executor")), "executor")
    yield* bucket.put(Bundle.manifestKey, JSON.stringify({ bundles: old }))
    yield* prepare(bucket.config)
    const starter = part("starter", "a1", "starter")
    const out = yield* built([
      [starter, "starter"],
      [part("executor", "e1", "executor built again"), "executor built again"],
    ])
    const parts = yield* publish(out, bucket.config)
    expect(parts.find((info) => info.kind === "executor")).toEqual(old[2])
    expect(yield* currentIn(bucket)).toMatchObject({
      bundles: old,
      parts,
      partsRun: 1,
      legacyServer: { revision: 7 },
    })
    expect((yield* PublishBundles.checkRollback(8).pipe(inRun(bucket.config, 2), Effect.result))._tag).toBe("Failure")
    expect((yield* PublishBundles.recordRollback(8).pipe(inRun(bucket.config, 2), Effect.result))._tag).toBe("Failure")
    yield* PublishBundles.recordRollback(7).pipe(inRun(bucket.config, 2))
    yield* PublishBundles.recordRollback(7).pipe(inRun(bucket.config, 2))
    expect((yield* publish(out, bucket.config, 1).pipe(Effect.result))._tag).toBe("Failure")
    expect(yield* currentIn(bucket)).toMatchObject({ bundles: old, parts, partsRun: 1, legacyRun: 2 })
    expect(Schema.decodeUnknownSync(OldManifest)(yield* bucket.text(Bundle.manifestKey)).bundles).toEqual(
      Schema.decodeUnknownSync(OldManifest)(JSON.stringify({ bundles: old })).bundles,
    )
    expect(yield* bucket.text(Bundle.keyOf(starter))).toBe("starter")
    expect(yield* bucket.text(Bundle.keyOf(part("executor", "e1", "executor")))).toBe("executor")
    yield* prepare(bucket.config, "forward", 3)
    yield* publish(out, bucket.config, 3)
    yield* prepare(bucket.config, "server", 4)
    expect(yield* currentIn(bucket)).toMatchObject({ bundles: old, parts, partsRun: 3, legacyRun: 2 })
  }),
)

// oxlint-disable-next-line ren/no-comments -- What a server of the five-part release gives to its machines now.
const served = (config: Readonly<Record<string, string>>) =>
  Effect.flatMap(Bundles.Service, (bundles) => bundles.current).pipe(
    Effect.map(Option.getOrUndefined),
    Effect.provide(Bundles.layer.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(config))))),
  )

const upgraded = Effect.fnUntraced(function* () {
  const bucket = yield* TestBundles.bucket
  yield* bucket.put(Bundle.keyOf(part("dependencies", "d1", "old deps")), "old deps")
  yield* bucket.put(Bundle.keyOf(part("brain", "b1", "old brain")), "old brain")
  yield* bucket.put(Bundle.keyOf(part("executor", "e1", "executor")), "executor")
  yield* bucket.put(Bundle.manifestKey, JSON.stringify({ bundles: old }))
  yield* prepare(bucket.config)
  const out = yield* built([])
  return { bucket, out, parts: yield* publish(out, bucket.config) }
})

it.live("a rollback changes the downloads of the running server only when the older server serves", () =>
  Effect.gen(function* () {
    const release = yield* upgraded()
    const config = release.bucket.config
    yield* PublishBundles.checkRollback(7).pipe(inRun(config, 2))
    expect(yield* served(config)).toEqual(release.parts)
    yield* PublishBundles.recordRollback(7).pipe(inRun(config, 2))
    expect(yield* served(config)).toEqual(old)
  }),
)

it.live(
  "a rollback that was cut off before its record counts once a forward deploy finds the older server running",
  () =>
    Effect.gen(function* () {
      const release = yield* upgraded()
      const config = release.bucket.config
      yield* PublishBundles.checkRollback(7).pipe(inRun(config, 2))
      yield* PublishBundles.prepare("forward", 8).pipe(inRun(config, 3))
      expect(yield* served(config)).toEqual(release.parts)
      yield* PublishBundles.prepare("forward", 7).pipe(inRun(config, 3))
      expect(yield* served(config)).toEqual(old)
      yield* publish(release.out, config, 3)
      expect(yield* served(config)).toEqual(release.parts)
    }),
)

it.live("a revert keeps the original archive and the checksum of links signed before the change", () =>
  Effect.gen(function* () {
    const bucket = yield* TestBundles.bucket
    const original = part("brain", "b1", "first build")
    const first = yield* publish(yield* built([[original, "first build"]]), bucket.config, 1, { initial: true })
    yield* publish(yield* built([[part("brain", "b2", "second"), "second"]]), bucket.config, 2)
    yield* publish(yield* built([[part("brain", "b1", "rebuilt"), "rebuilt"]]), bucket.config, 3)
    expect(yield* bucket.text(Bundle.keyOf(original))).toBe("first build")
    expect(yield* currentIn(bucket)).toEqual({ parts: first, partsRun: 3 })
  }),
)

it.live("a publisher that first reads after a later release cannot move the pointer back", () =>
  Effect.gen(function* () {
    const bucket = yield* TestBundles.bucket
    const old = yield* built([])
    const next = yield* built([[part("brain", "b2", "next"), "next"]])
    const parts = yield* publish(next, bucket.config, 2, { initial: true })
    expect((yield* publish(old, bucket.config, 1).pipe(Effect.result))._tag).toBe("Failure")
    expect(yield* currentIn(bucket)).toEqual({ parts, partsRun: 2 })
  }),
)

it.live("a rerun can repeat its own release but cannot publish different versions with the same number", () =>
  Effect.gen(function* () {
    const bucket = yield* TestBundles.bucket
    const out = yield* built([])
    const parts = yield* publish(out, bucket.config, 1, { initial: true })
    expect(yield* publish(out, bucket.config)).toEqual(parts)
    const other = yield* built([[part("brain", "b2", "other"), "other"]])
    expect((yield* publish(other, bucket.config).pipe(Effect.result))._tag).toBe("Failure")
    expect(yield* currentIn(bucket)).toEqual({ parts, partsRun: 1 })
  }),
)

const afterRead = Effect.fnUntraced(function* (endpoint: string, write: Effect.Effect<unknown, unknown>) {
  let read = false
  // oxlint-disable-next-line ren/no-comments -- The storage behind a door that lets the other job write right after the first read of current.json.
  const door = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: async (request) => {
          const url = new URL(request.url)
          const answer = await fetch(`${endpoint}${url.pathname}${url.search}`, {
            method: request.method,
            headers: request.headers,
            ...(request.method === "PUT" && { body: await request.bytes() }),
          })
          if (!read && request.method === "GET" && url.pathname.endsWith(Bundle.manifestKey)) {
            read = true
            await Effect.runPromise(write)
          }
          return answer
        },
      }),
    ),
    (opened) => Effect.promise(() => opened.stop(true)),
  )
  return door.url.origin
})

it.live("a write of another job between the read and the write of a publish stays", () =>
  Effect.gen(function* () {
    const bucket = yield* TestBundles.bucket
    const first = yield* publish(yield* built([]), bucket.config, 1, { initial: true })
    const endpoint = yield* afterRead(
      bucket.config.BUNDLE_ENDPOINT,
      bucket.put(Bundle.manifestKey, JSON.stringify({ parts: first, partsRun: 1, devicePrograms: ["theirs"] })),
    )
    const next = yield* built([[part("brain", "b2", "next brain"), "next brain"]])
    const parts = yield* publish(next, { ...bucket.config, BUNDLE_ENDPOINT: endpoint }, 2)
    expect(yield* currentIn(bucket)).toEqual({ parts, partsRun: 2, devicePrograms: ["theirs"] })
  }),
)

it.live("a late publisher cannot replace the winning manifest or its archive of a shared version", () =>
  Effect.gen(function* () {
    const bucket = yield* TestBundles.bucket
    yield* publish(yield* built([]), bucket.config, 1, { initial: true })
    const shared = part("starter", "a1", "winner")
    const winner = yield* built([
      [shared, "winner"],
      [part("brain", "b2", "new"), "new"],
    ])
    const late = yield* built([
      [part("starter", "a1", "late"), "late"],
      [part("brain", "b1", "old"), "old"],
    ])
    const endpoint = yield* afterRead(bucket.config.BUNDLE_ENDPOINT, publish(winner, bucket.config, 3))
    const result = yield* publish(late, { ...bucket.config, BUNDLE_ENDPOINT: endpoint }, 2).pipe(Effect.result)
    expect(yield* bucket.text(Bundle.keyOf(shared))).toBe("winner")
    const manifest = yield* Effect.promise(() => Bun.file(join(winner, Bundle.manifestKey)).text())
    expect(yield* currentIn(bucket)).toEqual({
      ...Schema.decodeUnknownSync(Schema.fromJsonString(Bundle.Manifest))(manifest),
      partsRun: 3,
    })
    expect(result._tag).toBe("Failure")
  }),
)

it.live("a newer deploy of unchanged versions also stops a publisher already in flight", () =>
  Effect.gen(function* () {
    const bucket = yield* TestBundles.bucket
    const out = yield* built([])
    const parts = yield* publish(out, bucket.config, 1, { initial: true })
    const endpoint = yield* afterRead(bucket.config.BUNDLE_ENDPOINT, publish(out, bucket.config, 3))
    const other = yield* built([[part("brain", "b2", "other"), "other"]])
    expect((yield* publish(other, { ...bucket.config, BUNDLE_ENDPOINT: endpoint }, 2).pipe(Effect.result))._tag).toBe(
      "Failure",
    )
    expect(yield* currentIn(bucket)).toEqual({ parts, partsRun: 3 })
  }),
)

it.live("an archive that changed after the build cannot become current", () =>
  Effect.gen(function* () {
    const bucket = yield* TestBundles.bucket
    const first = yield* publish(yield* built([]), bucket.config, 1, { initial: true })
    const out = yield* built([[part("brain", "b2", "expected"), "damaged"]])
    expect((yield* publish(out, bucket.config, 2).pipe(Effect.result))._tag).toBe("Failure")
    expect(yield* currentIn(bucket)).toEqual({ parts: first, partsRun: 1 })
  }),
)

it.live("an incomplete build cannot replace working downloads", () =>
  Effect.gen(function* () {
    const bucket = yield* TestBundles.bucket
    const first = yield* publish(yield* built([]), bucket.config, 1, { initial: true })
    const out = yield* built([])
    yield* Effect.promise(() => Bun.write(join(out, Bundle.manifestKey), JSON.stringify({ parts: first.slice(1) })))
    expect((yield* publish(out, bucket.config, 2).pipe(Effect.result))._tag).toBe("Failure")
    expect(yield* currentIn(bucket)).toEqual({ parts: first, partsRun: 1 })
  }),
)

it.live("an archive that does not reach the storage leaves current.json as it was", () =>
  Effect.gen(function* () {
    const bucket = yield* TestBundles.bucket
    yield* publish(yield* built([]), bucket.config, 1, { initial: true })
    const before = yield* bucket.text(Bundle.manifestKey)
    const out = yield* built([[part("brain", "b2", "next brain"), "next brain"]])
    yield* Effect.promise(() => Bun.file(`${out}/${Bundle.keyOf(part("brain", "b2", ""))}`).delete())
    expect((yield* publish(out, bucket.config, 2).pipe(Effect.flip))._tag).toBe("PublishBundles.Unpublished")
    expect(yield* bucket.text(Bundle.manifestKey)).toBe(before)
  }),
)

it.live(
  "device programs: the first file of a version stays, an older deploy changes nothing, and the other keys stay",
  () =>
    Effect.gen(function* () {
      const bucket = yield* TestBundles.bucket
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const release = Effect.fnUntraced(function* (run: number, version: string, content: string) {
        const out = yield* fs.makeTempDirectoryScoped()
        yield* Effect.forEach(["macos", "linux"] as const, (os) =>
          Effect.forEach(["arm64", "x64"] as const, (arch) =>
            Effect.promise(async () => {
              const program = {
                os,
                arch,
                version: version.padEnd(16, "0"),
                sha256: sha256Of(content),
                sizeBytes: content.length,
              }
              await Bun.write(path.join(out, Bundle.deviceKeyOf(program)), content)
              await Bun.write(path.join(out, `device-${os}-${arch}.json`), JSON.stringify(program))
            }),
          ),
        )
        return yield* PublishDevicePrograms.publish(out).pipe(
          Effect.scoped,
          Effect.provide(
            ConfigProvider.layer(ConfigProvider.fromUnknown({ ...bucket.config, GITHUB_RUN_NUMBER: String(run) })),
          ),
        )
      })
      expect((yield* Effect.exit(release(1, "a1", "first")))._tag).toBe("Failure")
      yield* bucket.put(Bundle.manifestKey, JSON.stringify({ parts: ["of the machines"] }))
      yield* release(1, "a1", "first")
      const again = yield* release(3, "a1", "signed later")
      expect(again.map((program) => [program.sha256, program.sizeBytes])).toEqual(
        Array.from({ length: 4 }, () => [sha256Of("first"), 5]),
      )
      expect(yield* bucket.text(Bundle.deviceKeyOf({ os: "linux", arch: "x64", version: "a1".padEnd(16, "0") }))).toBe(
        "first",
      )
      expect((yield* Effect.exit(release(2, "b2", "late")))._tag).toBe("Failure")
      expect(yield* currentIn(bucket)).toEqual({
        parts: ["of the machines"],
        devicePrograms: again,
        devicePublishRun: 3,
      })
    }),
)
