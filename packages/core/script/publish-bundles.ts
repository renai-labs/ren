export * as PublishBundles from "./publish-bundles.js"

import { GetObjectCommand, NoSuchKey, PutObjectCommand } from "@aws-sdk/client-s3"
import { BunRuntime } from "@effect/platform-bun"
import { Bundle } from "@ren/schema/bundle"
import { Effect, Option, Schema } from "effect"
import { join } from "node:path"
import { Bundles } from "../src/bundles.js"

class Unpublished extends Schema.TaggedError<Unpublished>()("PublishBundles.Unpublished", {
  message: Schema.String,
}) {}

// oxlint-disable-next-line ren/no-comments -- Every key of current.json, also one that only another job or a newer deploy writes.
const Document = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json))

const Stored = Schema.fromJsonString(
  Schema.Struct({
    parts: Schema.optionalKey(Schema.Array(Bundle.Info)),
    bundles: Schema.optionalKey(Schema.Array(Bundle.Info)),
  }),
)

const Built = Schema.fromJsonString(Bundle.Manifest)

const writes = 5

// oxlint-disable-next-line ren/no-comments -- Makes a folder of built bundles current: the archives first, then `parts` of current.json, and no other key of it. Another job writes the same file, so a write counts only if nobody wrote since the read.
export const publish = Effect.fn("PublishBundles.publish")(function* (out: string) {
  const storage = yield* Bundles.storage
  if (Option.isNone(storage)) return yield* new Unpublished({ message: "BUNDLE_BUCKET is not set" })
  const bucket = storage.value.bucket
  const s3 = storage.value.s3
  const Key = `${Bundles.folder}${Bundle.manifestKey}`
  const failed = (cause: unknown) => new Unpublished({ message: String(cause) })
  const read = Effect.tryPromise({
    try: async () => {
      const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key }))
      return { tag: object.ETag, text: (await object.Body?.transformToString()) ?? "" }
    },
    catch: (cause) => (cause instanceof NoSuchKey ? cause : failed(cause)),
  }).pipe(
    Effect.catchIf(
      (error) => error instanceof NoSuchKey,
      () => Effect.succeed({ tag: undefined, text: "{}" }),
    ),
  )
  const built = (yield* Effect.promise(() => Bun.file(join(out, Bundle.manifestKey)).text()).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Built)),
  )).parts
  // oxlint-disable-next-line ren/no-comments -- Two builds of one version are different archives, because an archive has the times of its files. A part that current.json names, also in its old form, keeps its archive, so the checksum there stays right.
  const keep = (parts: ReadonlyArray<Bundle.Info>) => (part: Bundle.Info) =>
    parts.find((each) => each.kind === part.kind && each.version === part.version) ?? part
  const uploaded = new Set<string>()
  const write = Effect.gen(function* () {
    const found = yield* read
    const stored = yield* Schema.decodeUnknownEffect(Stored)(found.text)
    const parts = built.map(keep([...(stored.parts ?? []), ...(stored.bundles ?? [])]))
    yield* Effect.forEach(
      parts.filter((part) => built.includes(part) && !uploaded.has(part.kind)),
      (part) =>
        Effect.tryPromise({
          try: async () =>
            s3.send(
              new PutObjectCommand({
                Bucket: bucket,
                Key: `${Bundles.folder}${Bundle.keyOf(part)}`,
                Body: await Bun.file(join(out, Bundle.keyOf(part))).bytes(),
              }),
            ),
          catch: failed,
        }).pipe(Effect.andThen(Effect.sync(() => uploaded.add(part.kind)))),
      { discard: true },
    )
    const document = { ...(yield* Schema.decodeUnknownEffect(Document)(found.text)), parts }
    yield* Effect.tryPromise({
      try: () =>
        s3.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key,
            Body: `${JSON.stringify(document, null, 2)}\n`,
            ...(found.tag ? { IfMatch: found.tag } : { IfNoneMatch: "*" }),
          }),
        ),
      catch: failed,
    })
    return parts
  })
  return yield* write.pipe(Effect.retry({ times: writes }))
})

if (import.meta.main) {
  const out = process.argv[2]
  if (!out) {
    process.stderr.write("usage: bun script/publish-bundles.ts <folder of machine/bundle.ts>\n")
    process.exit(1)
  }
  BunRuntime.runMain(
    publish(out).pipe(
      Effect.scoped,
      Effect.flatMap((parts) =>
        Effect.sync(() => {
          for (const part of parts) process.stdout.write(`${part.kind} ${part.version}\n`)
        }),
      ),
    ),
  )
}
