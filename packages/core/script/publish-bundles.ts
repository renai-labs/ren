export * as PublishBundles from "./publish-bundles.js"

import {
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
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

const listOf = (kinds: ReadonlyArray<Bundle.Kind>) =>
  Schema.Array(Bundle.Info).check(
    Schema.makeFilter(
      (parts) =>
        (parts.length === kinds.length && kinds.every((kind) => parts.some((part) => part.kind === kind))) ||
        `Expected each of ${kinds.join(", ")} once`,
    ),
  )

const Parts = listOf(Bundle.kinds)

const Stored = Schema.Struct({
  partsRun: Schema.optionalKey(Run),
  parts: Schema.optionalKey(Parts),
  bundles: Schema.optionalKey(listOf(["dependencies", "brain", "executor"])),
}).check(
  Schema.makeFilter((stored) => Boolean(stored.parts ?? stored.bundles) || "No machine downloads in current.json"),
  Schema.makeFilter(
    (stored) => stored.partsRun === undefined || Boolean(stored.parts) || "Missing parts in current.json",
  ),
)

const Built = Schema.fromJsonString(Schema.Struct({ parts: Parts }))

const writes = 5

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex")

const failed = (cause: unknown) => new Unpublished({ message: String(cause) })
const Key = `${Bundles.folder}${Bundle.manifestKey}`

type Mode = "server" | "forward" | "initial"

export const release = Effect.fnUntraced(function* (text: string | undefined, mode: Mode, run: number) {
  if (text === undefined && mode !== "initial")
    return yield* new Unpublished({ message: "Missing current.json outside a fresh install" })
  const document = yield* Schema.decodeUnknownEffect(Document)(text ?? "{}")
  const stored: typeof Stored.Type = text === undefined ? {} : yield* Schema.decodeUnknownEffect(Stored)(document)
  if (text !== undefined && mode === "initial" && stored.partsRun !== run)
    return yield* new Unpublished({ message: "A machine release already exists" })
  if (!stored.parts && mode === "server") return yield* new Unpublished({ message: "Missing parts in current.json" })
  if (stored.partsRun !== undefined && stored.partsRun > run)
    return yield* new Unpublished({ message: "A newer deploy already published machine downloads" })
  return { document, stored }
})

// oxlint-disable-next-line ren/no-comments -- The server can read either list during rollout. Check both before changing the server and again before publishing.
const inspect = Effect.fnUntraced(function* (mode: Mode) {
  const run = yield* Config.schema(Run, "GITHUB_RUN_NUMBER")
  const storage = yield* Bundles.storage
  if (Option.isNone(storage)) return yield* new Unpublished({ message: "BUNDLE_BUCKET is not set" })
  const bucket = storage.value.bucket
  const s3 = storage.value.s3
  const read = Effect.tryPromise({
    try: async () => {
      // oxlint-disable-next-line ren/no-comments -- With ListBucket limited to a prefix, GET of a missing object can return AccessDenied. Only a successful listing proves absence.
      const listed = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: Key, MaxKeys: 1 }))
      if (listed.Contents?.[0]?.Key !== Key) return { tag: undefined, text: undefined }
      const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key }))
      if (!object.ETag) throw new Error("No ETag for current.json")
      return { tag: object.ETag, text: (await object.Body?.transformToString()) ?? "" }
    },
    catch: failed,
  }).pipe(
    Effect.flatMap((object) => Effect.map(release(object.text, mode, run), (found) => ({ tag: object.tag, ...found }))),
  )
  const first = yield* read
  const stored = first.stored
  const checksum = async (key: string) => {
    const object = { Bucket: bucket, Key: `${Bundles.folder}${key}` }
    const head = await s3.send(new HeadObjectCommand({ ...object, ChecksumMode: "ENABLED" }))
    if (head.ChecksumSHA256 && head.ChecksumType !== "COMPOSITE")
      return Buffer.from(head.ChecksumSHA256, "base64").toString("hex")
    const archive = await s3.send(new GetObjectCommand(object))
    if (!archive.Body) throw new Error(`Missing archive ${key}`)
    return sha256(await archive.Body.transformToByteArray())
  }
  const known = new Map<string, Bundle.Info>()
  for (const part of [...(stored.parts ?? []), ...(stored.bundles ?? [])]) {
    const key = Bundle.keyOf(part)
    const hash =
      known.get(key)?.sha256 ??
      (yield* Effect.tryPromise({
        try: () => checksum(key),
        catch: () => new Unpublished({ message: `Cannot read archive ${key}` }),
      }))
    if (hash !== part.sha256) return yield* new Unpublished({ message: `Stored checksum changed for ${key}` })
    known.set(key, part)
  }
  return { run, bucket, s3, read, first, stored, known, checksum }
})

export const check = (mode: Mode) => Effect.asVoid(inspect(mode))

// oxlint-disable-next-line ren/no-comments -- A workflow rerun has the same number. A revert gets a new one. Publish it atomically with the parts, even when the versions are unchanged.
export const publish = Effect.fn("PublishBundles.publish")(function* (
  out: string,
  options: { readonly initial?: boolean } = {},
) {
  const built = (yield* Effect.tryPromise({
    try: () => Bun.file(join(out, Bundle.manifestKey)).text(),
    catch: failed,
  }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Built)))).parts
  const current = yield* inspect(options.initial ? "initial" : "forward")
  const run = current.run
  const stored = current.stored
  if (stored.partsRun === run && !Equal.equals(Bundle.versionsOf(stored.parts ?? []), Bundle.versionsOf(built)))
    return yield* new Unpublished({ message: "This deploy already published different machine downloads" })
  const put = (command: PutObjectCommand) =>
    current.s3.send(command).catch((cause: unknown) => {
      if (
        cause instanceof S3ServiceException &&
        (cause.$metadata.httpStatusCode === 412 || cause.$metadata.httpStatusCode === 409)
      )
        return
      throw cause
    })
  // oxlint-disable-next-line ren/no-comments -- A rebuild can change tar timestamps. Even after a revert, links to the first archive must still match its checksum.
  const parts = yield* Effect.forEach(built, (part) =>
    Effect.tryPromise({
      try: async () => {
        const key = Bundle.keyOf(part)
        const previous = current.known.get(key)
        if (previous) return previous
        const body = await Bun.file(join(out, key)).bytes()
        if (sha256(body) !== part.sha256) throw new Error(`Bad checksum for ${key}`)
        const created = await put(
          new PutObjectCommand({
            Bucket: current.bucket,
            Key: `${Bundles.folder}${key}`,
            Body: body,
            IfNoneMatch: "*",
            ChecksumSHA256: Buffer.from(part.sha256, "hex").toString("base64"),
          }),
        )
        return created ? part : { ...part, sha256: await current.checksum(key) }
      },
      catch: failed,
    }),
  )
  for (let attempt = 0; attempt < writes; attempt++) {
    const found = attempt === 0 ? current.first : yield* current.read
    const document = found.document
    if (document.partsRun === run && Equal.equals(document.parts, parts)) return parts
    if (!Equal.equals(found.stored, stored))
      return yield* new Unpublished({ message: "Another deploy changed the machine downloads" })
    const written = yield* Effect.tryPromise({
      try: () =>
        put(
          new PutObjectCommand({
            Bucket: current.bucket,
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
    process.stderr.write("usage: bun script/publish-bundles.ts --check [initial|forward] | <folder> [initial]\n")
    process.exit(1)
  }
  BunRuntime.runMain(
    out === "--check"
      ? Effect.scoped(
          check(
            Schema.decodeUnknownSync(Schema.Literals(["initial", "forward", "server"]))(process.argv[3] ?? "server"),
          ),
        )
      : publish(out, { initial: process.argv[3] === "initial" }).pipe(
          Effect.scoped,
          Effect.flatMap((parts) =>
            Effect.sync(() => {
              for (const part of parts) process.stdout.write(`${part.kind} ${part.version}\n`)
            }),
          ),
        ),
  )
}
