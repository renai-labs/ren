export * as PublishBundles from "./publish-bundles.js"

import {
  GetObjectCommand,
  HeadObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3ServiceException,
} from "@aws-sdk/client-s3"
import { BunRuntime } from "@effect/platform-bun"
import { Bundle } from "@ren/schema/bundle"
import { Config, Effect, Equal, Option, Schema } from "effect"
import { join } from "node:path"
import { Bundles } from "../src/bundles.js"

class Unpublished extends Schema.TaggedError<Unpublished>()("PublishBundles.Unpublished", {
  message: Schema.String,
}) {}

// oxlint-disable-next-line ren/no-comments -- Every key of current.json, also one that only another job or a newer deploy writes.
const Document = Schema.fromJsonString(Schema.JsonObject)

const Run = Schema.Int.check(Schema.isGreaterThan(0))

const Stored = Schema.Struct({
  partsRun: Schema.optionalKey(Run),
  parts: Schema.optionalKey(Schema.Array(Bundle.Info)),
  bundles: Schema.optionalKey(Schema.Array(Bundle.Info)),
})

const Built = Schema.fromJsonString(
  Bundle.Manifest.check(
    Schema.makeFilter(
      (manifest) =>
        (manifest.parts.length === Bundle.kinds.length &&
          Bundle.kinds.every((kind) => manifest.parts.some((part) => part.kind === kind))) ||
        "Expected each machine part once",
    ),
  ),
)

const writes = 5

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex")

// oxlint-disable-next-line ren/no-comments -- A workflow rerun has the same number. A revert gets a new one. Publish it atomically with the parts, even when the versions are unchanged.
export const publish = Effect.fn("PublishBundles.publish")(function* (out: string) {
  const run = yield* Config.schema(Run, "GITHUB_RUN_NUMBER")
  const storage = yield* Bundles.storage
  if (Option.isNone(storage)) return yield* new Unpublished({ message: "BUNDLE_BUCKET is not set" })
  const bucket = storage.value.bucket
  const s3 = storage.value.s3
  const Key = `${Bundles.folder}${Bundle.manifestKey}`
  const failed = (cause: unknown) => new Unpublished({ message: String(cause) })
  const put = (command: PutObjectCommand) =>
    s3.send(command).catch((cause: unknown) => {
      if (
        cause instanceof S3ServiceException &&
        (cause.$metadata.httpStatusCode === 412 || cause.$metadata.httpStatusCode === 409)
      )
        return
      throw cause
    })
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
  const built = (yield* Effect.tryPromise({
    try: () => Bun.file(join(out, Bundle.manifestKey)).text(),
    catch: failed,
  }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Built)))).parts
  const first = yield* read
  const initial = yield* Schema.decodeUnknownEffect(Document)(first.text)
  const stored = yield* Schema.decodeUnknownEffect(Stored)(initial)
  if (stored.partsRun !== undefined && stored.partsRun > run)
    return yield* new Unpublished({ message: "A newer deploy already published machine downloads" })
  if (stored.partsRun === run && !Equal.equals(Bundle.versionsOf(stored.parts ?? []), Bundle.versionsOf(built)))
    return yield* new Unpublished({ message: "This deploy already published different machine downloads" })
  const known = [...(stored.parts ?? []), ...(stored.bundles ?? [])]
  // oxlint-disable-next-line ren/no-comments -- A rebuild can change tar timestamps. Even after a revert, links to the first archive must still match its checksum.
  const parts = yield* Effect.forEach(built, (part) =>
    Effect.tryPromise({
      try: async () => {
        const key = Bundle.keyOf(part)
        const object = { Bucket: bucket, Key: `${Bundles.folder}${key}` }
        const previous = known.find((entry) => Bundle.keyOf(entry) === key)
        if (!previous) {
          const body = await Bun.file(join(out, key)).bytes()
          if (sha256(body) !== part.sha256) throw new Error(`Bad checksum for ${key}`)
          const created = await put(
            new PutObjectCommand({
              ...object,
              Body: body,
              IfNoneMatch: "*",
              ChecksumSHA256: Buffer.from(part.sha256, "hex").toString("base64"),
            }),
          )
          if (created) return part
        }
        const head = await s3.send(new HeadObjectCommand({ ...object, ChecksumMode: "ENABLED" }))
        let hash: string
        if (head.ChecksumSHA256 && head.ChecksumType !== "COMPOSITE")
          hash = Buffer.from(head.ChecksumSHA256, "base64").toString("hex")
        else {
          const archive = await s3.send(new GetObjectCommand(object))
          if (!archive.Body) throw new Error(`Missing archive ${key}`)
          hash = sha256(await archive.Body.transformToByteArray())
        }
        if (previous && previous.sha256 !== hash) throw new Error(`Stored checksum changed for ${key}`)
        return { ...part, sha256: hash }
      },
      catch: failed,
    }),
  )
  for (let attempt = 0; attempt < writes; attempt++) {
    const found = attempt === 0 ? first : yield* read
    const document = attempt === 0 ? initial : yield* Schema.decodeUnknownEffect(Document)(found.text)
    if (document.partsRun === run && Equal.equals(document.parts, parts)) return parts
    if (
      document.partsRun !== initial.partsRun ||
      !Equal.equals(document.parts, initial.parts) ||
      !Equal.equals(document.bundles, initial.bundles)
    )
      return yield* new Unpublished({ message: "Another deploy changed the machine downloads" })
    const written = yield* Effect.tryPromise({
      try: () =>
        put(
          new PutObjectCommand({
            Bucket: bucket,
            Key,
            Body: `${JSON.stringify({ ...document, parts, partsRun: run }, null, 2)}\n`,
            ...(found.tag ? { IfMatch: found.tag } : { IfNoneMatch: "*" }),
          }),
        ),
      catch: failed,
    })
    if (written) return parts
  }
  return yield* new Unpublished({ message: "Too many concurrent changes to current.json" })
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
