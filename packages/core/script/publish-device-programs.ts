export * as PublishDevicePrograms from "./publish-device-programs.js"

import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3ServiceException } from "@aws-sdk/client-s3"
import { BunRuntime } from "@effect/platform-bun"
import { Bundle } from "@ren/schema/bundle"
import { Config, Effect, Equal, Option, Schema } from "effect"
import { join } from "node:path"
import { Bundles } from "../src/bundles.js"

class Unpublished extends Schema.TaggedError<Unpublished>()("PublishDevicePrograms.Unpublished", {
  message: Schema.String,
}) {}

const Run = Schema.Int.check(Schema.isGreaterThan(0))

const Programs = Schema.Array(Bundle.DeviceProgram).check(
  Schema.makeFilter(
    (programs) =>
      (programs.length === 4 && new Set(programs.map((program) => `${program.os}-${program.arch}`)).size === 4) ||
      "Expected one program for each kind of computer",
  ),
)

const Stored = Schema.Struct({
  devicePrograms: Schema.optionalKey(Programs),
  devicePublishRun: Schema.optionalKey(Run),
})

// oxlint-disable-next-line ren/no-comments -- Every key of current.json. The job for the machines writes the others.
const Document = Schema.fromJsonString(Schema.JsonObject)

const Key = `${Bundles.folder}${Bundle.manifestKey}`

const writes = 5

const failed = (cause: unknown) => new Unpublished({ message: String(cause) })

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex")

const isTaken = (cause: unknown) =>
  cause instanceof S3ServiceException && [409, 412].includes(cause.$metadata.httpStatusCode ?? 0)

// oxlint-disable-next-line ren/no-comments -- The files first, current.json last. A file never changes under its name: a computer checks it against the checksum in current.json.
export const publish = Effect.fn("PublishDevicePrograms.publish")(function* (out: string) {
  const run = yield* Config.schema(Run, "GITHUB_RUN_NUMBER")
  const storage = yield* Bundles.storage
  if (Option.isNone(storage)) return yield* new Unpublished({ message: "BUNDLE_BUCKET is not set" })
  const { bucket, s3 } = storage.value
  const attempt = <A>(evaluate: () => Promise<A>) => Effect.tryPromise({ try: evaluate, catch: failed })

  const names = yield* attempt(() => Array.fromAsync(new Bun.Glob("device-*.json").scan({ cwd: out })))
  const built = yield* attempt(() => Promise.all(names.map((name) => Bun.file(join(out, name)).json()))).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Programs)),
  )
  const programs = yield* Effect.forEach(built, (program) =>
    attempt(async () => {
      const key = Bundle.deviceKeyOf(program)
      const object = { Bucket: bucket, Key: `${Bundles.folder}${key}` }
      const body = await Bun.file(join(out, key)).bytes()
      if (sha256(body) !== program.sha256) throw new Error(`Bad checksum for ${key}`)
      const isNew = await s3
        .send(
          new PutObjectCommand({
            ...object,
            Body: body,
            IfNoneMatch: "*",
            ChecksumSHA256: Buffer.from(program.sha256, "hex").toString("base64"),
          }),
        )
        .then(
          () => true,
          (cause: unknown) => {
            if (isTaken(cause)) return false
            throw cause
          },
        )
      if (isNew) return program
      // oxlint-disable-next-line ren/no-comments -- An earlier deploy built the same version. Its bytes can differ, such as in a signature, and they stay.
      const head = await s3.send(new HeadObjectCommand({ ...object, ChecksumMode: "ENABLED" }))
      if (head.ChecksumSHA256 && head.ContentLength && head.ChecksumType !== "COMPOSITE")
        return {
          ...program,
          sha256: Buffer.from(head.ChecksumSHA256, "base64").toString("hex"),
          sizeBytes: head.ContentLength,
        }
      const stored = (await (await s3.send(new GetObjectCommand(object))).Body?.transformToByteArray()) ?? body
      return { ...program, sha256: sha256(stored), sizeBytes: stored.length }
    }),
  )

  for (let count = 0; count < writes; count++) {
    const found = yield* attempt(() => s3.send(new GetObjectCommand({ Bucket: bucket, Key })))
    const text = yield* attempt(async () => (await found.Body?.transformToString()) ?? "")
    if (!found.ETag) return yield* new Unpublished({ message: "No ETag for current.json" })
    const document = yield* Schema.decodeUnknownEffect(Document)(text)
    const stored = yield* Schema.decodeUnknownEffect(Stored)(document)
    if ((stored.devicePublishRun ?? 0) > run)
      return yield* new Unpublished({ message: "A newer deploy published the device programs already" })
    const next = { ...document, devicePrograms: programs, devicePublishRun: run }
    if (Equal.equals(next, document)) return programs
    const isWritten = yield* attempt(() =>
      s3
        .send(
          new PutObjectCommand({
            Bucket: bucket,
            Key,
            Body: `${JSON.stringify(next, null, 2)}\n`,
            IfMatch: found.ETag,
          }),
        )
        .then(
          () => true,
          (cause: unknown) => {
            if (isTaken(cause)) return false
            throw cause
          },
        ),
    )
    if (isWritten) return programs
  }
  return yield* new Unpublished({ message: "Too many concurrent changes to current.json" })
})

if (import.meta.main) {
  const out = process.argv[2]
  if (!out) {
    process.stderr.write("usage: bun script/publish-device-programs.ts <folder>\n")
    process.exit(1)
  }
  BunRuntime.runMain(
    publish(out).pipe(
      Effect.scoped,
      Effect.flatMap((programs) =>
        Effect.sync(() => {
          for (const program of programs) process.stdout.write(`${program.os}-${program.arch} ${program.version}\n`)
        }),
      ),
    ),
  )
}
