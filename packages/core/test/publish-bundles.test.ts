import { expect } from "bun:test"
import { Bundle } from "@ren/schema/bundle"
import { ConfigProvider, Effect, FileSystem, Path, Schema } from "effect"
import { BunServices } from "@effect/platform-bun"
import { PublishBundles } from "../script/publish-bundles.js"
import { TestBundles } from "./lib/bundles.js"
import { testEffect } from "./lib/effect.js"

const it = testEffect(BunServices.layer)

const sha256Of = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex")

const part = (kind: Bundle.Kind, version: string, content: string) => ({
  kind,
  version: version.padEnd(16, "0"),
  sha256: sha256Of(content),
})

// oxlint-disable-next-line ren/no-comments -- A folder as machine/bundle.ts leaves it.
const built = Effect.fnUntraced(function* (parts: ReadonlyArray<readonly [Bundle.Info, string]>) {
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

const publish = (out: string, config: Readonly<Record<string, string>>) =>
  PublishBundles.publish(out).pipe(
    Effect.scoped,
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(config))),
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

it.live(
  "the first publish of `parts` leaves the old list, and each archive that it names, for a server from before",
  () =>
    Effect.gen(function* () {
      const bucket = yield* TestBundles.bucket
      const old = [part("dependencies", "d1", "old deps"), part("executor", "e1", "executor")]
      yield* bucket.put(Bundle.keyOf(part("executor", "e1", "executor")), "executor")
      yield* bucket.put(Bundle.manifestKey, JSON.stringify({ bundles: old }))
      const starter = part("starter", "a1", "starter")
      const out = yield* built([
        [starter, "starter"],
        [part("executor", "e1", "executor built again"), "executor built again"],
      ])
      yield* publish(out, bucket.config)
      expect(yield* currentIn(bucket)).toEqual({ bundles: old, parts: [starter, old[1]] })
      expect(Schema.decodeUnknownSync(OldManifest)(yield* bucket.text(Bundle.manifestKey)).bundles).toEqual(
        Schema.decodeUnknownSync(OldManifest)(JSON.stringify({ bundles: old })).bundles,
      )
      expect(yield* bucket.text(Bundle.keyOf(starter))).toBe("starter")
      expect(yield* bucket.text(Bundle.keyOf(part("executor", "e1", "executor")))).toBe("executor")
    }),
)

it.live("a write of another job between the read and the write of a publish stays", () =>
  Effect.gen(function* () {
    const bucket = yield* TestBundles.bucket
    yield* bucket.publish([part("brain", "b1", "brain")])
    const reads: Array<string> = []
    // oxlint-disable-next-line ren/no-comments -- The storage behind a door that lets the other job write right after the first read of current.json.
    const door = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: async (request) => {
            const url = new URL(request.url)
            const answer = await fetch(`${bucket.config.BUNDLE_ENDPOINT}${url.pathname}${url.search}`, {
              method: request.method,
              headers: request.headers,
              ...(request.method === "PUT" && { body: await request.bytes() }),
            })
            if (request.method === "GET" && url.pathname.endsWith(Bundle.manifestKey)) {
              reads.push(url.pathname)
              const body = await answer.text()
              if (reads.length === 1)
                await Effect.runPromise(
                  bucket.put(
                    Bundle.manifestKey,
                    JSON.stringify({ parts: [part("brain", "b1", "brain")], devicePrograms: ["theirs"] }),
                  ),
                )
              return new Response(body, { headers: { etag: answer.headers.get("etag") ?? "" } })
            }
            return answer
          },
        }),
      ),
      (opened) => Effect.promise(() => opened.stop(true)),
    )
    const next = part("brain", "b2", "next brain")
    yield* publish(yield* built([[next, "next brain"]]), {
      ...bucket.config,
      BUNDLE_ENDPOINT: door.url.origin,
    })
    expect(yield* currentIn(bucket)).toEqual({ parts: [next], devicePrograms: ["theirs"] })
    expect(reads).toHaveLength(2)
  }),
)

it.live("an archive that does not reach the storage leaves current.json as it was", () =>
  Effect.gen(function* () {
    const bucket = yield* TestBundles.bucket
    yield* bucket.publish([part("brain", "b1", "brain")])
    const before = yield* bucket.text(Bundle.manifestKey)
    const out = yield* built([[part("brain", "b2", "next brain"), "next brain"]])
    yield* Effect.promise(() => Bun.file(`${out}/${Bundle.keyOf(part("brain", "b2", ""))}`).delete())
    expect((yield* publish(out, bucket.config).pipe(Effect.flip))._tag).toBe("PublishBundles.Unpublished")
    expect(yield* bucket.text(Bundle.manifestKey)).toBe(before)
  }),
)
