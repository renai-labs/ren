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
import { Config, Effect, Equal, Option, Schema, type Scope } from "effect"
import { join } from "node:path"
import { Bundles } from "../src/bundles.js"

class Unpublished extends Schema.TaggedError<Unpublished>()("PublishBundles.Unpublished", {
  message: Schema.String,
}) {}

// oxlint-disable-next-line ren/no-comments -- Every key of current.json, also one that only another job or a newer deploy writes.
const Document = Schema.fromJsonString(Schema.JsonObject)

const Run = Schema.Int.check(Schema.isGreaterThan(0))
const Image = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u))
const Source = Schema.Union([Schema.Literal("bootstrap"), Image])

const listOf = (kinds: ReadonlyArray<Bundle.Kind>) =>
  Schema.Array(Bundle.Info).check(
    Schema.makeFilter(
      (parts) =>
        (parts.length === kinds.length && kinds.every((kind) => parts.some((part) => part.kind === kind))) ||
        `Expected each of ${kinds.join(", ")} once`,
    ),
  )

const Parts = listOf(Bundle.kinds)
const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex")
const fingerprint = (bundles: ReadonlyArray<Bundle.Info>) => sha256(new TextEncoder().encode(JSON.stringify(bundles)))

const Stored = Schema.Struct({
  pendingInstall: Schema.optionalKey(Schema.Struct({ run: Run, from: Source, to: Image })),
  partsRun: Schema.optionalKey(Run),
  parts: Schema.optionalKey(Parts),
  bundles: Schema.optionalKey(listOf(["dependencies", "brain", "executor"])),
  legacyServer: Schema.optionalKey(Schema.Struct({ revision: Run, sha256: Bundle.Info.fields.sha256 })),
  legacyRun: Schema.optionalKey(Run),
}).check(
  Schema.makeFilter((stored) =>
    stored.pendingInstall
      ? !(stored.parts ?? stored.bundles) || "An installation cannot be pending alongside a release"
      : Boolean(stored.parts ?? stored.bundles) || "No machine downloads in current.json",
  ),
  Schema.makeFilter(
    (stored) => stored.partsRun === undefined || Boolean(stored.parts) || "Missing parts in current.json",
  ),
  Schema.makeFilter((stored) => !stored.legacyRun || Boolean(stored.legacyServer) || "Missing rollback revision"),
  Schema.makeFilter(
    (stored) =>
      !stored.legacyServer ||
      (stored.bundles && fingerprint(stored.bundles) === stored.legacyServer.sha256) ||
      "Legacy downloads changed since the revision was saved",
  ),
)

const Built = Schema.fromJsonString(Schema.Struct({ parts: Parts }))

const writes = 5

const failed = (cause: unknown) => new Unpublished({ message: String(cause) })
const Key = `${Bundles.folder}${Bundle.manifestKey}`

const Mode = Schema.Literals(["server", "forward", "initial", "legacy"])
type Mode = typeof Mode.Type

const acceptsRun = (stored: typeof Stored.Type, mode: Mode, run: number) => {
  if (stored.pendingInstall) return ["initial", "forward"].includes(mode) && run >= stored.pendingInstall.run
  const parts = stored.partsRun ?? 0
  const legacy = stored.legacyRun ?? 0
  if (mode === "legacy") return Boolean(stored.legacyServer) && run > parts && run >= legacy
  if (mode === "server" && (!stored.parts || legacy > parts)) return false
  return run >= parts && run > legacy
}

export const release = Effect.fnUntraced(function* (text: string | undefined, mode: Mode, run: number) {
  if (text === undefined && mode !== "initial")
    return yield* new Unpublished({ message: "Missing current.json outside a fresh install" })
  const document = yield* Schema.decodeUnknownEffect(Document)(text ?? "{}")
  const stored: typeof Stored.Type = text === undefined ? {} : yield* Schema.decodeUnknownEffect(Stored)(document)
  if (text !== undefined && mode === "initial" && !stored.pendingInstall && stored.partsRun !== run)
    return yield* new Unpublished({ message: "A machine release already exists" })
  if (!acceptsRun(stored, mode, run))
    return yield* new Unpublished({ message: `No matching ${mode} release for this run; start a new forward deploy` })
  return { document, stored }
})

// oxlint-disable-next-line ren/no-comments -- The immutable task revision binds the previous image and template. Capture it once, before updating ECS, including when publication later fails.
export const freeze = Effect.fnUntraced(function* (stored: typeof Stored.Type, mode: Mode, revision?: number) {
  if (mode !== "forward" || stored.parts || stored.legacyServer || !stored.bundles) return {}
  if (!revision) return yield* new Unpublished({ message: "Cannot freeze the previous server revision" })
  return { legacyServer: { revision, sha256: fingerprint(stored.bundles) } }
})

// oxlint-disable-next-line ren/no-comments -- A rollback that was cut off after its server came up did not record itself. The next forward run finds that server running and records it, so the new server keeps to the frozen list until this run publishes. That rollback had a number between the last publication and this run.
export const unrecordedRollback = (stored: typeof Stored.Type, mode: Mode, run: number, revision?: number) =>
  mode === "forward" &&
  revision &&
  revision === stored.legacyServer?.revision &&
  stored.partsRun &&
  stored.partsRun > (stored.legacyRun ?? 0) &&
  stored.partsRun < run - 1
    ? { legacyRun: run - 1 }
    : {}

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
  const put = (command: PutObjectCommand) =>
    s3.send(command).catch((cause: unknown) => {
      if (
        cause instanceof S3ServiceException &&
        (cause.$metadata.httpStatusCode === 412 || cause.$metadata.httpStatusCode === 409)
      )
        return
      throw cause
    })
  const save = Effect.fnUntraced(function* (change: object) {
    for (let attempt = 0; attempt < writes; attempt++) {
      const found = attempt === 0 ? first : yield* read
      const document = { ...found.document, ...change }
      if ("parts" in change) delete document.pendingInstall
      if (Equal.equals(document, found.document)) return
      if (!Equal.equals(found.stored, stored))
        return yield* new Unpublished({ message: "Another deploy changed the machine downloads" })
      const written = yield* Effect.tryPromise({
        try: () =>
          put(
            new PutObjectCommand({
              Bucket: bucket,
              Key,
              Body: `${JSON.stringify(document, null, 2)}\n`,
              ...(found.tag ? { IfMatch: found.tag } : { IfNoneMatch: "*" }),
            }),
          ),
        catch: failed,
      })
      if (written) return
    }
    return yield* new Unpublished({ message: "Too many concurrent changes to current.json" })
  })
  return { run, bucket, stored, known, checksum, put, save }
})

// oxlint-disable-next-line ren/no-comments -- Checks every archive that a server can read, and writes what a later step needs: the reservation of a first install, or the revision to go back to. It never changes what a running server gives to its machines.
export const prepare = Effect.fn("PublishBundles.prepare")(function* (
  mode: Exclude<Mode, "legacy">,
  revision?: number,
) {
  const current = yield* inspect(mode)
  // oxlint-disable-next-line ren/no-comments -- Before ECS changes, reserve the empty key. An interruption can leave either image running. The first publication consumes this reservation in the same conditional write as the five parts.
  if (!current.stored.parts && !current.stored.bundles) {
    const from = yield* Config.schema(Source, "BUNDLE_INSTALL_FROM").pipe(
      Effect.mapError(
        () => new Unpublished({ message: "No completed server revision to install from; retry after ECS settles" }),
      ),
    )
    const to = yield* Config.schema(Image, "GITHUB_SHA")
    const pending = current.stored.pendingInstall
    if (pending ? from !== pending.from && from !== pending.to : from !== "bootstrap")
      return yield* new Unpublished({ message: "The running server does not match the initial install" })
    if (pending?.run === current.run) {
      if (pending.to !== to)
        return yield* new Unpublished({ message: "This install run already selected a different image" })
      return
    }
    yield* current.save({ pendingInstall: { run: current.run, from, to } })
    return
  }
  yield* current.save({
    ...(yield* freeze(current.stored, mode, revision)),
    ...unrecordedRollback(current.stored, mode, current.run, revision),
  })
})

const frozen = Effect.fnUntraced(function* (revision: number) {
  const current = yield* inspect("legacy")
  if (revision !== current.stored.legacyServer?.revision)
    return yield* new Unpublished({ message: "The verified server does not match the frozen revision" })
  return current
})

// oxlint-disable-next-line ren/no-comments -- Only reads. The server can still refuse to go back, and then its machines must keep the downloads that fit it.
export const checkRollback = Effect.fn("PublishBundles.checkRollback")(function* (revision: number) {
  yield* frozen(revision)
})

// oxlint-disable-next-line ren/no-comments -- Run it only when the frozen revision serves. The older server always reads the frozen list; this makes each newer one read it too, until the next publication.
export const recordRollback = Effect.fn("PublishBundles.recordRollback")(function* (revision: number) {
  const current = yield* frozen(revision)
  yield* current.save({ legacyRun: current.run })
})

// oxlint-disable-next-line ren/no-comments -- A workflow rerun has the same number. A revert gets a new one. Publish it atomically with the parts, even when the versions are unchanged.
export const publish = Effect.fn("PublishBundles.publish")(function* (out: string) {
  const built = (yield* Effect.tryPromise({
    try: () => Bun.file(join(out, Bundle.manifestKey)).text(),
    catch: failed,
  }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Built)))).parts
  const current = yield* inspect("forward")
  const run = current.run
  const stored = current.stored
  if (
    stored.pendingInstall &&
    (stored.pendingInstall.run !== run || stored.pendingInstall.to !== (yield* Config.schema(Image, "GITHUB_SHA")))
  )
    return yield* new Unpublished({ message: "This run did not prepare the initial install" })
  if (stored.partsRun === run && !Equal.equals(Bundle.versionsOf(stored.parts ?? []), Bundle.versionsOf(built)))
    return yield* new Unpublished({ message: "This deploy already published different machine downloads" })
  if (stored.bundles && !stored.parts && !stored.legacyServer)
    return yield* new Unpublished({ message: "Verify the previous release before publishing" })
  // oxlint-disable-next-line ren/no-comments -- A rebuild can change tar timestamps. Even after a revert, links to the first archive must still match its checksum.
  const parts = yield* Effect.forEach(built, (part) =>
    Effect.tryPromise({
      try: async () => {
        const key = Bundle.keyOf(part)
        const previous = current.known.get(key)
        if (previous) return previous
        const body = await Bun.file(join(out, key)).bytes()
        if (sha256(body) !== part.sha256) throw new Error(`Bad checksum for ${key}`)
        const created = await current.put(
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
  yield* current.save({ parts, partsRun: run })
  return parts
})

const usage =
  "usage: bun script/publish-bundles.ts --prepare <server|initial|forward> [revision] | --check-rollback <revision> | --record-rollback <revision> | <folder>\n"

if (import.meta.main) {
  const command = process.argv[2]
  if (!command) {
    process.stderr.write(usage)
    process.exit(1)
  }
  const revisionAt = (index: number) => Schema.decodeUnknownSync(Run)(Number(process.argv[index]))
  const commands: Readonly<Record<string, () => Effect.Effect<void, unknown, Scope.Scope>>> = {
    "--prepare": () =>
      prepare(
        Schema.decodeUnknownSync(Schema.Literals(["server", "forward", "initial"]))(process.argv[3]),
        process.argv[4] ? revisionAt(4) : undefined,
      ),
    "--check-rollback": () => checkRollback(revisionAt(3)),
    "--record-rollback": () => recordRollback(revisionAt(3)),
  }
  const publishTo = () =>
    Effect.map(publish(command), (parts) => {
      for (const part of parts) process.stdout.write(`${part.kind} ${part.version}\n`)
    })
  if (command.startsWith("--") && !commands[command]) {
    process.stderr.write(usage)
    process.exit(1)
  }
  BunRuntime.runMain((commands[command] ?? publishTo)().pipe(Effect.scoped))
}
